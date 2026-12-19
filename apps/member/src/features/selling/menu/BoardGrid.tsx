import { useMemo, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useOptimisticMutation, type Menu } from '@/api';
import { guardChange } from '@/features/manage/guard';
import { DragItem, useReorder } from '@/features/manage/menu/Reorder';
import { saveBoard } from '@/features/manage/mutations';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Chip, Glyph, IconButton, Sheet, Text, toast } from '@/ui';

import { s } from '../strings.ts';
import { BOARD_GAP, type BoardTile, type BoardCell } from './board.ts';
import {
  CUSTOM,
  MAX_ROWS,
  changeColumns,
  fitGrid,
  insertRow,
  linkedRow,
  measureGrid,
  moveSlot,
  resizeTile,
  resolveGrid,
  slotsOf,
  swapRows,
  tableKey,
  toggleTable,
  type Grid,
  type GridPlan,
  type Slot,
} from './grid.ts';

const g = s.grid;
const sizes = [
  [1, 1],
  [2, 1],
  [1, 2],
  [2, 2],
] as const;

interface Props {
  readonly eventId: EventId;
  readonly source: 'selling' | 'bar';
  readonly arranging: boolean;
  readonly wide: boolean;
  readonly plan: GridPlan;
  readonly layout: NonNullable<Menu['boards']>['phone'];
  readonly custom: boolean;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
  readonly onFinish: () => void;
  readonly onFamilies: () => void;
  readonly renderTable: (tiles: readonly BoardTile[]) => ReactNode;
  readonly renderCell: (cell: BoardCell, width: number, height: number) => ReactNode;
}
interface Draft {
  readonly version: number;
  readonly rows: Grid | null;
}

/** One canvas for both views. The draft is local until the manager publishes it, then the
 * event updates every board of this format at once. Menu availability remains live while editing. */
