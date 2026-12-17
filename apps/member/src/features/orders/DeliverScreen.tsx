import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { isOnHold, pickupWaitingSince, type MemberId, type OrderId, type TableId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { useWithActor } from '@/features/bar/ActingMember';
import { ChargeSheet } from '@/features/selling';
import { arrival, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  AgeSign,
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

import type { Acted } from './acting.ts';
import { useBring } from './bring.tsx';
import { goingTo, pushedFirst } from './collect.ts';
import { CollectCard, useHoldActions } from './Collect.tsx';
import { HandoverSheet } from './HandoverSheet.tsx';
import { useAssignments, useNow, useOpenOrders, useRoster, useViewer } from './hooks.ts';
import {
  collectBoard,
  deliveryBoard,
  destinationOf,
  lineSummary,
  linesICarry,
  linesLeft,
  linesNobodyCarries,
  linesToBring,
  linesToGiveOnCollect,
  minutesSince,
  otherCarriers,
  pickupsToBring,
  readySince,
  type Group,
  type OrderLine,
} from './model.ts';
import { handOver, takeOrders } from './mutations.ts';
import { OrderNumber, SectionTitle, Thumbs, TickBox } from './parts.tsx';
import { venueMapQuery, type VenueMap } from './queries.ts';
import { RejectSheet } from './RejectSheet.tsx';
import { s } from './strings.ts';
import { VenueMiniMap } from './VenueMiniMap.tsx';

/**
 * Per portar (screens.md › Per portar; design/mockups/MemberDeliver): ready deliveries grouped by table, my assigned
 * tables first, then the others, each with what's ready to bring: the whole order, or the part that's ready while the
 * rest is prepared («Una part», ADR 0010). Pick several and «M'ho emporto»: they show as taken for everyone, live.
 * The ones I carry come first, each with its table marked on the map and «Lliurat» or «Cobrar»; alcohol opens the
 * handover with «Demana el DNI». Pickups nobody came for in five minutes that say where the customer is have their
 * own group, «Ningú l'ha vinguda a buscar», each with «Portar-la» (ADR 0014). Orders on hold whose customer is on the
 * floor come before them, «Cobrar abans de preparar» (ADR 0018, Collect.tsx): a push about one opens here with it first
 * and ringed. A push about a ready order («La comanda 12 de la taula 🌵 està llesta») opens this screen with it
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
  // Who opened the handover sheet, on a shared device: its change keeps their name.
  const [handoverActor, setHandoverActor] = useState<Acted>({});
  // Each change asks «Qui ets?» first on a shared device with nobody picked (bar/ActingMember.tsx › withActor).
  const asActor = useWithActor();
  const [charging, setCharging] = useState<{ readonly order: Order; readonly actor: Acted } | undefined>();
  // An order on hold paid just now with something ready to give (a bingo card): its handover comes next.
  const [giving, setGiving] = useState<OrderId | undefined>();
  const [rejecting, setRejecting] = useState<{ readonly order: Order; readonly actor: Acted } | undefined>();
  const holding = useHoldActions(eventId, viewer.memberId);

  const board = deliveryBoard(orders, viewer.memberId, assignments);
  // Pickups nobody came for (ADR 0014): `now` ticks every half minute, so they show up without a refresh.
  const waiting = pickupsToBring(orders, now);
  const { bring, picker } = useBring(eventId, viewer.memberId);
  // Orders on hold whose customer is on the floor (ADR 0018): collected before the bar makes them.
  const collect = collectBoard(orders, viewer.memberId, assignments, now);
  const toCollect = pushedFirst([...collect.going, ...collect.waiting, ...collect.taken], params.orderId);
  // What can be taken: orders with ready lines nobody carries (ADR 0012).
  const pickable = new Set<string>(
    [...board.mine, ...board.others].flatMap((group) =>
      group.items.filter((order) => linesNobodyCarries(order).length > 0).map((order) => order.id),
    ),
  );
  const carriersOf = (order: Order): string =>
    otherCarriers(order, viewer.memberId)
      .map((memberId) => roster.name(memberId) ?? '…')
      .join(', ');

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
    asActor(({ actor }) => {
      const ids = [...board.mine, ...board.others]
        .flatMap((group) => group.items)
        .filter((order) => picked.includes(order.id))
        .map((order) => order.id);
      const who = actor.actingMember ?? viewer.memberId;
      if (ids.length === 0 || who === undefined) return;
      take.mutate({ eventId, orderIds: ids, memberId: who, ...actor });
      setSelected(new Set());
      toast.show({ message: s.deliver.taken(ids.length) });
    });
  };

  const act = (order: Order): void => {
    asActor(({ actor }) => {
      handOverMine(order, actor);
    });
  };

  const handOverMine = (order: Order, actor: Acted): void => {
    // What I carry: the whole order, or my part of it (another member may carry the rest, ADR 0012).
    const mine = linesICarry(order, viewer.memberId);
    const part = mine.length < linesLeft(order).length;
    // Alcohol shows the no-under-18 notice; a part that still owes is handed over first and charged after, in the sheet.
    if (mine.some((line) => line.alcohol) || (part && order.money.balanceCents > 0)) {
      setHandoverActor(actor);
      setHandoverId(order.id);
      return;
    }
    if (order.money.balanceCents > 0) {
      // The whole order: the payment that settles it hands it over (domain › handsOverOnPayment).
      setCharging({ order, actor });
      return;
    }
    deliver.mutate({
      eventId,
      orderId: order.id,
      lineIds: part ? mine.map((line) => line.id) : undefined,
      memberId: actor.actingMember ?? viewer.memberId,
      ...actor,
    });
    haptics.success();
    toast.show({ message: part ? s.handover.donePart(order.number) : s.handover.done(order.number) });
  };

  const nothing =
    board.carrying.length === 0 &&
    board.mine.length === 0 &&
    board.others.length === 0 &&
    waiting.length === 0 &&
    toCollect.length === 0;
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
                    lines={linesICarry(order, viewer.memberId)}
                    carriers={carriersOf(order)}
                    venue={venue}
                    onOpen={() => {
                      asActor(({ actor }) => {
                        setHandoverActor(actor);
                        setHandoverId(order.id);
                      });
                    }}
                    onAct={() => {
                      act(order);
                    }}
                  />
                ))}
              </Animated.View>
            )}
            {toCollect.length === 0 ? null : (
              <Animated.View entering={arrival.entering} layout={listItem.layout} style={{ gap: 10 }}>
                <SectionTitle title={s.collect.title} detail={s.collect.detail} count={toCollect.length} />
                {toCollect.map((order) => {
                  const going = goingTo(order, viewer.memberId, now);
                  return (
                    <CollectCard
                      key={order.id}
                      order={order}
                      going={going}
                      goingName={going.kind === 'other' ? roster.name(going.memberId) : undefined}
                      venue={venue}
                      now={now}
                      highlighted={order.id === params.orderId}
                      onOpen={() => {
                        router.push({
                          pathname: '/[eventId]/order/[orderId]',
                          params: { eventId, orderId: order.id },
                        });
                      }}
                      onGo={() => {
                        asActor(({ actor }) => {
                          holding.go(order, actor);
                        });
                      }}
                      onCharge={() => {
                        asActor(({ actor }) => {
                          setCharging({ order, actor });
                        });
                      }}
                      onRelease={() => {
                        asActor(({ actor }) => {
                          holding.letThrough(order, actor);
                        });
                      }}
                      onNotThere={() => {
                        asActor(({ actor }) => {
                          setRejecting({ order, actor });
                        });
                      }}
                    />
                  );
                })}
              </Animated.View>
            )}
            {waiting.length === 0 ? null : (
              <Animated.View entering={arrival.entering} layout={listItem.layout} style={{ gap: 10 }}>
                <SectionTitle title={s.deliver.waiting} detail={s.deliver.waitingDetail} count={waiting.length} />
                {waiting.map((order) => (
                  <WaitingRow
                    key={order.id}
                    order={order}
                    now={now}
                    onBring={() => {
                      asActor(({ actor }) => {
                        bring(order, actor);
                      });
                    }}
                  />
                ))}
              </Animated.View>
            )}
            {hasTables ? (
              <>
                <SectionTitle title={s.deliver.myTables} detail={s.deliver.myTablesDetail(myLabels)} />
                {board.mine.length === 0 ? <EmptyLine text={s.deliver.myTablesEmpty} /> : null}
                <Groups
                  groups={board.mine}
                  selected={picked}
                  onToggle={toggle}
                  now={now}
                  memberId={viewer.memberId}
                  carriersOf={carriersOf}
                />
              </>
            ) : null}
            <SectionTitle
              title={hasTables ? s.deliver.others : s.deliver.all}
              detail={hasTables ? s.deliver.othersDetail : s.deliver.allDetail}
            />
            {board.others.length === 0 ? <EmptyLine text={s.deliver.othersEmpty} /> : null}
            <Groups
              groups={board.others}
              selected={picked}
              onToggle={toggle}
              now={now}
              memberId={viewer.memberId}
              carriersOf={carriersOf}
            />
          </View>
        </LayoutAnimationConfig>
      )}

      {picker}
      {handoverId === undefined ? null : (
        <HandoverSheet
          key={handoverId}
          orderId={handoverId}
          actor={handoverActor}
          open
          onClose={() => {
            setHandoverId(undefined);
          }}
          onCharge={(order) => {
            setHandoverId(undefined);
            setTimeout(() => {
              setCharging({ order, actor: handoverActor });
            }, 260);
          }}
        />
      )}
      {charging === undefined ? null : (
        <ChargeSheet
          open
          order={charging.order}
          {...(charging.actor.actingMember === undefined ? {} : { actingMember: charging.actor.actingMember })}
          title={`${s.detail.charge} ${s.theOrder(charging.order.number)}`}
          onClose={() => {
            setCharging(undefined);
            if (giving === undefined) return;
            // The cards the member brought along: the handover opens with them ticked, once this sheet has gone.
            setGiving(undefined);
            setTimeout(() => {
              setHandoverActor(charging.actor);
              setHandoverId(giving);
            }, 260);
          }}
          onCharged={(result) => {
            if (!result.settled) return;
            const { order } = charging;
            if (!isOnHold(order)) {
              toast.show({ message: s.handover.charged(order.number) });
              return;
            }
            toast.show({ message: s.collect.charged(order.number) });
            if (linesToGiveOnCollect(order).length > 0) setGiving(order.id);
          }}
        />
      )}
      {rejecting === undefined ? null : (
        <RejectSheet
          order={rejecting.order}
          actor={rejecting.actor}
          reason="notThere"
          open
          onClose={() => {
            setRejecting(undefined);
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
  memberId,
  carriersOf,
}: {
  readonly groups: readonly Group<Order>[];
  readonly selected: readonly string[];
  readonly onToggle: (orderId: OrderId) => void;
  readonly now: number;
  readonly memberId: MemberId | undefined;
  readonly carriersOf: (order: Order) => string;
}): ReactNode {
  return groups.map((group) => (
    <Animated.View key={group.key} layout={listItem.layout} style={{ gap: 10 }}>
      <Text variant="bodyStrong" size={14} tone="secondary" style={{ paddingHorizontal: 4, paddingTop: 2 }}>
        {s.where(group.destination)}
      </Text>
      {group.items.map((order) => {
        const free = linesNobodyCarries(order);
        const carriers = carriersOf(order);
        return free.length > 0 ? (
          <PickRow
            key={order.id}
            order={order}
            lines={free}
            carriers={carriers}
            selected={selected.includes(order.id)}
            now={now}
            onToggle={() => {
              onToggle(order.id);
            }}
          />
        ) : (
          <TakenRow
            key={order.id}
            order={order}
            lines={linesToBring(order).filter((line) => line.taken?.memberId !== memberId)}
            now={now}
            takenBy={carriers}
          />
        );
      })}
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
  lines,
  carriers,
  selected,
  now,
  onToggle,
}: {
  readonly order: Order;
  /** The ready lines nobody carries: what taking it takes. */
  readonly lines: readonly OrderLine[];
  /** Who carries the rest of what's ready, if anyone («La porta Pau»). */
  readonly carriers: string;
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
        <OrderBody
          order={order}
          lines={lines}
          where={where}
          ago={ago(order, now)}
          {...(carriers === '' ? {} : { alsoTaken: s.deliver.takenBy(carriers) })}
        />
      </Card>
    </Animated.View>
  );
}

