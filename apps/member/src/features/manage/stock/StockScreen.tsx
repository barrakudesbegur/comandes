import { useMutationState, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';

import { stockCountAction, type EventId, type EventStatus, type MemberId, type StockItemId } from '@comandes/domain';

import { keys, queryClient, useOptimisticMutation, type StockItem } from '@/api';
import { useMe } from '@/auth/session';
import { withActor } from '@/features/bar/ActingMember';
import { useActingMember } from '@/features/bar/stores';
import { tb } from '@/features/bar/strings';
import { listItem, springs } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useCurrentEvent, useEventEyebrow } from '@/shell/event-context';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  IconButton,
  PressableScale,
  Screen,
  SkeletonCard,
  Sticker,
  Tag,
  Text,
  TextField,
  toast,
} from '@/ui';

import { NotAllowed } from '../components.tsx';
import { menuEntriesQuery, stockItemsQuery } from '../data/queries.ts';
import { guardChange, GuardedSheet, useManagerAccess, useSheetGuard } from '../guard.tsx';
import { m } from '../strings.ts';
import { parseCount, shownCount, stockSticker, stockUses, TapBurst, type PendingTaps, type StockUse } from './model.ts';
import { createStockItem, sendStockAdjust, setStockCount } from './mutations.ts';
import { AddSheet, LinksSheet } from './StockSheets.tsx';

/**
 * «Estoc»: the event's stock items, one card each with its count big, «de 25», where it's sold (Refresc · Nestea,
 * Combinat · Nestea) with «Canviar» to pick that again, − and + to correct it, and the count to type after counting.
 * Members correct counts during service. Setup and changes outside service still need a manager.
 *
 * ± taps show at once and go as one change once they stop for a second (model.ts › TapBurst). A typed count goes
 * against the version the member saw: if a sale got there first, it says so and shows the count as it is now.
 */
export function StockScreen(): ReactNode {
  const { id: eventId, status } = useCurrentEvent();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const acting = useActingMember(access.shared ? eventId : undefined);
  const { me } = useMe();
  const needsName = access.shared && acting === undefined;
  const duringService = status === 'open' && me !== undefined;
  // A shared tablet can still offer setup: each such write asks for a manager's PIN in its sheet.
  const setup = access.allowed || access.shared;
  return (
    <Screen
      title={m.stock.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{
        fallback: access.allowed
          ? { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title }
          : { href: { pathname: '/[eventId]/bar', params: { eventId } }, label: tb.title },
      }}
    >
      {needsName && duringService ? (
        <Button
          label={tb.picker.ask}
          variant="primary"
          onPress={() => {
            withActor(eventId, true, () => {
              // The picker updates useActingMember, which shows the counts.
            });
          }}
        />
      ) : access.allowed || duringService ? (
        <Stock
          key={JSON.stringify([eventId, status, acting?.memberId])}
          eventId={eventId}
          status={status}
          actingMember={acting?.memberId}
          setup={setup}
        />
      ) : (
        <NotAllowed />
      )}
    </Screen>
  );
}

/** The burst of ± taps for this screen; what's left is sent when it closes. */
function useTapBurst(props: StockProps): {
  readonly burst: TapBurst;
  readonly pending: ReadonlyMap<StockItemId, PendingTaps>;
} {
  const [burst] = useState(() => {
    const created: TapBurst = new TapBurst({
      onFlush: (stockItemId, delta) => {
        void sendBurst(props, created, stockItemId, delta);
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

/** A delayed burst belongs to the member who tapped, including after a reconnect. */
async function sendBurst(
  { eventId, status, actingMember }: StockProps,
  burst: TapBurst,
  stockItemId: StockItemId,
  delta: number,
): Promise<void> {
  const item = queryClient
    .getQueryData<StockItem[]>(keys.event.stockItems(eventId))
    ?.find((candidate) => candidate.id === stockItemId);
  const guard =
    item === undefined
      ? null
      : await guardChange({
          title: m.stock.title,
          confirmed: true,
          action: stockCountAction(status, item.remaining),
          eventId,
          targetId: stockItemId,
        });
  if (guard === null || item === undefined) {
    burst.dropSending(stockItemId);
    return;
  }
  burst.sent(stockItemId, item.version);
  sendStockAdjust({ eventId, stockItemId, delta, ...guard, ...(actingMember === undefined ? {} : { actingMember }) });
}

/** The id a pending «Afegir» shows its item under: its ± wait for the server's own. */
function localIdOf(variables: unknown): string | undefined {
  if (typeof variables !== 'object' || variables === null || !('input' in variables)) return undefined;
  const { input } = variables;
  if (typeof input !== 'object' || input === null || !('localId' in input)) return undefined;
  return typeof input.localId === 'string' ? input.localId : undefined;
}

interface StockProps {
  readonly eventId: EventId;
  readonly status: EventStatus | undefined;
  readonly actingMember: MemberId | undefined;
  readonly setup: boolean;
}

function Stock(props: StockProps): ReactNode {
  const { eventId, setup } = props;
  const items = useQuery(stockItemsQuery(eventId));
  const menu = useQuery(menuEntriesQuery(eventId));
  const entries = menu.data ?? [];
  // Nothing on the menu yet: there's nothing to count, so «Afegir» sends to the menu first.
  const noMenu = menu.data?.length === 0;
  const uses = stockUses(entries);
  const { burst, pending } = useTapBurst(props);
  const creating = new Set<string | undefined>(
    useMutationState({
      filters: { mutationKey: createStockItem.key, status: 'pending' },
      select: (mutation) => localIdOf(mutation.state.variables),
    }),
  );
  const [adding, setAdding] = useState(false);
  const [counting, setCounting] = useState<StockItem | undefined>(undefined);
  const [linking, setLinking] = useState<StockItemId | undefined>(undefined);
  const list = items.data ?? [];
  const toMenu = (): void => {
    router.push({ pathname: '/[eventId]/manage/menu', params: { eventId } });
  };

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
          title={!setup ? m.stock.nothing : noMenu ? m.stock.noMenu : m.stock.empty}
          detail={!setup ? m.stock.askManager : noMenu ? m.stock.noMenuDetail : m.stock.emptyDetail}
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
                setup={setup}
                item={item}
                count={shownCount(item, pending.get(item.id))}
                uses={uses.get(item.id) ?? []}
                busy={creating.has(item.id)}
                menuReady={menu.data !== undefined}
                onStep={(step) => {
                  tap(item, step);
                }}
                onCount={() => {
                  burst.discard(item.id);
                  setCounting(item);
                }}
                onUses={() => {
                  setLinking(item.id);
                }}
              />
            </Animated.View>
          ))}
        </View>
      )}
      {!setup ? null : noMenu ? (
        <Button label={m.stock.toMenu} icon="menu" variant="primary" onPress={toMenu} />
      ) : (
        <Button
          label={m.stock.add}
          icon="plus"
          variant="primary"
          disabled={menu.data === undefined}
          onPress={() => {
            setAdding(true);
          }}
        />
      )}
      <AddSheet
        eventId={eventId}
        actingMember={props.actingMember}
        open={adding}
        entries={entries}
        items={list}
        onClose={() => {
          setAdding(false);
        }}
      />
      <LinksSheet
        eventId={eventId}
        actingMember={props.actingMember}
        item={list.find((item) => item.id === linking)}
        entries={entries}
        items={list}
        onClose={() => {
          setLinking(undefined);
        }}
      />
      <CountSheet
        {...props}
        item={counting}
        onClose={() => {
          setCounting(undefined);
        }}
      />
    </>
  );
}

