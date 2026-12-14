import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import type { EventId, MenuEntry, MenuEntryId } from '@comandes/domain';

import { fade, springs } from '@/motion';
import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { t } from '@/strings';
import { Button, Chip, EmptyState, IconButton, SearchCloseButton, SearchField, Skeleton, SkeletonCard } from '@/ui';

import { sellingMenuQuery } from '../data/queries.ts';
import { s } from '../strings.ts';
import { LayoutToggle } from './LayoutToggle.tsx';
import { DEFAULT_MENU_LAYOUT, TILE_GAP, tileColumns, tileSize, type MenuLayout } from './menu-layout.ts';
import { ALL, categoryChips, entryCard, visibleEntries, type CategoryFilter } from './menu-view.ts';
import { MenuTile } from './MenuTile.tsx';
import { PRODUCT_CARD_HEIGHT, ProductCard } from './ProductCard.tsx';

export interface MenuGridProps {
  readonly eventId: EventId;
  /** A tap on an entry on sale. Sold-out and unavailable entries only play the warning haptic. */
  readonly onPick: (entry: MenuEntry) => void;
  /** A long press: the phone opens the product sheet even for entries with nothing to pick. */
  readonly onLongPick?: (entry: MenuEntry) => void;
  /** The cards' columns: two on a phone, three on the bar's tablet panel. The drawings fit as many as the width takes. */
  readonly columns?: number;
  /** Cards (the default) or the drawings alone (menu-layout.ts). */
  readonly layout?: MenuLayout;
  /** Shows the layout toggle by the chips; the screen keeps the choice (menu-layout-store.ts). */
  readonly onLayoutChange?: (layout: MenuLayout) => void;
  /** The search button at the start of the chips. Default on. */
  readonly search?: boolean;
  /** The category chips with «Tot». Default on. */
  readonly chips?: boolean;
  /** An outlined card: the entry being picked in the bar's panel. */
  readonly selectedEntryId?: MenuEntryId;
  /** How many of each entry the cart holds, so limited entries count them off. */
  readonly inCart?: ReadonlyMap<MenuEntryId, number>;
  /** After the cards, e.g. the «Import lliure» button. */
  readonly footer?: ReactNode;
  /** Space under the last row, to scroll clear of a cart bar and the tab bar. */
  readonly bottomInset?: number;
}

const GAP = 12;
/** The grid's side padding. */
const SIDE = 16;

/**
 * The menu grid (screens.md › Nova; Main mockup › MENU): the category chips with «Tot», a search, and the cards by
 * category. FlashList v2 recycles the cards, so about 60 entries scroll at 60 fps. Reads the menu itself from the
 * cache the live socket keeps.
 */
