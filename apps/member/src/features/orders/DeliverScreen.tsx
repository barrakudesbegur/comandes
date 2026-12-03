import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import type { MemberId, OrderId, TableId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { ChargeSheet } from '@/features/selling';
import { arrival, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  EmptyState,
  Glyph,
  PaymentPill,
  Pill,
  Screen,
  SkeletonCard,
  TAB_BAR_CLEARANCE,
  Text,
  toast,
} from '@/ui';

import { HandoverSheet } from './HandoverSheet.tsx';
import { useAssignments, useNow, useOpenOrders, useRoster, useViewer } from './hooks.ts';
import {
  deliveryBoard,
  destinationOf,
  lineSummary,
  linesToBring,
  minutesSince,
  onlyPartReady,
  readySince,
  type Group,
} from './model.ts';
import { handOver, takeOrders } from './mutations.ts';
import { OrderNumber, SectionTitle, Thumbs, TickBox } from './parts.tsx';
import { venueMapQuery, type VenueMap } from './queries.ts';
import { s } from './strings.ts';
import { VenueMiniMap } from './VenueMiniMap.tsx';

/**
 * Per portar (screens.md › Per portar; design/mockups/MemberDeliver): ready deliveries grouped by table, my assigned
 * tables first, then the others, each with what's ready to bring: the whole order, or the part that's ready while the
 * rest is prepared («Una part», ADR 0010). Pick several and «M'ho emporto»: they show as taken for everyone, live.
 * The ones I carry come first, each with its table marked on the map and «Lliurat» or «Cobrar»; alcohol opens the
 * handover with «Demana el DNI». A push about a ready order («La comanda 12 de la taula 🌵 està llesta») opens this screen with it
 * picked.
 */
export function DeliverScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const viewer = useViewer();
  const roster = useRoster();
  const assignments = useAssignments();
  const { orders, loading } = useOpenOrders();
  const venue = useQuery(venueMapQuery(eventId)).data;
  const params = useLocalSearchParams<{ orderId?: string }>();
  const now = useNow();
  const take = useOptimisticMutation(takeOrders);
  const deliver = useOptimisticMutation(handOver);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [pushHandled, setPushHandled] = useState<string | undefined>();
  const [handoverId, setHandoverId] = useState<OrderId | undefined>();
  const [charging, setCharging] = useState<Order | undefined>();

  const board = deliveryBoard(orders, viewer.memberId, assignments);
  const pickable = new Set<string>(
    [...board.mine, ...board.others].flatMap((group) =>
      group.items.filter((order) => order.taken === undefined).map((order) => order.id),
    ),
  );

  // A push tap opens Per portar with its order picked, once.
  const pushed = params.orderId;
  if (pushed !== pushHandled) {
    setPushHandled(pushed);
    if (pushed !== undefined && pickable.has(pushed)) setSelected(new Set([...selected, pushed]));
  }

  const picked = [...selected].filter((id) => pickable.has(id));
  const myLabels = board.myTables
    .map((tableId) => venue?.tables.find((table) => table.id === tableId)?.label)
    .filter((label) => label !== undefined);

  const toggle = (orderId: OrderId): void => {
    const next = new Set(selected);
    if (next.has(orderId)) next.delete(orderId);
    else next.add(orderId);
    setSelected(next);
  };

  const takeSelected = (): void => {
    const ids = [...board.mine, ...board.others]
      .flatMap((group) => group.items)
      .filter((order) => picked.includes(order.id))
      .map((order) => order.id);
    if (ids.length === 0 || viewer.memberId === undefined) return;
    take.mutate({ eventId, orderIds: ids, memberId: viewer.memberId });
    setSelected(new Set());
    toast.show({ message: s.deliver.taken(ids.length) });
  };

  const act = (order: Order): void => {
    const part = onlyPartReady(order);
    // Alcohol asks for ID; a part that still owes is handed over first and charged after, in the sheet.
    if (linesToBring(order).some((line) => line.alcohol) || (part && order.money.balanceCents > 0)) {
      setHandoverId(order.id);
      return;
    }
    if (order.money.balanceCents > 0) {
      // The whole order: the payment that settles it hands it over (domain › handsOverOnPayment).
      setCharging(order);
      return;
    }
    // What's ready is what they carry: the whole order, or its ready part.
    deliver.mutate({ eventId, orderId: order.id, memberId: viewer.memberId });
    haptics.success();
    toast.show({ message: part ? s.handover.donePart(order.number) : s.handover.done(order.number) });
  };

  const nothing = board.carrying.length === 0 && board.mine.length === 0 && board.others.length === 0;
  const hasTables = board.myTables.length > 0;

  const overlay =
    picked.length === 0 ? null : (
      <Animated.View
        entering={listItem.entering}
        exiting={listItem.exiting}
        style={{ position: 'absolute', left: 16, right: 16, bottom: TAB_BAR_CLEARANCE - 4 }}
      >
        <Button
          label={s.deliver.take(picked.length)}
          accessibilityLabel={s.deliver.takeLabel(picked.length)}
          variant="primary"
          size="lg"
          icon="take"
          onPress={takeSelected}
        />
      </Animated.View>
    );

  return (
    <Screen
      title={t.titles.perPortar}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      overlay={overlay}
      contentStyle={picked.length === 0 ? undefined : { paddingBottom: TAB_BAR_CLEARANCE + 100 }}
    >
      {loading && orders.length === 0 ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : nothing ? (
        <EmptyState
          title={s.deliver.nothing}
          detail={s.deliver.nothingDetail}
          stickers={['product-cervesa', 'product-vi-blanc', 'product-aigua']}
        />
      ) : (
        <LayoutAnimationConfig skipEntering>
          <View style={{ gap: 10 }}>
            {board.carrying.length === 0 ? null : (
              <Animated.View layout={listItem.layout} style={{ gap: 10 }}>
                <SectionTitle
                  title={s.deliver.carrying}
                  detail={s.deliver.carryingDetail}
                  count={board.carrying.length}
                />
                {board.carrying.map((order) => (
                  <CarriedCard
                    key={order.id}
                    order={order}
                    venue={venue}
                    onOpen={() => {
                      setHandoverId(order.id);
                    }}
                    onAct={() => {
                      act(order);
                    }}
                  />
                ))}
              </Animated.View>
            )}
            {hasTables ? (
              <>
                <SectionTitle title={s.deliver.myTables} detail={s.deliver.myTablesDetail(myLabels)} />
                {board.mine.length === 0 ? <EmptyLine text={s.deliver.myTablesEmpty} /> : null}
                <Groups groups={board.mine} selected={picked} onToggle={toggle} now={now} roster={roster.name} />
              </>
            ) : null}
            <SectionTitle
              title={hasTables ? s.deliver.others : s.deliver.all}
              detail={hasTables ? s.deliver.othersDetail : s.deliver.allDetail}
            />
            {board.others.length === 0 ? <EmptyLine text={s.deliver.othersEmpty} /> : null}
            <Groups groups={board.others} selected={picked} onToggle={toggle} now={now} roster={roster.name} />
          </View>
        </LayoutAnimationConfig>
      )}

      {handoverId === undefined ? null : (
        <HandoverSheet
          key={handoverId}
          orderId={handoverId}
          open
          onClose={() => {
            setHandoverId(undefined);
          }}
          onCharge={(order) => {
            setHandoverId(undefined);
            setTimeout(() => {
              setCharging(order);
            }, 260);
          }}
        />
      )}
      {charging === undefined ? null : (
        <ChargeSheet
          open
          order={charging}
          title={`${s.detail.charge} ${s.theOrder(charging.number)}`}
          onClose={() => {
            setCharging(undefined);
          }}
          onCharged={(result) => {
            if (result.settled) toast.show({ message: s.handover.charged(charging.number) });
          }}
        />
      )}
    </Screen>
  );
}