function OrderBody({
  order,
  lines,
  where,
  ago: readyAgo,
  taken,
  alsoTaken,
}: {
  readonly order: Order;
  /** The lines this row is about: what's to take, or what someone else carries. */
  readonly lines: readonly OrderLine[];
  readonly where: string;
  readonly ago: string;
  /** Someone else carries all of it: «La porta Pau». */
  readonly taken?: string;
  /** Someone else carries another part of it. */
  readonly alsoTaken?: string;
}): ReactNode {
  const part = lines.length < linesLeft(order).length;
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
            {lines.some((line) => line.alcohol) ? <AgeSign size={22} /> : null}
            {alsoTaken === undefined ? null : <Pill label={alsoTaken} tone="warn" />}
          </>
        ) : (
          <Pill label={taken} tone="surface" />
        )}
      </View>
    </View>
  );
}

/** A pickup nobody came for (ADR 0014): where the customer is, how long it has waited, and «Portar-la». */
function WaitingRow({
  order,
  now,
  onBring,
}: {
  readonly order: Order;
  readonly now: number;
  readonly onBring: () => void;
}): ReactNode {
  const where = s.where(destinationOf(order));
  const since = pickupWaitingSince(order);
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      <Card style={{ padding: 12, paddingBottom: 14, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <OrderNumber number={order.number} size={44} minWidth={52} />
          <OrderBody
            order={order}
            lines={linesToBring(order)}
            where={where}
            ago={since === undefined ? '' : s.deliver.waitingAgo(minutesSince(since, now))}
          />
        </View>
        <Button
          label={s.bring.action}
          accessibilityLabel={s.bring.aria(order.number, where)}
          variant="primary"
          icon="take"
          haptic={false}
          onPress={onBring}
        />
      </Card>
    </Animated.View>
  );
}

/** Somebody else carries what's ready of it (`.pa-other`): dashed, greyed, «La porta Pau». */
function TakenRow({
  order,
  lines,
  now,
  takenBy,
}: {
  readonly order: Order;
  readonly lines: readonly OrderLine[];
  readonly now: number;
  readonly takenBy: string;
}): ReactNode {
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
        lines={lines}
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

/** One I'm carrying («Les que portes»): what I carry, where on the map, and «Lliurat» or «Cobrar». */
function CarriedCard({
  order,
  lines,
  carriers,
  venue,
  onOpen,
  onAct,
}: {
  readonly order: Order;
  /** What I carry of it. */
  readonly lines: readonly OrderLine[];
  /** Who carries the rest, if anyone. */
  readonly carriers: string;
  readonly venue: VenueMap | undefined;
  readonly onOpen: () => void;
  readonly onAct: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const destination = destinationOf(order);
  const area = destination.kind === 'table' ? areaOf(venue, destination.tableId) : undefined;
  const where = `${s.where(destination)}${area === undefined ? '' : ` · ${area}`}`;
  const part = lines.length < linesLeft(order).length;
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
              {alcohol ? <AgeSign size={22} /> : null}
              {carriers === '' ? null : <Pill label={s.deliver.takenBy(carriers)} tone="warn" />}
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
