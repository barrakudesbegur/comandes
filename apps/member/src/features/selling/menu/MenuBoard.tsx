import { useQuery } from '@tanstack/react-query';
import { createContext, use, type ComponentProps, Fragment, useId, useMemo, useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';

import type { EventId, MenuEntry, OptionId, VatRate } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { ApprovalHost } from '@/features/manage/guard';
import { DragItem, MoveButtons, useReorder } from '@/features/manage/menu/Reorder';
import { useMenuOrder } from '@/features/manage/menu/useMenuOrder';
import { m } from '@/features/manage/strings';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { cardColor, useTheme } from '@/theme';
import type { CardTone } from '@/theme/category';
import {
  Badge,
  Button,
  EmptyState,
  Glyph,
  MembersOnlyMark,
  PressableScale,
  Sheet,
  Skeleton,
  Sticker,
  Text,
  toast,
} from '@/ui';

import type { CartLine, MenuCartLine } from '../cart/cart.ts';
import { sellingMenuQuery } from '../data/queries.ts';
import { s } from '../strings.ts';
import {
  BOARD_GAP,
  boardColumns,
  boardFamilies,
  boardSize,
  pickCount,
  placeBoard,
  stepChoices,
  TABLE_HEADER,
  TABLE_SIDE,
  TABLE_ROW,
  TABLE_PADDING,
  tileCount,
  tileLabel,
  tileOptionIds,
  type BoardCell,
  type BoardTile,
  type StepChoice,
} from './board.ts';
import { BoardGrid } from './BoardGrid.tsx';
import { gridPlan } from './grid.ts';
import { optionsAction } from './options-action.ts';
import { checkPick, initialPick, type ProductPick } from './product-pick.ts';

export interface MenuBoardProps {
  readonly eventId: EventId;
  readonly arranging: boolean;
  readonly onFinish: () => void;
  readonly source: 'selling' | 'bar';
  /** «Tauler» shows the names; «Només dibuixos» hides them, with every tile in the same place. */
  readonly labels: boolean;
  /** The bar's tablet: more columns and a table for a second step. */
  readonly wide?: boolean;
  /** The order so far, for the badges. */
  readonly lines: readonly CartLine[];
  readonly defaultVatRate: VatRate;
  readonly onAdd: (line: MenuCartLine) => void;
  /** The product sheet: a long press, or a tile whose picks don't fit the board. */
  readonly onSheet: (entry: MenuEntry, start?: ProductPick) => void;
  /** «Import lliure», at the end of the last row. */
  readonly onCustom?: () => void;
  /** Kept clear at the bottom (the cart bar and the tab bar float over it), so nothing moves when they appear. */
  readonly bottomInset?: number;
}

const SIDE = 10;
const ArrangingContext = createContext(false);

/** While dragging, only the family is interactive, including for keyboard and assistive technology. */
function BoardPress(props: ComponentProps<typeof PressableScale>): ReactNode {
  return use(ArrangingContext) ? <View style={props.style}>{props.children}</View> : <PressableScale {...props} />;
}

/**
 * «Tauler» (board.ts; screens.md › Nova): the whole menu on one screen, a tile per pick, every tile in a place that
 * never moves. One tap adds one; a tile with a second step asks it in a tray (phone) or a table (tablet); a long press
 * opens the product sheet for notes and extras. The tiles grow to fill the screen, never smaller than a thumb hits
 * walking (58 pt): below that the board scrolls, with the same places.
 */
export function MenuBoard({
  eventId,
  arranging,
  onFinish,
  source,
  labels,
  wide = false,
  lines,
  defaultVatRate,
  onAdd,
  onSheet,
  onCustom,
  bottomInset = 0,
}: MenuBoardProps): ReactNode {
  const menuQuery = useQuery(sellingMenuQuery(eventId));
  const menu = menuQuery.data;
  const [box, setBox] = useState<{ readonly width: number; readonly height: number } | undefined>(undefined);
  const [stepping, setStepping] = useState<BoardTile | undefined>(undefined);
  const families = useMemo(() => (menu === undefined ? [] : boardFamilies(menu)), [menu]);

  const entries = families.flatMap((family) => family.tiles[0]?.entry ?? []);
  const move = useMenuOrder(eventId, entries, source);
  const order = useReorder(entries, move);
  const inner = (box?.width ?? 0) - 2 * SIDE;
  const [grouping, setGrouping] = useState(false);
  if (!arranging && grouping) setGrouping(false);
  // Narrow bar and Nova share the phone layout, including Nova’s custom amount position.
  const custom = onCustom !== undefined || (arranging && !wide);
  const plan = useMemo(() => gridPlan(families, inner, wide, custom), [families, inner, wide, custom]);
  const columns = boardColumns(inner, wide);
  const rows = useMemo(
    () => placeBoard(families, columns, { tables: wide, availableWidth: inner, custom: onCustom !== undefined }),
    [families, columns, wide, onCustom, inner],
  );
  const size = boardSize(rows, (box?.height ?? 0) - bottomInset - 12);
  const cellWidth = (count: number): number => Math.floor((inner - BOARD_GAP * (count - 1)) / count);
  const cell = cellWidth(columns);

  const add = (tile: BoardTile, optionIds: readonly OptionId[]): void => {
    const checked = checkPick(
      tile.entry,
      { variantId: tile.variantId, optionIds, quantity: 1, note: '' },
      defaultVatRate,
    );
    if (!checked.ok) {
      haptics.warning();
      toast.show({ message: checked.message });
      return;
    }
    onAdd(checked.line);
  };

  const options = (tile: BoardTile, mixer?: OptionId): void => {
    setStepping(undefined);
    if (tile.kind === 'sheet') {
      onSheet(tile.entry);
      return;
    }
    const start = initialPick(tile.entry);
    const optionIds = [...tileOptionIds(tile)];
    const second = mixer ?? tile.step?.options.find((option) => !option.soldOut)?.id;
    if (second !== undefined) optionIds.push(second);
    onSheet(tile.entry, { ...start, variantId: tile.variantId, optionIds });
  };

  const press = (tile: BoardTile): void => {
    if (tile.state !== 'onSale') {
      haptics.warning();
      return;
    }
    if (tile.kind === 'sheet') onSheet(tile.entry);
    else if (tile.kind === 'step') setStepping(tile);
    else add(tile, tileOptionIds(tile));
  };

  function slot(key: string, tile: BoardTile | undefined, child: ReactNode, label = tile?.name): ReactNode {
    if (!arranging) return <Fragment key={key}>{child}</Fragment>;
    if (tile === undefined) {
      return (
        <View key={key} pointerEvents="none" aria-hidden style={{ opacity: 0.4 }}>
          {child}
        </View>
      );
    }
    return (
      <DragItem key={key} board order={order} item={tile.entry} label={label ?? tile.name}>
        {child}
      </DragItem>
    );
  }

  let body: ReactNode;
  if (menu === undefined) {
    body = menuQuery.isError ? (
      <EmptyState
        title={t.errors.generic}
        action={<Button label={t.common.retry} onPress={() => void menuQuery.refetch()} />}
      />
    ) : (
      <View
        accessibilityLabel={s.menu.loading}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: BOARD_GAP, padding: SIDE }}
      >
        {Array.from({ length: 15 }, (_, index) => (
          <Skeleton key={index} width={Math.max(cell, 40)} height={58} />
        ))}
      </View>
    );
  } else if (families.length === 0) {
    body = <EmptyState title={s.menu.empty} detail={s.menu.emptyDetail} />;
  } else if (box !== undefined && !grouping && inner > 0) {
    body = (
      <BoardGrid
        key={(wide ? 'tablet' : 'phone') + (arranging ? 'edit' : 'sell')}
        eventId={eventId}
        arranging={arranging}
        source={source}
        wide={wide}
        custom={custom}
        layout={menu.boards?.[wide ? 'tablet' : 'phone']}
        plan={plan}
        width={inner}
        height={box.height - bottomInset - 12}
        bottom={bottomInset}
        onFinish={onFinish}
        onFamilies={() => {
          setGrouping(true);
        }}
        renderTable={(tiles) => (
          <BoardTable tiles={tiles} lines={lines} labels={labels || arranging} onPick={add} onMore={options} />
        )}
        renderCell={(item, width, height) => (
          <Cell
            cell={item}
            width={width}
            height={height}
            labels={labels || arranging}
            lines={lines}
            selected={item.kind === 'tile' && stepping?.key === item.tile.key}
            onPress={press}
            onLongPress={options}
            onCustom={onCustom}
          />
        )}
      />
    );
  } else if (box !== undefined) {
    body = (
      <ScrollView
        scrollEnabled={arranging || size.scrolls}
        showsVerticalScrollIndicator={arranging || size.scrolls}
        contentContainerStyle={{
          paddingHorizontal: SIDE,
          paddingTop: 4,
          paddingBottom: bottomInset + 8,
          gap: BOARD_GAP,
        }}
      >
        {rows.map((row, index) =>
          row.kind === 'table' ? (
            slot(
              `table:${String(index)}`,
              row.tiles[0],
              <BoardTable tiles={row.tiles} lines={lines} labels={labels || arranging} onPick={add} onMore={options} />,
              row.tiles[0]?.entry.name,
            )
          ) : (
            <View key={`row:${String(index)}`} style={{ flexDirection: 'row', gap: BOARD_GAP }}>
              {row.cells.map((item, at) =>
                slot(
                  item.kind === 'tile' ? item.tile.key : `${item.kind}:${String(at)}`,
                  item.kind === 'tile' ? item.tile : undefined,
                  <Cell
                    cell={item}
                    width={row.cells.length > columns ? cellWidth(row.cells.length) : cell}
                    height={size.tileHeight}
                    labels={labels || arranging}
                    lines={lines}
                    selected={item.kind === 'tile' && stepping?.key === item.tile.key}
                    onPress={press}
                    onLongPress={options}
                    onCustom={onCustom}
                  />,
                ),
              )}
            </View>
          ),
        )}
      </ScrollView>
    );
  }

  return (
    <View
      style={{ flex: 1 }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setBox((current) => (current?.width === width && current.height === height ? current : { width, height }));
      }}
    >
      <Animated.View entering={fade.entering} style={{ flex: 1 }}>
        {arranging ? (
          <GestureHandlerRootView style={{ flex: 1 }}>
            <ApprovalHost />
            {grouping ? (
              <View
                style={{ flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: SIDE, gap: 6 }}
              >
                <Button
                  size="sm"
                  label={s.grid.grid}
                  onPress={() => {
                    setGrouping(false);
                  }}
                />
                {order.selected === undefined ? (
                  <Text variant="sub" style={{ flex: 1 }}>
                    {m.menu.moveHint}
                  </Text>
                ) : (
                  <>
                    <Text variant="h" style={{ flex: 1 }}>
                      {order.selected.name}
                    </Text>
                    <MoveButtons order={order} item={order.selected} />
                  </>
                )}
              </View>
            ) : null}
            <ArrangingContext value>{body}</ArrangingContext>
          </GestureHandlerRootView>
        ) : (
          body
        )}
      </Animated.View>
      <StepSheet
        tile={stepping}
        lines={lines}
        onClose={() => {
          setStepping(undefined);
        }}
        onPick={(tile, option) => {
          setStepping(undefined);
          add(tile, [...tileOptionIds(tile), option]);
        }}
        onMore={options}
      />
    </View>
  );
}

