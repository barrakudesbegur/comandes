import { useState, type ReactElement, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  FadeInUp,
  FadeOutRight,
  LayoutAnimationConfig,
  LinearTransition,
  ReduceMotion,
} from 'react-native-reanimated';

import { springs } from '@/motion';

import { columnWidth, placeMasonry, rememberColumns, type MasonryLayout } from './masonry.ts';

/**
 * The queue's masonry (screens.md › Queue), drawn by hand rather than with FlashList's masonry so that a ticket
 * keeps its column and every move animates:
 * - each card is measured (`onLayout`) and placed by `placeMasonry`: a new ticket goes into the shortest column, an
 *   older one stays where it was (masonry.ts);
 * - a new ticket slides up into place; one marked «Llest» slides out towards the shelf, and the cards under it glide
 *   up in their column;
 * - until a card is measured it's placed by an estimate, so nothing jumps on the first frame.
 *
 * A station's queue is tens of tickets at most, so it isn't virtualized.
 */
export interface TicketMasonryProps<T> {
  readonly items: readonly T[];
  readonly keyOf: (item: T) => string;
  /** A first guess of an item's height, before it's measured. */
  readonly estimate: (item: T) => number;
  readonly renderItem: (item: T) => ReactElement;
  readonly columns: number;
  readonly gap: number;
  readonly width: number;
}

const entering = FadeInUp.springify()
  .duration(springs.bouncy.duration)
  .dampingRatio(0.72)
  .reduceMotion(ReduceMotion.System);
const exiting = FadeOutRight.duration(200).reduceMotion(ReduceMotion.System);
const layoutTransition = LinearTransition.springify()
  .duration(springs.gentle.duration)
  .dampingRatio(1)
  .reduceMotion(ReduceMotion.System);

interface ColumnMemory {
  readonly columns: number;
  readonly map: ReadonlyMap<string, number>;
}

function sameColumns(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, column] of a) if (b.get(key) !== column) return false;
  return true;
}

export function TicketMasonry<T>({
  items,
  keyOf,
  estimate,
  renderItem,
  columns,
  gap,
  width,
}: TicketMasonryProps<T>): ReactNode {
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());
  // Where each ticket went last time, so it stays in its column (and a «Desfer» puts it back there). Kept as state
  // and updated during render when it changes (React's «storing information from previous renders»).
  const [memory, setMemory] = useState<ColumnMemory>(() => ({ columns, map: new Map() }));
  const previous = memory.columns === columns ? memory.map : undefined;
  const layout: MasonryLayout = placeMasonry(
    items.map((item) => {
      const key = keyOf(item);
      return { key, height: measured.get(key) ?? estimate(item) };
    }),
    { columns, gap, ...(previous === undefined ? {} : { previous }) },
  );
  const next = rememberColumns(layout, previous);
  if (memory.columns !== columns || !sameColumns(next, memory.map)) setMemory({ columns, map: next });

  const cellWidth = columnWidth(width, columns, gap);
  const onMeasure = (key: string) => (event: LayoutChangeEvent) => {
    const height = Math.round(event.nativeEvent.layout.height);
    setMeasured((current) => {
      if (current.get(key) === height) return current;
      const updated = new Map(current);
      updated.set(key, height);
      return updated;
    });
  };

  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  return (
    <LayoutAnimationConfig skipEntering>
      <View style={{ height: layout.height, width: '100%' }}>
        {width <= 0
          ? null
          : layout.placements.map((placement) => {
              const item = byKey.get(placement.key);
              if (item === undefined) return null;
              return (
                <Animated.View
                  key={placement.key}
                  entering={entering}
                  exiting={exiting}
                  layout={layoutTransition}
                  onLayout={onMeasure(placement.key)}
                  style={{
                    position: 'absolute',
                    top: placement.y,
                    left: placement.column * (cellWidth + gap),
                    width: cellWidth,
                  }}
                >
                  {renderItem(item)}
                </Animated.View>
              );
            })}
      </View>
    </LayoutAnimationConfig>
  );
}