function StockCard({
  setup,
  item,
  count,
  uses,
  busy,
  menuReady,
  onStep,
  onCount,
  onUses,
}: {
  readonly setup: boolean;
  readonly item: StockItem;
  readonly count: number | undefined;
  readonly uses: readonly StockUse[];
  readonly busy: boolean;
  /** Whether the menu is here: «Canviar» waits for it, since it lists the menu with what the item counts ticked. */
  readonly menuReady: boolean;
  readonly onStep: (step: 1 | -1) => void;
  readonly onCount: () => void;
  /** «Canviar» on where it's sold: the menu picker, with what it counts now ticked. */
  readonly onUses: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const out = count === 0;
  const sticker = stockSticker(item.name, uses);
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
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text variant="sub" numberOfLines={3} style={{ flex: 1, minWidth: 0 }}>
          {uses.length === 0
            ? m.stock.unused
            : `${m.stock.usedBy}: ${uses
                .map((use) => (use.quantity === 1 ? use.label : `${use.label} ${m.stock.perUnit(use.quantity)}`))
                .join(', ')}`}
        </Text>
        {setup ? (
          <Chip
            variant="soft"
            label={uses.length === 0 ? m.stock.pickUses : m.stock.changeUses}
            accessibilityLabel={m.stock.usesAria(item.name)}
            disabled={busy || !menuReady}
            onPress={onUses}
          />
        ) : null}
      </View>
      {count === undefined ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <Text variant="bodyStrong" tone="secondary">
            {m.stock.notCounted}
          </Text>
          {setup ? <Button label={m.stock.countIt} size="sm" variant="soft" disabled={busy} onPress={onCount} /> : null}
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

/** The count after counting: absolute, against the version seen when the sheet opened. */
function CountSheet({
  eventId,
  setup,
  status,
  actingMember,
  item,
  onClose,
}: StockProps & {
  readonly item: StockItem | undefined;
  readonly onClose: () => void;
}): ReactNode {
  const { prompt, check } = useSheetGuard(item !== undefined);
  const set = useOptimisticMutation(setStockCount);
  const [text, setText] = useState(item?.remaining === undefined ? '' : String(item.remaining));
  const [openFor, setOpenFor] = useState(item?.id);
  const [shown, setShown] = useState<StockItem | undefined>(item);
  // Reopening the same item starts from its latest count, never from a cancelled edit.
  if (item?.id !== openFor) {
    setOpenFor(item?.id);
    if (item !== undefined) {
      setShown(item);
      setText(item.remaining === undefined ? '' : String(item.remaining));
    }
  }
  const current = item ?? shown;
  if (current === undefined) return null;
  const value = parseCount(text);
  const error = text.trim() !== '' && value === undefined ? m.stock.countInvalid : undefined;

  const save = async (remaining: number | null): Promise<void> => {
    const guard = await check(
      remaining === null
        ? {
            title: m.stock.stopAsk(current.name),
            message: m.stock.stopDetail,
            confirmLabel: m.stock.stopYes,
            action: 'menu.edit',
            eventId,
            targetId: current.id,
          }
        : {
            title: m.stock.title,
            confirmed: true,
            action: stockCountAction(status, current.remaining),
            eventId,
            targetId: current.id,
          },
    );
    if (guard === null) return;
    set.mutate(
      {
        eventId,
        stockItemId: current.id,
        remaining,
        version: current.version,
        ...guard,
        ...(actingMember === undefined ? {} : { actingMember }),
      },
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
    <GuardedSheet
      prompt={prompt}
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
          {!setup || current.remaining === undefined ? null : (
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
    </GuardedSheet>
  );
}
