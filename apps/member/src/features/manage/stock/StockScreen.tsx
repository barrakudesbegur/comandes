import { useMutationState, useQuery } from '@tanstack/react-query';
import { getRandomBytes } from 'expo-crypto';
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';

import { createIdFactory, MAX_STOCK_ITEM_NAME_LENGTH, type EventId, type StockItemId } from '@comandes/domain';

import { keys, queryClient, useOptimisticMutation, type StockItem } from '@/api';
import { listItem, springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { useTheme } from '@/theme';
import {
  BackChip,
  Button,
  Card,
  EmptyState,
  IconButton,
  PressableScale,
  Screen,
  Sheet,
  SkeletonCard,
  Sticker,
  Tag,
  Text,
  TextField,
  toast,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { menuEntriesQuery, stockItemsQuery } from '../data/queries.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { m } from '../strings.ts';
import { parseCount, shownCount, stockUses, TapBurst, type PendingTaps, type StockUse } from './model.ts';
import { createStockItem, sendStockAdjust, setStockCount } from './mutations.ts';

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/**
 * «Estoc»: the event's stock items, one card each with its count big, «de 25», where it's sold (Refresc · Nestea,
 * Combinat · Nestea), − and + to correct it, and the count to type after counting. Managers only; on a shared
 * tablet behind «Cal un responsable», and each burst of taps asks one PIN.
 *
 * ± taps show at once and go as one change once they stop for a second (model.ts › TapBurst). A typed count goes
 * against the version the member saw: if a sale got there first, it says so and shows the count as it is now.
 */
export function StockScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  return (
    <Screen title={m.stock.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <BackChip
        label={m.hub.title}
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/[eventId]/manage', params: { eventId } });
        }}
      />
      {access.allowed ? <Stock eventId={eventId} /> : <NotAllowed />}
    </Screen>
  );
}

/** The burst of ± taps for this screen; what's left is sent when it closes. */
function useTapBurst(eventId: EventId): {
  readonly burst: TapBurst;
  readonly pending: ReadonlyMap<StockItemId, PendingTaps>;
} {
  const [burst] = useState(() => {
    const created: TapBurst = new TapBurst({
      onFlush: (stockItemId, delta) => {
        void sendBurst(eventId, created, stockItemId, delta);
      },
    });
    return created;
  });
  useEffect(
    () => () => {
      burst.flush();
      burst.dispose();
    },
    [burst],
  );
  const pending = useSyncExternalStore(burst.subscribe, burst.read, burst.read);
  return { burst, pending };
}

/** A burst's PIN (on a shared device), then the change. No PIN: the count goes back. */
async function sendBurst(eventId: EventId, burst: TapBurst, stockItemId: StockItemId, delta: number): Promise<void> {
  const guard = await guardChange({
    title: m.stock.title,
    confirmed: true,
    action: 'menu.edit',
    eventId,
    targetId: stockItemId,
  });
  const item = queryClient
    .getQueryData<StockItem[]>(keys.event.stockItems(eventId))
    ?.find((candidate) => candidate.id === stockItemId);
  if (guard === null || item === undefined) {
    burst.dropSending(stockItemId);
    return;
  }
  burst.sent(stockItemId, item.version);
  sendStockAdjust({ eventId, stockItemId, delta, ...guard });
}

/** The id a pending «Afegir» shows its item under: its ± wait for the server's own. */
function localIdOf(variables: unknown): string | undefined {
  if (typeof variables !== 'object' || variables === null || !('input' in variables)) return undefined;
  const { input } = variables;
  if (typeof input !== 'object' || input === null || !('localId' in input)) return undefined;
  return typeof input.localId === 'string' ? input.localId : undefined;
}