function Cell({
  cell,
  width,
  height,
  labels,
  lines,
  selected,
  onPress,
  onLongPress,
  onCustom,
}: {
  readonly cell: BoardCell;
  readonly width: number;
  readonly height: number;
  readonly labels: boolean;
  readonly lines: readonly CartLine[];
  readonly selected: boolean;
  readonly onPress: (tile: BoardTile) => void;
  readonly onLongPress: (tile: BoardTile) => void;
  readonly onCustom: (() => void) | undefined;
}): ReactNode {
  if (cell.kind === 'gap') return <View style={{ width, height }} />;
  if (cell.kind === 'custom') {
    return (
      <CustomTile
        width={width * cell.span + BOARD_GAP * (cell.span - 1)}
        height={height}
        labels={labels}
        onPress={onCustom}
      />
    );
  }
  return (
    <Tile
      tile={cell.tile}
      width={width}
      height={height}
      labels={labels}
      count={tileCount(cell.tile, lines)}
      selected={selected}
      onPress={onPress}
      onLongPress={onLongPress}
    />
  );
}

/** The faint stripes on a tile that asks something more: a second step, or the sheet. */
function Stripes({ radius }: { readonly radius: number }): ReactNode {
  const { colors } = useTheme();
  const id = `stripes${useId().replaceAll(':', '')}`;
  return (
    <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <Pattern id={id} patternUnits="userSpaceOnUse" width={9} height={9} patternTransform="rotate(45)">
          <Rect width={3} height={9} fill={colors.text} fillOpacity={0.07} />
        </Pattern>
      </Defs>
      <Rect width="100%" height="100%" rx={radius} ry={radius} fill={`url(#${id})`} />
    </Svg>
  );
}