export function BoardGrid({
  eventId,
  source,
  arranging,
  wide,
  plan,
  layout,
  custom,
  width,
  height,
  bottom,
  onFinish,
  onFamilies,
  renderTable,
  renderCell,
}: Props): ReactNode {
  const { colors } = useTheme();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const mutation = useOptimisticMutation(saveBoard);
  const [history, setHistory] = useState<Draft[]>([]);
  const [dialog, setDialog] = useState<'slot' | 'board'>();
  const [asking, setAsking] = useState(false);
  const draft = history.at(-1);
  const version = layout?.version ?? 0;
  const changed = draft !== undefined;
  const rows = draft === undefined ? (layout?.rows ?? null) : draft.rows;
  const grid = useMemo(() => fitGrid(resolveGrid(plan, rows, custom), plan.limit), [plan, rows, custom]);
  const slots = useMemo(
    () =>
      slotsOf(grid).map((slot) => {
        const name =
          slot.key === null
            ? g.gap
            : slot.key === CUSTOM
              ? s.menu.customAmount
              : (plan.tiles.get(slot.key)?.name ?? plan.tables.get(slot.key)?.[0]?.entry.name ?? g.gap);
        return { ...slot, name };
      }),
    [grid, plan],
  );

  const apply = (next: Grid | null): void => {
    if (next === grid) {
      haptics.warning();
      toast.show({ message: g.blocked });
      return;
    }
    if (next !== null && next.length > MAX_ROWS) {
      toast.error(g.limit);
      return;
    }
    setHistory((current) => [...current.slice(-49), { version: draft?.version ?? version, rows: next }]);
    setDialog(undefined);
    haptics.success();
  };
  const move = (from: string, to: string): void => {
    const a = slots.find((item) => item.id === from);
    const b = slots.find((item) => item.id === to);
    if (a === undefined || b === undefined) return;
    apply(moveSlot(grid, a, b));
  };
  const order = useReorder(slots, move, true);
  const selected = slots.find((slot) => slot.id === order.selected?.id);
  const openSlot = (slot: Slot): void => {
    if (selected === undefined) {
      order.setPicked(slot.id);
      return;
    }
    if (selected.id === slot.id) {
      order.setPicked(undefined);
      return;
    }
    move(selected.id, slot.id);
    order.setPicked(undefined);
  };

  const publish = async (): Promise<void> => {
    if (asking || draft === undefined) return;
    if (draft.version !== version) {
      toast.error(g.stale);
      return;
    }
    setAsking(true);
    try {
      const guard = await guardChange({
        action: 'menu.edit',
        eventId,
        title: wide ? g.saveTablet : g.savePhone,
        message: g.shared,
        confirmLabel: t.common.save,
      });
      if (guard === null) return;
      mutation.mutate({ eventId, source, device: wide ? 'tablet' : 'phone', version, rows: draft.rows, ...guard });
      haptics.success();
      onFinish();
    } finally {
      setAsking(false);
    }
  };
  const measured = measureGrid(grid, plan, height, wide);
  const addRow = (): void => {
    apply(insertRow(grid, grid.length - 1, plan.columns));
    order.setPicked(undefined);
    requestAnimationFrame(() => scrollRef.current?.scrollToEnd());
  };
  const row = selected?.row ?? 0;
  const columns = grid[row]?.length ?? plan.columns;
  const key = selected?.key;
  const table = key !== null && key !== undefined && plan.tables.has(key);
  const tile = key === null || key === undefined ? undefined : plan.tiles.get(key);
  const mixer = table ? key : tile === undefined ? undefined : tableKey(tile);
  const linked = linkedRow(grid, row);
  const afterEdit = (next: Grid | null): void => {
    apply(next);
    order.setPicked(undefined);
  };
  return (
    <>
      {arranging ? (
        <View style={{ gap: 6, paddingHorizontal: 10, paddingBottom: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
              {wide ? g.tablet : g.phone}
            </Text>
            <IconButton
              glyph="undo"
              accessibilityLabel={t.common.undo}
              disabled={!changed}
              onPress={() => {
                setHistory((prev) => prev.slice(0, -1));
                order.setPicked(undefined);
              }}
            />
            <IconButton glyph="plus" accessibilityLabel={g.add} onPress={addRow} />
            <IconButton
              glyph="more"
              accessibilityLabel={g.options}
              onPress={() => {
                setDialog('board');
              }}
            />
            <Button
              variant="primary"
              size="sm"
              label={t.common.save}
              disabled={!changed || asking}
              onPress={() => void publish()}
            />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
            {selected === undefined ? (
              <Text variant="sub" style={{ flex: 1 }}>
                {g.hint}
              </Text>
            ) : (
              <>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {selected.name}
                  </Text>
                  <Text variant="sub" numberOfLines={1}>
                    {g.spot(row, selected.col)}
                  </Text>
                </View>
                <Button
                  icon="settings"
                  variant="tint"
                  size="sm"
                  label={g.adjust}
                  onPress={() => {
                    setDialog('slot');
                  }}
                />
                <IconButton
                  glyph="close"
                  variant="ghost"
                  accessibilityLabel={t.common.cancel}
                  onPress={() => {
                    order.setPicked(undefined);
                  }}
                />
              </>
            )}
          </View>
        </View>
      ) : null}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: 4, paddingBottom: bottom + 8, paddingHorizontal: 10 }}
      >
        <View style={{ height: measured.total, width }}>
          {slots.map((slot) => {
            const count = grid[slot.row]?.length ?? 1;
            const unit = (width + BOARD_GAP) / count;
            const w = unit * slot.width - BOARD_GAP;
            const h = measured.tileHeight * slot.height + (slot.height - 1) * BOARD_GAP;
            const pick = slot.key === null ? undefined : plan.tiles.get(slot.key);
            const group = slot.key === null ? undefined : plan.tables.get(slot.key);
            const cell =
              group !== undefined ? (
                renderTable(group)
              ) : pick !== undefined ? (
                renderCell({ kind: 'tile', tile: pick }, w, h)
              ) : slot.key === CUSTOM ? (
                renderCell({ kind: 'custom', span: 1 }, w, h)
              ) : arranging ? (
                <View
                  style={{
                    width: w,
                    height: h,
                    borderRadius: 16,
                    borderWidth: 2,
                    borderStyle: 'dashed',
                    borderColor: colors.line,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Glyph name={selected === undefined ? 'plus' : 'arrowRight'} color={colors.text2} size={18} />
                </View>
              ) : null;
            if (cell === null) return null;
            return (
              <Animated.View
                key={slot.id}
                {...(arranging ? { layout: listItem.layout } : {})}
                style={{
                  position: 'absolute',
                  top: measured.offsets[slot.row] ?? 0,
                  left: unit * slot.col,
                  width: w,
                  zIndex: selected?.id === slot.id ? 2 : 0,
                }}
              >
                {arranging ? (
                  <DragItem
                    board
                    item={slot}
                    label={`${slot.name}, ${g.spot(slot.row, slot.col)}`}
                    order={order}
                    onSelect={() => {
                      openSlot(slot);
                    }}
                  >
                    {cell}
                  </DragItem>
                ) : (
                  cell
                )}
              </Animated.View>
            );
          })}
        </View>
      </ScrollView>
      {arranging ? (
        <Sheet
          open={dialog !== undefined}
          title={dialog === 'slot' ? (selected?.name ?? g.adjust) : g.options}
          onClose={() => {
            setDialog(undefined);
          }}
        >
          <View style={{ gap: 14 }}>
            {dialog === 'slot' && selected !== undefined ? (
              <>
                {!table && key !== null ? (
                  <>
                    <Text variant="h">{g.size}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {sizes.map(([x, y]) => {
                        const label = `${String(x)} × ${String(y)}`;
                        return (
                          <Chip
                            key={label}
                            variant="soft"
                            label={label}
                            selected={selected.width === x && selected.height === y}
                            disabled={x > columns}
                            onPress={() => {
                              if (selected.width !== x || selected.height !== y) {
                                apply(resizeTile(grid, selected, x, y));
                              }
                            }}
                          />
                        );
                      })}
                    </View>
                  </>
                ) : null}
                {mixer !== undefined && plan.tables.has(mixer) ? (
                  <Button
                    label={table ? g.collapse : g.expand}
                    variant="tint"
                    onPress={() => {
                      afterEdit(toggleTable(grid, plan, mixer));
                    }}
                  />
                ) : null}
                <Text variant="h">{g.row(row)}</Text>
                {!table ? (
                  <>
                    <Text variant="bodyStrong">{g.columns}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      {Array.from({ length: plan.limit }, (_, i) => i + 1).map((count) => (
                        <Chip
                          key={count}
                          variant="soft"
                          label={String(count)}
                          selected={columns === count}
                          disabled={linked}
                          onPress={() => {
                            if (count !== columns) afterEdit(changeColumns(grid, row, count, plan.limit));
                          }}
                        />
                      ))}
                    </View>
                  </>
                ) : null}
                {linked ? <Text variant="sub">{g.locked}</Text> : null}
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  <Chip
                    label={g.up}
                    glyph="chevronUp"
                    variant="soft"
                    disabled={row === 0 || linked || linkedRow(grid, row - 1)}
                    onPress={() => {
                      afterEdit(swapRows(grid, row, row - 1));
                    }}
                  />
                  <Chip
                    label={g.down}
                    glyph="chevronDown"
                    variant="soft"
                    disabled={row === grid.length - 1 || linked || linkedRow(grid, row + 1)}
                    onPress={() => {
                      afterEdit(swapRows(grid, row, row + 1));
                    }}
                  />
                </View>
                <Button
                  label={g.insert}
                  icon="plus"
                  variant="soft"
                  onPress={() => {
                    afterEdit(insertRow(grid, row, table ? plan.columns : columns));
                  }}
                />
                {grid[row]?.every((item) => item === null) === true ? (
                  <Button
                    label={g.remove}
                    variant="danger"
                    onPress={() => {
                      afterEdit(grid.filter((_, y) => y !== row));
                    }}
                  />
                ) : null}
              </>
            ) : (
              <>
                <Text variant="sub">{g.selectRow}</Text>
                <Button label={g.add} icon="plus" variant="soft" onPress={addRow} />
                <Button
                  label={g.compact}
                  variant="soft"
                  disabled={!grid.some((line) => line.every((item) => item === null))}
                  onPress={() => {
                    afterEdit(grid.filter((line) => line.some((item) => item !== null)));
                  }}
                />
                <Button
                  label={g.reset}
                  variant="tint"
                  disabled={rows === null}
                  icon="refresh"
                  onPress={() => {
                    afterEdit(null);
                  }}
                />
                <Text variant="sub">{g.resetHint}</Text>
                {!changed && rows === null ? (
                  <Button label={g.family} icon="sort" variant="soft" onPress={onFamilies} />
                ) : null}
              </>
            )}
          </View>
        </Sheet>
      ) : null}
    </>
  );
}