function Stock({ eventId }: { readonly eventId: EventId }): ReactNode {
  const items = useQuery(stockItemsQuery(eventId));
  const entries = useQuery(menuEntriesQuery(eventId)).data ?? [];
  const uses = stockUses(entries);
  const { burst, pending } = useTapBurst(eventId);
  const creating = new Set<string | undefined>(
    useMutationState({
      filters: { mutationKey: createStockItem.key, status: 'pending' },
      select: (mutation) => localIdOf(mutation.state.variables),
    }),
  );
  const [adding, setAdding] = useState(false);
  const [counting, setCounting] = useState<StockItem | undefined>(undefined);
  const list = items.data ?? [];

  const tap = (item: StockItem, step: 1 | -1): void => {
    const shown = shownCount(item, pending.get(item.id));
    if (shown === undefined) return;
    const next = burst.tap(item.id, step, shown);
    if (next === undefined) {
      haptics.warning();
      return;
    }
    if (next === 0) haptics.warning();
    else haptics.selection();
  };

  return (
    <>
      <Text variant="sub" size={14}>
        {m.stock.intro}
      </Text>
      {items.isPending ? (
        <SkeletonCard />
      ) : list.length === 0 ? (
        <EmptyState
          title={m.stock.empty}
          detail={m.stock.emptyDetail}
          stickers={['variant-refresc-nestea', 'product-refresc', 'combination-combinat-gin-tonica']}
        />
      ) : (
        <View style={{ gap: 12 }}>
          {list.map((item) => (
            <Animated.View
              key={item.id}
              entering={listItem.entering}
              exiting={listItem.exiting}
              layout={listItem.layout}
            >
              <StockCard
                item={item}
                count={shownCount(item, pending.get(item.id))}
                uses={uses.get(item.id) ?? []}
                busy={creating.has(item.id)}
                onStep={(step) => {
                  tap(item, step);
                }}
                onCount={() => {
                  burst.discard(item.id);
                  setCounting(item);
                }}
              />
            </Animated.View>
          ))}
        </View>
      )}
      <Button
        label={m.stock.add}
        icon="plus"
        variant="primary"
        onPress={() => {
          setAdding(true);
        }}
      />
      <AddSheet
        eventId={eventId}
        open={adding}
        taken={list.map((item) => item.name)}
        onClose={() => {
          setAdding(false);
        }}
      />
      <CountSheet
        eventId={eventId}
        item={counting}
        onClose={() => {
          setCounting(undefined);
        }}
      />
    </>
  );
}

function StockCard({
  item,
  count,
  uses,
  busy,
  onStep,
  onCount,
}: {
  readonly item: StockItem;
  readonly count: number | undefined;
  readonly uses: readonly StockUse[];
  readonly busy: boolean;
  readonly onStep: (step: 1 | -1) => void;
  readonly onCount: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const out = count === 0;
  const sticker = uses.find((use) => use.illustration !== undefined)?.illustration;
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Sticker source={sticker} size={52} dimmed={out} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Text variant="name" size={19} numberOfLines={1}>
              {item.name}
            </Text>
            {out ? (
              <Animated.View entering={listItem.entering} exiting={listItem.exiting}>
                <Tag label={m.stock.soldOut} off tilt="none" />
              </Animated.View>
            ) : null}
          </View>
          <Text variant="sub" numberOfLines={2}>
            {uses.length === 0
              ? m.stock.unused
              : `${m.stock.usedBy}: ${uses
                  .map((use) => (use.quantity === 1 ? use.label : `${use.label} ${m.stock.perUnit(use.quantity)}`))
                  .join(', ')}`}
          </Text>
        </View>
      </View>
      {count === undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text variant="bodyStrong" tone="secondary">
            {m.stock.notCounted}
          </Text>
          <Button label={m.stock.countIt} size="sm" variant="soft" disabled={busy} onPress={onCount} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <IconButton
            glyph="minus"
            size={56}
            haptic={false}
            disabled={busy}
            accessibilityLabel={m.stock.oneLess(item.name)}
            onPress={() => {
              onStep(-1);
            }}
          />
          <PressableScale
            onPress={onCount}
            disabled={busy}
            haptic="selection"
            accessibilityRole="button"
            accessibilityLabel={m.stock.countAria(item.name, count, item.initial)}
            accessibilityHint={m.stock.setCountAria(item.name)}
            style={{ flex: 1, alignItems: 'center', minHeight: 64, justifyContent: 'center', borderRadius: 20 }}
          >
            <Count value={count} out={out} />
            {item.initial === undefined ? null : (
              <Text variant="sub" color={colors.text2}>
                {m.stock.of(item.initial)}
              </Text>
            )}
          </PressableScale>
          <IconButton
            glyph="plus"
            size={56}
            haptic={false}
            disabled={busy}
            accessibilityLabel={m.stock.oneMore(item.name)}
            onPress={() => {
              onStep(1);
            }}
          />
        </View>
      )}
    </Card>
  );
}

/** The count, big. It springs up or down as it changes (the spring presets follow reduced motion). */
function Count({ value, out }: { readonly value: number; readonly out: boolean }): ReactNode {
  const { colors } = useTheme();
  const scale = useSharedValue(1);
  const lift = useSharedValue(0);
  const previousRef = useRef(value);
  useEffect(() => {
    if (value === previousRef.current) return;
    const up = value > previousRef.current;
    previousRef.current = value;
    scale.set(withSequence(withSpring(1.12, springs.press), withSpring(1, springs.bouncy)));
    lift.set(withSequence(withSpring(up ? -6 : 6, springs.press), withSpring(0, springs.snappy)));
  }, [value, scale, lift]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: lift.get() }, { scale: scale.get() }] }));
  return (
    <Animated.View style={style}>
      <Text
        variant="amount"
        size={44}
        color={out ? colors.text2 : colors.text}
        style={{ fontVariant: ['tabular-nums'], lineHeight: 50 }}
      >
        {String(value)}
      </Text>
    </Animated.View>
  );
}