const RADIUS = 16;

/** Where a tile's «Només membres» mark sits: overhanging the top-left corner, as the count does the top-right. */
const MARK_CORNER = { position: 'absolute', top: -5, left: -4 } as const;

function Tile({
  tile,
  width,
  height,
  labels,
  count,
  selected,
  onPress,
  onLongPress,
}: {
  readonly tile: BoardTile;
  readonly width: number;
  readonly height: number;
  readonly labels: boolean;
  readonly count: number;
  readonly selected: boolean;
  readonly onPress: (tile: BoardTile) => void;
  readonly onLongPress: (tile: BoardTile) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const off = tile.state !== 'onSale';
  const tone: CardTone = off ? 'off' : tile.tone;
  const art = Math.max(26, Math.min(height > 96 ? 88 : labels ? 46 : 62, width - 6, height - 8 - (labels ? 14 : 0)));
  const note = off
    ? tile.state === 'soldOut'
      ? s.menu.soldOut
      : s.menu.unavailable
    : tile.left === undefined
      ? undefined
      : s.menu.left(tile.left);
  return (
    <BoardPress
      haptic={off ? false : tile.kind === 'add' ? 'impact' : 'selection'}
      onPress={() => {
        onPress(tile);
      }}
      {...optionsAction(() => {
        onLongPress(tile);
      })}
      accessibilityLabel={tileLabel(tile, count)}
      {...(selected ? { accessibilityState: { selected: true } } : {})}
      style={{
        width,
        height,
        borderRadius: RADIUS,
        backgroundColor: cardColor(colors, tone),
        boxShadow: off ? undefined : boxShadow(theme.shadows.small),
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 2,
        ...(selected ? { outlineColor: colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 2 } : {}),
      }}
    >
      {tile.kind === 'add' ? null : <Stripes radius={RADIUS} />}
      <Sticker source={tile.illustration} size={art} dimmed={off} />
      {labels ? (
        <Text
          variant="label"
          size={11}
          numberOfLines={1}
          adjustsFontSizeToFit={Platform.OS !== 'web'}
          minimumFontScale={0.8}
          maxFontSizeMultiplier={1.3}
          style={{ maxWidth: '100%', lineHeight: 14 }}
        >
          {tile.label}
        </Text>
      ) : null}
      {note === undefined ? null : (
        <View
          aria-hidden
          style={{
            position: 'absolute',
            // Past the members-only mark, when the tile has one.
            left: !off && tile.membersOnly ? 18 : 3,
            right: 3,
            ...(off ? { bottom: 3 } : { top: -5 }),
            alignItems: off ? 'center' : 'flex-start',
          }}
        >
          <View
            style={{
              paddingHorizontal: 5,
              borderRadius: 999,
              backgroundColor: off ? colors.text : colors.warnBg,
              boxShadow: boxShadow(theme.shadows.small),
            }}
          >
            <Text
              variant="label"
              size={10}
              color={off ? colors.bg : colors.warnText}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={{ lineHeight: 14 }}
            >
              {note}
            </Text>
          </View>
        </View>
      )}
      {tile.membersOnly ? <MembersOnlyMark style={MARK_CORNER} /> : null}
      {/* Keyed by the tile, so a tile that shows another pick after a menu change doesn't bump. */}
      <Badge key={tile.key} count={count} style={{ position: 'absolute', top: -5, right: -4 }} />
    </BoardPress>
  );
}

function CustomTile({
  width,
  height,
  labels,
  onPress,
}: {
  readonly width: number;
  readonly height: number;
  readonly labels: boolean;
  readonly onPress: (() => void) | undefined;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const size = Math.max(28, Math.min(labels ? 40 : 56, width - 12, height - (labels ? 24 : 10)));
  return (
    <BoardPress
      haptic="selection"
      {...(onPress === undefined ? {} : { onPress })}
      accessibilityLabel={s.menu.customAmount}
      style={{
        width,
        height,
        borderRadius: RADIUS,
        backgroundColor: colors.surface,
        boxShadow: boxShadow(theme.shadows.small),
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: labels && width > 2 * height ? 'row' : 'column',
        gap: 4,
        paddingHorizontal: 6,
      }}
    >
      <Sticker source="custom-amount" size={size} />
      {labels ? (
        <Text variant="label" size={11} numberOfLines={1} maxFontSizeMultiplier={1.3} style={{ lineHeight: 14 }}>
          {s.menu.customAmount}
        </Text>
      ) : null}
    </BoardPress>
  );
}

const TRAY_COLUMNS = 4;

function rowsOf<T>(items: readonly T[], size: number): readonly (readonly T[])[] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) rows.push(items.slice(index, index + size));
  return rows;
}