function EmptyLine({ text }: { readonly text: string }): ReactNode {
  return (
    <Text variant="body" tone="secondary" style={{ paddingHorizontal: 4, paddingVertical: 6 }}>
      {text}
    </Text>
  );
}

function Groups({
  groups,
  selected,
  onToggle,
  now,
  roster,
}: {
  readonly groups: readonly Group<Order>[];
  readonly selected: readonly string[];
  readonly onToggle: (orderId: OrderId) => void;
  readonly now: number;
  readonly roster: (memberId: MemberId) => string | undefined;
}): ReactNode {
  return groups.map((group) => (
    <Animated.View key={group.key} layout={listItem.layout} style={{ gap: 10 }}>
      <Text variant="bodyStrong" size={14} tone="secondary" style={{ paddingHorizontal: 4, paddingTop: 2 }}>
        {s.where(group.destination)}
      </Text>
      {group.items.map((order) =>
        order.taken === undefined ? (
          <PickRow
            key={order.id}
            order={order}
            selected={selected.includes(order.id)}
            now={now}
            onToggle={() => {
              onToggle(order.id);
            }}
          />
        ) : (
          <TakenRow key={order.id} order={order} now={now} takenBy={roster(order.taken.memberId) ?? '…'} />
        ),
      )}
    </Animated.View>
  ));
}

function ago(order: Order, now: number): string {
  const minutes = minutesSince(readySince(order), now);
  return minutes === 0 ? s.deliver.readyNow : s.deliver.readyAgo(minutes);
}

/** A ready delivery to pick (`isPick`): the tick box, its number, where, how long ago, what and paid or not. */
function PickRow({
  order,
  selected,
  now,
  onToggle,
}: {
  readonly order: Order;
  readonly selected: boolean;
  readonly now: number;
  readonly onToggle: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const where = s.where(destinationOf(order));
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      <Card
        onPress={onToggle}
        selected={selected}
        accessibilityLabel={s.deliver.select(order.number, where)}
        style={{
          flexDirection: 'row',
          alignItems: 'flex-start',
          gap: 10,
          paddingVertical: 12,
          paddingHorizontal: 14,
          ...(selected ? { backgroundColor: colors.primarySoft } : {}),
        }}
      >
        <TickBox on={selected} />
        <OrderNumber number={order.number} size={40} minWidth={48} />
        <OrderBody order={order} where={where} ago={ago(order, now)} />
      </Card>
    </Animated.View>
  );
}

