import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { useQuery } from '@tanstack/react-query';
import { useState, type ReactElement, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId, MenuEntry, MenuEntryId } from '@comandes/domain';

import { fade } from '@/motion';
import { t } from '@/strings';
import { Button, Chip, EmptyState, IconButton, SearchField, SkeletonCard } from '@/ui';

import { sellingMenuQuery } from '../data/queries.ts';
import { s } from '../strings.ts';
import { ALL, categoryChips, entryCard, visibleEntries, type CategoryFilter } from './menu-view.ts';
import { PRODUCT_CARD_HEIGHT, ProductCard } from './ProductCard.tsx';

export interface MenuGridProps {
  readonly eventId: EventId;
  /** A tap on an entry on sale. Sold-out and unavailable entries only play the warning haptic. */
  readonly onPick: (entry: MenuEntry) => void;
  /** A long press: the phone opens the product sheet even for entries with nothing to pick. */
  readonly onLongPick?: (entry: MenuEntry) => void;
  /** Two on a phone, three on the bar's tablet panel. */
  readonly columns?: number;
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
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: GAP, padding: 16 }}
        accessibilityLabel={s.menu.loading}
      >
        {[0, 1, 2, 3].map((index) => (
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
  const half = GAP / 2;
  const compact = columns > 2;

  const render: ListRenderItem<MenuEntry> = ({ item }) => (
    <View style={{ padding: half }}>
      <ProductCard
        entry={item}
        card={entryCard(item, menu.categories, inCart?.get(item.id) ?? 0)}
        onPress={onPick}
        {...(onLongPick === undefined ? {} : { onLongPress: onLongPick })}
        selected={item.id === selectedEntryId}
        compact={compact}
      />
    </View>
  );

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
      <IconButton
        glyph="close"
        accessibilityLabel={s.menu.closeSearch}
        onPress={() => {
          setSearching(false);
          setQuery('');
        }}
      />
    </Animated.View>
  ) : chips ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // The chips filter the grid (they don't switch pages), so they're a labelled group of buttons, not tabs.
      role="group"
      accessibilityLabel={s.menu.categories}
      contentContainerStyle={{ gap: 9, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 12 }}
      style={{ flexGrow: 0 }}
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
  ) : search ? (
    <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
      <SearchField
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setSearching(text !== '');
        }}
        placeholder={s.menu.search}
      />
    </View>
  ) : null;

  const empty: ReactElement =
    menu.entries.length === 0 ? (
      <EmptyState title={s.menu.empty} detail={s.menu.emptyDetail} />
    ) : (
      <EmptyState title={s.menu.noResults} detail={s.menu.noResultsDetail} />
    );

  return (
    <View style={{ flex: 1 }}>
      {toolbar}
      <FlashList
        data={entries}
        numColumns={columns}
        renderItem={render}
        keyExtractor={(item) => item.id}
        extraData={{ inCart, selectedEntryId, compact }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 16 - half,
          paddingTop: 4 - Math.min(4, half),
          paddingBottom: bottomInset,
        }}
        ListEmptyComponent={empty}
        {...(footer === undefined
          ? {}
          : { ListFooterComponent: <View style={{ padding: half, paddingTop: 16 }}>{footer}</View> })}
      />
    </View>
  );
}
