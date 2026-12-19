import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';

import { listItem, springs, useReducedMotion } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Glyph, IconButton, Text } from '@/ui';

import { m } from '../strings.ts';

interface Item {
  readonly id: string;
  readonly name: string;
  readonly categoryId?: string;
}
interface Box {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
interface Point {
  readonly absoluteX: number;
  readonly absoluteY: number;
}

export type Move = (from: string, to: string) => void;

/** Measure on pickup, so scrolling, wrapped rows and the tablet's table need no fixed slot sizes.
 * Several targets can belong to the same product. Dropping outside the group cancels the move. */
export function useReorder(items: readonly Item[], move: Move, clearOnDrop = false) {
  const elementsRef = useRef(new Map<ComponentRef<typeof View>, string>());
  const boxesRef = useRef<Box[]>([]);
  const overRef = useRef<string | undefined>(undefined);
  const [picked, setPicked] = useState<string>();
  const [target, setTarget] = useState<string>();
  const selected = items.find((item) => item.id === picked);

  function pick(id: string): void {
    setPicked(id);
    haptics.selection();
    boxesRef.current = [];
    overRef.current = id;
    const measured = boxesRef.current;
    for (const [view, key] of elementsRef.current) {
      view.measureInWindow((x, y, width, height) => {
        measured.push({ id: key, x, y, width, height });
      });
    }
  }

  function hover(from: Item, point: Point): string | undefined {
    const box = boxesRef.current.find(
      (slot) =>
        point.absoluteX >= slot.x - 3 &&
        point.absoluteX <= slot.x + slot.width + 3 &&
        point.absoluteY >= slot.y - 3 &&
        point.absoluteY <= slot.y + slot.height + 3,
    );
    const id = items.find((item) => item.id === box?.id && item.categoryId === from.categoryId)?.id;
    if (overRef.current !== id) {
      overRef.current = id;
      if (id !== undefined) haptics.selection();
      setTarget(id);
    }
    return id;
  }

  function drop(from: Item, point: Point, canceled: boolean): void {
    const to = canceled ? undefined : hover(from, point);
    setTarget(undefined);
    if (to !== undefined && to !== from.id) {
      move(from.id, to);
      if (clearOnDrop) setPicked(undefined);
    }
  }

  function neighbours(item: Item) {
    const siblings = items.filter((other) => other.categoryId === item.categoryId);
    const at = siblings.indexOf(item);
    const before = siblings[at - 1];
    const after = siblings[at + 1];
    return {
      up:
        before === undefined
          ? undefined
          : () => {
              move(item.id, before.id);
            },
      down:
        after === undefined
          ? undefined
          : () => {
              move(item.id, after.id);
            },
    };
  }
  return { elementsRef, selected, setPicked, target, pick, hover, drop, neighbours };
}

type Ordering = ReturnType<typeof useReorder>;

export function MoveButtons({ order, item }: { readonly order: Ordering; readonly item: Item }): ReactNode {
  const { up, down } = order.neighbours(item);
  return (
    <View style={{ flexDirection: 'row', gap: 4 }}>
      <IconButton
        glyph="chevronUp"
        accessibilityLabel={`${m.menu.moveUp} · ${item.name}`}
        disabled={up === undefined}
        onPress={() => up?.()}
      />
      <IconButton
        glyph="chevronDown"
        accessibilityLabel={`${m.menu.moveDown} · ${item.name}`}
        disabled={down === undefined}
        onPress={() => down?.()}
      />
    </View>
  );
}

export function DragItem({
  order,
  item,
  children,
  board = false,
  label = item.name,
  onSelect,
}: {
  readonly order: Ordering;
  readonly item: Item;
  readonly children: ReactNode;
  readonly board?: boolean;
  readonly label?: string;
  readonly onSelect?: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const tilt = useSharedValue(0);
  const dx = useSharedValue(0);
  const dy = useSharedValue(0);
  const active = order.selected?.id === item.id;
  const target = order.target === item.id;
  const { up, down } = order.neighbours(item);
  useEffect(() => {
    if (board && !reduced) {
      tilt.set(withSequence(withSpring(-2, springs.press), withSpring(2, springs.press), withSpring(0, springs.press)));
    }
  }, [board, reduced, tilt]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateX: dx.get() }, { translateY: dy.get() }, { rotate: `${String(tilt.get())}deg` }],
  }));
  const pan = usePanGesture({
    runOnJS: true,
    minDistance: 5,
    maxPointers: 1,
    activateAfterLongPress: board && Platform.OS !== 'web' ? 200 : 0,
    onActivate: () => {
      order.pick(item.id);
    },
    onUpdate: (event) => {
      dx.set(event.translationX);
      dy.set(event.translationY);
      order.hover(item, event);
    },
    onDeactivate: (event) => {
      dx.set(withSpring(0, springs.snappy));
      dy.set(withSpring(0, springs.snappy));
      order.drop(item, event, event.canceled);
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <Pressable
        ref={(view) => {
          if (view === null) return;
          const registry = order.elementsRef.current;
          registry.set(view, item.id);
          return () => {
            registry.delete(view);
          };
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: active }}
        accessibilityActions={[
          ...(up === undefined ? [] : [{ name: 'up', label: m.menu.moveUp }]),
          ...(down === undefined ? [] : [{ name: 'down', label: m.menu.moveDown }]),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'up') up?.();
          if (event.nativeEvent.actionName === 'down') down?.();
        }}
        onPress={() => {
          if (onSelect === undefined) order.setPicked(item.id);
          else onSelect();
          haptics.selection();
        }}
        style={[
          board ? {} : { flex: 1, minWidth: 0 },
          { borderRadius: 16, zIndex: active ? 1 : 0 },
          active || target
            ? { outlineWidth: target ? 4 : 2, outlineStyle: target ? 'dashed' : 'solid', outlineColor: colors.primary }
            : null,
        ]}
      >
        <Animated.View pointerEvents="none" aria-hidden style={style}>
          {children}
        </Animated.View>
      </Pressable>
    </GestureDetector>
  );
}

export function OrderList<T extends Item>({
  items,
  move,
  leading,
}: {
  readonly items: readonly T[];
  readonly move: Move;
  readonly leading?: (item: T) => ReactNode;
}): ReactNode {
  const order = useReorder(items, move);
  const { colors } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {items.map((item) => (
        <Animated.View
          key={item.id}
          layout={listItem.layout}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            padding: 6,
            borderRadius: 18,
            backgroundColor: colors.surface,
            zIndex: item.id === order.selected?.id ? 1 : 0,
          }}
        >
          <DragItem order={order} item={item}>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                minHeight: 48,
                gap: 8,
                paddingHorizontal: 6,
                backgroundColor: colors.surface,
                borderRadius: 16,
              }}
            >
              <Glyph name="sort" size={20} color={colors.text2} />
              {leading?.(item)}
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {item.name === '' ? '—' : item.name}
              </Text>
            </View>
          </DragItem>
          <MoveButtons order={order} item={item} />
        </Animated.View>
      ))}
    </View>
  );
}