/** «Afegir»: a name and, if it's counted already, how many there are. */
function AddSheet({
  eventId,
  open,
  taken,
  onClose,
}: {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly taken: readonly string[];
  readonly onClose: () => void;
}): ReactNode {
  const create = useOptimisticMutation(createStockItem);
  const [name, setName] = useState('');
  const [count, setCount] = useState('');
  const [tried, setTried] = useState(false);
  const trimmed = name.trim();
  const clash = taken.some((other) => other.localeCompare(trimmed, 'ca', { sensitivity: 'base' }) === 0);
  const remaining = count.trim() === '' ? undefined : parseCount(count);
  const nameError = trimmed === '' ? m.stock.nameMissing : clash ? m.stock.nameTaken : undefined;
  const countError = count.trim() !== '' && remaining === undefined ? m.stock.countInvalid : undefined;

  const close = (): void => {
    setName('');
    setCount('');
    setTried(false);
    onClose();
  };

  const add = async (): Promise<void> => {
    setTried(true);
    if (nameError !== undefined || countError !== undefined) {
      haptics.warning();
      return;
    }
    const guard = await guardChange({ title: m.stock.addTitle, confirmed: true, action: 'menu.edit', eventId });
    if (guard === null) return;
    create.mutate(
      {
        eventId,
        localId: newId('stockItem'),
        name: trimmed,
        ...(remaining === undefined ? {} : { remaining }),
        ...guard,
      },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: m.stock.added(trimmed) });
        },
      },
    );
    close();
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={m.stock.addTitle}
      footer={
        <Button
          label={m.stock.add}
          variant="primary"
          onPress={() => {
            void add();
          }}
        />
      }
    >
      <TextField
        label={m.stock.name}
        placeholder={m.stock.namePlaceholder}
        value={name}
        onChangeText={setName}
        maxLength={MAX_STOCK_ITEM_NAME_LENGTH}
        autoCapitalize="sentences"
        returnKeyType="next"
        {...(tried && nameError !== undefined ? { error: nameError } : {})}
      />
      <TextField
        label={m.stock.startCount}
        hint={m.stock.startCountHint}
        value={count}
        onChangeText={setCount}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={6}
        returnKeyType="done"
        onSubmitEditing={() => {
          void add();
        }}
        {...(countError === undefined ? {} : { error: countError })}
      />
    </Sheet>
  );
}

/** The count after counting: absolute, against the version seen when the sheet opened. */
function CountSheet({
  eventId,
  item,
  onClose,
}: {
  readonly eventId: EventId;
  readonly item: StockItem | undefined;
  readonly onClose: () => void;
}): ReactNode {
  const set = useOptimisticMutation(setStockCount);
  const [text, setText] = useState('');
  const [shown, setShown] = useState<StockItem | undefined>(item);
  // A new item starts from its count (state adjusted while rendering, as React recommends).
  if (item !== undefined && item.id !== shown?.id) {
    setShown(item);
    setText(item.remaining === undefined ? '' : String(item.remaining));
  }
  const current = item ?? shown;
  if (current === undefined) return null;
  const value = parseCount(text);
  const error = text.trim() !== '' && value === undefined ? m.stock.countInvalid : undefined;

  const save = async (remaining: number | null): Promise<void> => {
    const guard = await guardChange(
      remaining === null
        ? {
            title: m.stock.stopAsk(current.name),
            message: m.stock.stopDetail,
            confirmLabel: m.stock.stopYes,
            action: 'menu.edit',
            eventId,
            targetId: current.id,
          }
        : { title: m.stock.title, confirmed: true, action: 'menu.edit', eventId, targetId: current.id },
    );
    if (guard === null) return;
    set.mutate(
      { eventId, stockItemId: current.id, remaining, version: current.version, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({
            message: remaining === null ? m.stock.stopped(current.name) : m.stock.saved(current.name, remaining),
          });
        },
      },
    );
    onClose();
  };

  return (
    <Sheet
      open={item !== undefined}
      onClose={onClose}
      title={current.name}
      footer={
        <View style={{ gap: 8 }}>
          <Button
            label={m.stock.save}
            variant="primary"
            disabled={value === undefined}
            onPress={() => {
              if (value !== undefined) void save(value);
            }}
          />
          {current.remaining === undefined ? null : (
            <Button
              label={m.stock.stopCounting}
              variant="plain"
              onPress={() => {
                void save(null);
              }}
            />
          )}
        </View>
      }
    >
      <TextField
        label={m.stock.countTitle}
        hint={m.stock.countHint}
        value={text}
        onChangeText={setText}
        keyboardType="number-pad"
        inputMode="numeric"
        maxLength={6}
        autoFocus
        selectTextOnFocus
        returnKeyType="done"
        onSubmitEditing={() => {
          if (value !== undefined) void save(value);
        }}
        {...(error === undefined ? {} : { error })}
      />
    </Sheet>
  );
}