/** The phone's second step: a tray with the step's choices, always in the same order. A tap adds and closes it. */
function StepSheet({
  tile,
  lines,
  onClose,
  onPick,
  onMore,
}: {
  readonly tile: BoardTile | undefined;
  readonly lines: readonly CartLine[];
  readonly onClose: () => void;
  readonly onPick: (tile: BoardTile, option: OptionId) => void;
  readonly onMore: (tile: BoardTile, mixer?: OptionId) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [last, setLast] = useState<BoardTile | undefined>(tile);
  if (tile !== undefined && tile !== last) setLast(tile);
  const shown = tile ?? last;
  const choices = shown === undefined ? [] : stepChoices(shown);
  return (
    <Sheet
      open={tile !== undefined}
      onClose={onClose}
      title={shown === undefined ? '' : s.board.stepTitle(shown.label)}
      footer={
        shown === undefined ? undefined : (
          <Button
            label={s.board.more}
            onPress={() => {
              onMore(shown);
            }}
          />
        )
      }
    >
      <View style={{ gap: 8 }}>
        {shown === undefined
          ? null
          : rowsOf(choices, TRAY_COLUMNS).map((row) => (
              <View key={row[0]?.option.id ?? 'row'} style={{ flexDirection: 'row', gap: 8 }}>
                {row.map((choice) => (
                  <View key={choice.option.id} style={{ flex: 1 }}>
                    <ChoiceTile
                      onMore={onMore}
                      tile={shown}
                      choice={choice}
                      count={pickCount(shown, choice.option.id, lines)}
                      onPick={onPick}
                      style={{ height: 96 }}
                      colors={colors}
                    />
                  </View>
                ))}
                {Array.from({ length: TRAY_COLUMNS - row.length }, (_, index) => (
                  <View key={`gap${String(index)}`} style={{ flex: 1 }} />
                ))}
              </View>
            ))}
      </View>
    </Sheet>
  );
}

function ChoiceTile({
  tile,
  choice,
  onMore,
  count,
  onPick,
  style,
  colors,
  compact = false,
}: {
  readonly tile: BoardTile;
  readonly onMore: (tile: BoardTile, mixer: OptionId) => void;
  readonly choice: StepChoice;
  readonly count: number;
  readonly onPick: (tile: BoardTile, option: OptionId) => void;
  readonly style: { readonly width?: number | `${number}%`; readonly flexGrow?: number; readonly height: number };
  readonly colors: ReturnType<typeof useTheme>['colors'];
  readonly compact?: boolean;
}): ReactNode {
  const theme = useTheme();
  const off = choice.soldOut;
  return (
    <BoardPress
      {...optionsAction(() => {
        onMore(tile, choice.option.id);
      })}
      haptic={off ? false : 'impact'}
      onPress={() => {
        if (off) {
          haptics.warning();
          return;
        }
        onPick(tile, choice.option.id);
      }}
      accessibilityLabel={[
        `${tile.label} + ${choice.option.name}`,
        off ? s.menu.soldOut : undefined,
        choice.membersOnly ? s.menu.membersOnlyA11y : undefined,
        count > 0 ? s.menu.inOrder(count) : undefined,
      ]
        .filter((part) => part !== undefined)
        .join(', ')}
      style={{
        ...style,
        borderRadius: compact ? 12 : RADIUS,
        backgroundColor: cardColor(colors, off ? 'off' : tile.tone),
        boxShadow: off ? undefined : boxShadow(theme.shadows.small),
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
      }}
    >
      {compact && !choice.combination ? (
        <Glyph name="plus" size={16} color={colors.text2} />
      ) : (
        <Sticker source={choice.illustration} size={compact ? 36 : 58} dimmed={off} />
      )}
      {compact ? null : (
        <Text variant="label" size={12} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {choice.label}
        </Text>
      )}
      {/* The tablet's table marks the column's head instead of every cell. */}
      {choice.membersOnly && !compact ? <MembersOnlyMark style={MARK_CORNER} /> : null}
      <Badge count={count} style={{ position: 'absolute', top: -5, right: -4 }} />
    </BoardPress>
  );
}

/**
 * The tablet's table for a family with a second step (a Combinat): its tiles down the side, the step's choices across
 * the top in the phone tray's order, and one tap per drink.
 */
function BoardTable({
  onMore,
  tiles,
  lines,
  labels,
  onPick,
}: {
  readonly onMore: (tile: BoardTile, mixer: OptionId) => void;
  readonly tiles: readonly BoardTile[];
  readonly lines: readonly CartLine[];
  readonly labels: boolean;
  readonly onPick: (tile: BoardTile, optionIds: readonly OptionId[]) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const first = tiles[0];
  if (first === undefined) return null;
  const header = stepChoices(first);
  const side = TABLE_SIDE;
  return (
    <View
      role="group"
      accessibilityLabel={first.entry.name}
      style={{
        padding: TABLE_PADDING / 2,
        gap: 5,
        borderRadius: 20,
        backgroundColor: colors.surface,
        boxShadow: boxShadow(theme.shadows.small),
      }}
    >
      <View style={{ flexDirection: 'row', gap: 5, height: TABLE_HEADER - 5, alignItems: 'flex-end' }}>
        <View style={{ width: side }}>
          <Text variant="h" numberOfLines={1}>
            {first.entry.name}
          </Text>
        </View>
        {header.map((choice) => (
          <View key={choice.option.id} aria-hidden style={{ flex: 1, alignItems: 'center', gap: 2 }}>
            <View>
              <Sticker source={choice.option.illustration} size={28} />
              {choice.membersOnly ? <MembersOnlyMark style={{ position: 'absolute', top: -6, left: -12 }} /> : null}
            </View>
            {labels ? (
              <Text variant="caption" tone="secondary" numberOfLines={1} maxFontSizeMultiplier={1.2}>
                {choice.label}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      {tiles.map((tile) => (
        <View key={tile.key} style={{ flexDirection: 'row', gap: 5, height: TABLE_ROW }}>
          <View aria-hidden style={{ width: side, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View>
              <Sticker source={tile.illustration} size={34} dimmed={tile.state !== 'onSale'} />
              {tile.membersOnly ? <MembersOnlyMark style={{ position: 'absolute', top: -4, left: -6 }} /> : null}
            </View>
            {labels ? (
              <Text variant="h" size={14} numberOfLines={1} style={{ flexShrink: 1 }}>
                {tile.label}
              </Text>
            ) : null}
          </View>
          {stepChoices(tile).map((choice) => (
            <View key={choice.option.id} style={{ flex: 1 }}>
              <ChoiceTile
                tile={tile}
                onMore={onMore}
                choice={{ ...choice, soldOut: choice.soldOut || tile.state !== 'onSale' }}
                count={pickCount(tile, choice.option.id, lines)}
                onPick={(picked, option) => {
                  onPick(picked, [...tileOptionIds(picked), option]);
                }}
                style={{ height: TABLE_ROW }}
                colors={colors}
                compact
              />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