export function MenuGrid({
  eventId,
  onPick,
  onLongPick,
  columns = 2,
  layout = DEFAULT_MENU_LAYOUT,
  onLayoutChange,
  search = true,
  chips = true,
  selectedEntryId,
  inCart,
  footer,
  bottomInset = 24,
}: MenuGridProps): ReactNode {
  const menuQuery = useQuery(sellingMenuQuery(eventId));
  const menu = menuQuery.data;
  const [filter, setFilter] = useState<CategoryFilter>(ALL);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // The grid's own width, for how many drawings fit: first a guess from the window (Nova's column is at most 560 pt),
  // so the first frame is already right on a phone, then what it measures.
  const screen = useWindowDimensions();
  const [width, setWidth] = useState(() => Math.min(screen.width, PHONE_CONTENT_MAX_WIDTH));
  const drawings = layout === 'drawings';
  const inner = width - 2 * SIDE;
  const gridColumns = drawings ? tileColumns(inner) : columns;
  const tile = tileSize(inner, gridColumns);
  const swap = useLayoutSwap(layout);

  if (menu === undefined) {
    if (menuQuery.isError) {
      return (
        <EmptyState
          title={t.errors.generic}
          action={<Button label={t.common.retry} onPress={() => void menuQuery.refetch()} />}
        />
      );
    }
    return (
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: drawings ? TILE_GAP : GAP, padding: SIDE }}
        accessibilityLabel={s.menu.loading}
      >
        {drawings
          ? Array.from({ length: gridColumns * 2 }, (_, index) => <Skeleton key={index} width={tile} height={tile} />)
          : [0, 1, 2, 3].map((index) => (
              <View key={index} style={{ width: `${String(Math.floor(100 / columns) - 3)}%`, flexGrow: 1 }}>
                <SkeletonCard height={PRODUCT_CARD_HEIGHT} />
              </View>
            ))}
      </View>
    );
  }

  const categoryList = categoryChips(menu);
  const activeFilter = categoryList.some((chip) => chip.id === filter) ? filter : ALL;
  const entries = visibleEntries(menu, activeFilter, searching ? query : '');
  const half = (drawings ? TILE_GAP : GAP) / 2;
  const compact = columns > 2;

  const render: ListRenderItem<MenuEntry> = ({ item }) => {
    const count = inCart?.get(item.id) ?? 0;
    const card = entryCard(item, menu.categories, count);
    const long = onLongPick === undefined ? {} : { onLongPress: onLongPick };
    return drawings ? (
      <View style={{ padding: half, alignItems: 'center' }}>
        <MenuTile
          entry={item}
          card={card}
          size={tile}
          inCart={count}
          onPress={onPick}
          {...long}
          {...(selectedEntryId === undefined ? {} : { selected: item.id === selectedEntryId })}
        />
      </View>
    ) : (
      <View style={{ padding: half }}>
        <ProductCard
          entry={item}
          card={card}
          onPress={onPick}
          {...long}
          selected={item.id === selectedEntryId}
          compact={compact}
        />
      </View>
    );
  };

  const toggle = onLayoutChange === undefined ? null : <LayoutToggle value={layout} onChange={onLayoutChange} />;

  const toolbar = searching ? (
    <Animated.View
      entering={fade.entering}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 12,
      }}
    >
      <SearchField value={query} onChangeText={setQuery} placeholder={s.menu.search} autoFocus style={{ flex: 1 }} />
      <SearchCloseButton
        accessibilityLabel={s.menu.closeSearch}
        onPress={() => {
          setSearching(false);
          setQuery('');
        }}
      />
      {toggle}
    </Animated.View>
  ) : chips ? (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        // The chips filter the grid (they don't switch pages), so they're a labelled group of buttons, not tabs.
        role="group"
        accessibilityLabel={s.menu.categories}
        contentContainerStyle={{
          gap: 9,
          paddingLeft: 18,
          paddingRight: toggle === null ? 18 : 10,
          paddingTop: 6,
          paddingBottom: 12,
        }}
        style={{ flexGrow: 0, flexShrink: 1 }}
      >
        {search ? (
          <IconButton
            glyph="search"
            variant="plain"
            accessibilityLabel={s.menu.search}
            onPress={() => {
              setSearching(true);
            }}
          />
        ) : null}
        {categoryList.map((chip) => (
          <Chip
            key={chip.id}
            label={chip.label}
            selected={chip.id === activeFilter}
            size="lg"
            {...(chip.icon === undefined
              ? {}
              : { icon: { name: chip.icon, ...(chip.tone === undefined ? {} : { tone: chip.tone }) } })}
            onPress={() => {
              setFilter(chip.id);
            }}
          />
        ))}
      </ScrollView>
      {toggle === null ? null : (
        <View style={{ marginLeft: 'auto', paddingTop: 6, paddingBottom: 12, paddingRight: SIDE }}>{toggle}</View>
      )}
    </View>
  ) : search ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: SIDE, paddingBottom: 12 }}>
      <SearchField
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setSearching(text !== '');
        }}
        placeholder={s.menu.search}
        style={{ flex: 1 }}
      />
      {toggle}
    </View>
  ) : (
    toggle
  );

  const empty: ReactElement =
    menu.entries.length === 0 ? (
      <EmptyState title={s.menu.empty} detail={s.menu.emptyDetail} />
    ) : (
      <EmptyState title={s.menu.noResults} detail={s.menu.noResultsDetail} />
    );

  return (
    <View
      style={{ flex: 1 }}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
    >
      {toolbar}
      <Animated.View style={[{ flex: 1 }, swap]}>
        <FlashList
          // A new layout or column count lays the grid out afresh.
          key={`${layout}:${String(gridColumns)}`}
          data={entries}
          numColumns={gridColumns}
          renderItem={render}
          keyExtractor={(item) => item.id}
          extraData={{ inCart, selectedEntryId, compact, tile }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: SIDE - half,
            paddingTop: 4 - Math.min(4, half),
            paddingBottom: bottomInset,
          }}
          ListEmptyComponent={empty}
          {...(footer === undefined
            ? {}
            : { ListFooterComponent: <View style={{ padding: half, paddingTop: 16 }}>{footer}</View> })}
        />
      </Animated.View>
    </View>
  );
}

/**
 * The grid fading and settling in when the member switches layouts (a quick spring; with reduced motion it just
 * appears). Not on the first frame: a remembered layout shows at once.
 */
function useLayoutSwap(layout: MenuLayout) {
  const progress = useSharedValue(1);
  const previousRef = useRef(layout);
  useEffect(() => {
    if (previousRef.current === layout) return;
    previousRef.current = layout;
    progress.set(0);
    progress.set(withSpring(1, springs.snappy));
  }, [layout, progress]);
  return useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ scale: 0.96 + 0.04 * progress.get() }],
  }));
}