function OrderBody({
  order,
  where,
  ago: readyAgo,
  taken,
}: {
  readonly order: Order;
  readonly where: string;
  readonly ago: string;
  readonly taken?: string;
}): ReactNode {
  const lines = linesToBring(order);
  const part = onlyPartReady(order);
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <Text variant="bodyStrong" size={16} numberOfLines={1} style={{ flexShrink: 1 }}>
          {where}
        </Text>
        <Text variant="label">{readyAgo}</Text>
      </View>
      <Text variant="sub" size={14}>
        {lineSummary(order, lines)}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2 }}>
        <Thumbs lines={lines} />
        {part ? <Pill label={s.deliver.part} accessibilityLabel={s.deliver.partDetail} tone="info" /> : null}
        {taken === undefined ? (
          <>
            <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
            {lines.some((line) => line.alcohol) ? (
              <Pill label={t.orders.alcohol} accessibilityLabel={t.orders.alcoholA11y} tone="info" />
            ) : null}
          </>
        ) : (
          <Pill label={taken} tone="surface" />
        )}
      </View>
    </View>
  );
}

/** Somebody else took it (`.pa-other`): dashed, greyed, «La porta Pau». */
function TakenRow({ order, now, takenBy }: { readonly order: Order; readonly now: number; readonly takenBy: string }) {
  const { colors } = useTheme();
  return (
    <Animated.View
      entering={listItem.entering}
      exiting={listItem.exiting}
      layout={listItem.layout}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 10,
        padding: 12,
        borderRadius: 26,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.line,
        backgroundColor: colors.catOff,
      }}
    >
      <View style={{ width: 28 }} />
      <OrderNumber number={order.number} size={40} minWidth={48} />
      <OrderBody
        order={order}
        where={s.where(destinationOf(order))}
        ago={ago(order, now)}
        taken={s.deliver.takenBy(takenBy)}
      />
    </Animated.View>
  );
}

function areaOf(venue: VenueMap | undefined, tableId: TableId): string | undefined {
  const table = venue?.tables.find((candidate) => candidate.id === tableId);
  return venue?.areas.find((area) => area.id === table?.areaId)?.label;
}

/** One I'm carrying («Les que portes»): what, where on the map, and «Lliurat» or «Cobrar». */
function CarriedCard({
  order,
  venue,
  onOpen,
  onAct,
}: {
  readonly order: Order;
  readonly venue: VenueMap | undefined;
  readonly onOpen: () => void;
  readonly onAct: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const destination = destinationOf(order);
  const area = destination.kind === 'table' ? areaOf(venue, destination.tableId) : undefined;
  const where = `${s.where(destination)}${area === undefined ? '' : ` · ${area}`}`;
  const lines = linesToBring(order);
  const part = onlyPartReady(order);
  const alcohol = lines.some((line) => line.alcohol);
  const owes = order.money.balanceCents > 0;
  const label =
    lines.length === 0 ? s.deliver.done : owes ? s.deliver.charge(order.money.balanceCents) : s.deliver.delivered;
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      <Card style={{ padding: 12, paddingBottom: 14, gap: 12 }}>
        <Card
          variant="flat"
          onPress={onOpen}
          accessibilityLabel={s.deliver.openCarried(order.number, where)}
          style={{
            flexDirection: 'row',
            alignItems: 'flex-start',
            gap: 12,
            backgroundColor: 'transparent',
            minHeight: 48,
          }}
        >
          <OrderNumber number={order.number} size={44} minWidth={52} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text variant="lead">{where}</Text>
            <Text variant="sub" size={14}>
              {lineSummary(order, lines)}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 2 }}>
              <Thumbs lines={lines} />
              {part ? <Pill label={s.deliver.part} accessibilityLabel={s.deliver.partDetail} tone="info" /> : null}
              <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
              {alcohol ? <Pill label={s.handover.askIdShort} tone="info" /> : null}
            </View>
          </View>
          <View style={{ marginTop: 10 }}>
            <Glyph name="chevronRight" color={colors.text3} size={22} />
          </View>
        </Card>
        {venue !== undefined && destination.kind === 'table' ? (
          <VenueMiniMap
            map={venue}
            tableId={destination.tableId}
            accessibilityLabel={s.deliver.mapLabel(destination.label)}
          />
        ) : destination.kind === 'place' ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              padding: 12,
              borderRadius: 16,
              backgroundColor: colors.surface2,
            }}
          >
            <Glyph name="pin" color={colors.primary} size={22} />
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              {s.deliver.placeLabel(destination.place)}
            </Text>
          </View>
        ) : null}
        <Button
          label={label}
          variant={owes && lines.length > 0 ? 'primary' : 'ok'}
          haptic={owes && lines.length > 0 ? 'selection' : false}
          onPress={onAct}
        />
      </Card>
    </Animated.View>
  );
}
