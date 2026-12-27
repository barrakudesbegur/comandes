import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  cents,
  formatEur,
  isOnHold,
  refundedLineIds,
  type MemberId,
  type OrderId,
  type StationId,
} from '@comandes/domain';

import { useOptimisticMutation, useUnreadableOrders, type Order } from '@/api';
import { useWithActor } from '@/features/bar/ActingMember';
import { stationsQuery } from '@/features/bar/queries';
import { ChargeSheet, TAP_TO_PAY_NAME } from '@/features/selling';
import { arrival, fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useCurrentEvent, useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Card, PaymentPill, Pill, Screen, SkeletonCard, Text, toast } from '@/ui';

import type { Acted } from './acting.ts';
import { useBring } from './bring.tsx';
import { goingTo } from './collect.ts';
import { HoldBanner, useHoldActions } from './Collect.tsx';
import { EditSheet, type EditKind } from './EditSheet.tsx';
import { nowSentence, orderNow } from './find.ts';
import { useNowNames } from './FoundRow.tsx';
import { HandoverSheet } from './HandoverSheet.tsx';
import { historyLabel } from './history.ts';
import { useNow, useOrder, useRoster, useViewer } from './hooks.ts';
import {
  alcoholLines,
  canBring,
  canChangeHandover,
  canChangeLines,
  canHold,
  clockTime,
  destinationOf,
  linesLeft,
  minutesSince,
  linesToBring,
  lineProgress,
  partlyHandedOver,
  bankReference,
  shownProvider,
  wasPickup,
  type OrderLine,
} from './model.ts';
import { useMoveOrder } from './MoveOrder.tsx';
import { handOver, markTicketReady, undoTicketReady } from './mutations.ts';
import { lineTag, LineRow, OrderNumber, StatusPill, WhereLabel, type LineRowProps } from './parts.tsx';
import { PayingLine } from './PayingLine.tsx';
import { rememberOrder } from './recent.ts';
import { canRefund } from './refund.ts';
import { RefundSheet } from './RefundSheet.tsx';
import { RejectSheet } from './RejectSheet.tsx';
import { s } from './strings.ts';

/**
 * An order's detail (screens.md › Comandes; MemberOrders › DETAIL): its number, status and payment badge, where it
 * goes, «Cobrar» and «Lliurar» (the whole order or the part the member carries, ADR 0010), each station's ticket with
 * «Llest» and «Desfer» (from any device, as at the bar), its lines with their stickers and where each one is, payments
 * and history, and «Treure línia», «Invitar línia», «Rebutjar», «Cancel·lar», and «Retornar» on any order that took
 * money, in any state (refund.ts). An open pickup has «Portar-la» (ADR 0014): brought where the customer said they'd
 * be, or wherever «On és?» says, and any open one «Canviar destí» (MoveOrder.tsx). On hold (ADR 0018), a banner comes
 * first: nobody makes it until it's paid or let through; an unpaid one can be put on hold here. It follows the order live; a closed one stays readable here.
 *
 * On a shared device with nobody picked, it reads as it is; each action first asks «Qui ets?» and then goes on
 * (bar/ActingMember.tsx › withActor).
 *
 * Under its badges, one sentence says where it is now («Llesta a Barra, per recollir · fa 3 min», find.ts), and the
 * history says how long after placing each step came («+6 min»): what a member needs to answer «on és la meva
 * comanda?» (docs/plan-order-finder.md). Opening it puts it first in «Vistes fa poc» on this device.
 */
type SheetKind = 'handover' | 'charge' | 'refund' | 'reject' | EditKind;

export function OrderDetailScreen({ orderId }: { readonly orderId: OrderId }): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const { order, loading } = useOrder(orderId);
  const unreadable = useUnreadableOrders(eventId).find((candidate) => candidate.id === orderId);
  const title = s.orderTitle(order?.number ?? unreadable?.number);
  useEffect(() => {
    rememberOrder(eventId, orderId);
  }, [eventId, orderId]);

  return (
    <Screen
      title={title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/comandes', params: { eventId } }, label: s.detail.back } }}
    >
      {order !== undefined ? (
        <OrderDetail order={order} />
      ) : loading ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (
        <Card padding={18} variant="flat">
          <Text variant="body" tone="secondary">
            {unreadable === undefined ? s.detail.notFound : t.errors.outdated}
          </Text>
        </Card>
      )}
    </Screen>
  );
}

function OrderDetail({ order }: { readonly order: Order }): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const roster = useRoster();
  const viewer = useViewer();
  const act = useWithActor();
  const deliver = useOptimisticMutation(handOver);
  const { bring, picker } = useBring(eventId, viewer.memberId);
  const holding = useHoldActions(eventId, viewer.memberId);
  const { move, sheets: moveSheets } = useMoveOrder(eventId, order, viewer.memberId);
  const [sheet, setSheet] = useState<SheetKind | undefined>();
  // Who opened the sheet, on a shared device: its change keeps their name, even if it's sent later (acting.ts).
  const [sheetActor, setSheetActor] = useState<Acted>({});
  const live = order.status === 'placed' || order.status === 'ready';
  const owes = order.money.balanceCents > 0;
  const left = linesLeft(order);
  const toBring = linesToBring(order);
  // Anything left can be handed over: what's ready, or what the member carries (the sheet picks which).
  const canHandOver = live && left.length > 0;
  const placedAt = clockTime(order.placedAt ?? order.createdAt);
  const placedBy = order.placedBy === undefined ? undefined : roster.name(order.placedBy.memberId);
  const takenBy = order.taken === undefined ? undefined : (roster.name(order.taken.memberId) ?? '…');
  const names = useNowNames(eventId);
  const nowMs = useNow();
  const state = orderNow(order);
  const held = isOnHold(order);
  const going = goingTo(order, viewer.memberId, nowMs);
  const now = nowSentence(state, nowMs, names);
  const close = (): void => {
    setSheet(undefined);
  };
  /** An action's sheet, once who does it is known (on a shared device with nobody picked, after «Qui ets?»). */
  const open = (kind: SheetKind): void => {
    act(({ actor }) => {
      setSheetActor(actor);
      setSheet(kind);
    });
  };

  const lliurar = (actor: Acted): void => {
    if (!canHandOver) return;
    // All of it ready, no ID to ask, nothing to charge: one tap. Anything else picks the lines in the sheet.
    const whole = toBring.length === left.length;
    if (!whole || alcoholLines(order).length > 0 || owes) {
      setSheetActor(actor);
      setSheet('handover');
      return;
    }
    deliver.mutate({ eventId, orderId: order.id, memberId: actor.actingMember ?? viewer.memberId, ...actor });
    haptics.success();
    toast.show({ message: s.handover.done(order.number) });
  };

  const closedNote =
    order.status === 'cancelled'
      ? {
          text:
            order.cancellation?.reason === undefined
              ? s.detail.cancelled
              : s.detail.cancelledReason(order.cancellation.reason),
          background: colors.badBg,
          color: colors.badText,
        }
      : order.status === 'expired'
        ? { text: s.detail.expired, background: colors.surface2, color: colors.text2 }
        : order.status === 'handedOver'
          ? owes
            ? { text: s.detail.closedOwing, background: colors.warnBg, color: colors.warnText }
            : { text: s.detail.closedPaid, background: colors.okBg, color: colors.okText }
          : undefined;

  const paidIn = cents(order.money.paidCents + order.money.refundedCents);
  const refunded = refundedLineIds(order.refunds);

  return (
    <>
      {held ? (
        <HoldBanner
          order={order}
          going={going}
          goingName={going.kind === 'other' ? roster.name(going.memberId) : undefined}
          now={nowMs}
          onGo={() => {
            act(({ actor }) => {
              holding.go(order, actor);
            });
          }}
          onRelease={() => {
            act(({ actor }) => {
              holding.letThrough(order, actor);
            });
          }}
        />
      ) : null}
      <Card padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <OrderNumber number={order.number} size={58} minWidth={64} />
        <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {held ? null : <StatusPill order={order} takenBy={takenBy} size="md" />}
            <PaymentPill
              state={order.paymentState}
              owed={order.money.balanceCents}
              refunded={order.refunded}
              size="md"
            />
          </View>
          <WhereLabel order={order} size={18} />
          {/* It fades in anew when the order moves on (ready, on its way…), not as the minutes tick. On hold, the banner
              above says it. */}
          {held ? null : (
            <Animated.View key={state.kind} entering={fade.entering}>
              <Text variant="bodyStrong" size={16}>
                {now}
              </Text>
            </Animated.View>
          )}
          {wasPickup(order) ? (
            <View style={{ flexDirection: 'row' }}>
              <Pill label={s.bring.wasPickup} tone="pickup" />
            </View>
          ) : null}
          <Text variant="sub">
            {placedBy === undefined ? s.detail.byCustomer(placedAt) : s.detail.byMember(placedBy, placedAt)}
          </Text>
          {order.customerName === undefined ? null : (
            <Text variant="sub">{s.detail.customerName(order.customerName)}</Text>
          )}
        </View>
      </Card>

      {closedNote === undefined ? null : (
        <Animated.View
          entering={fade.entering}
          style={{
            borderRadius: 22,
            paddingVertical: 14,
            paddingHorizontal: 16,
            backgroundColor: closedNote.background,
          }}
        >
          <Text variant="bodyStrong" color={closedNote.color}>
            {closedNote.text}
          </Text>
        </Animated.View>
      )}

      {owes || live ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {owes ? (
              <Button
                label={s.detail.charge}
                variant="primary"
                trailing={
                  <Text variant="amount" size={19} color={colors.onPrimary}>
                    {formatEur(order.money.balanceCents)}
                  </Text>
                }
                accessibilityLabel={s.deliver.charge(order.money.balanceCents)}
                onPress={() => {
                  open('charge');
                }}
                style={{ flex: 1 }}
              />
            ) : null}
            {live ? (
              <Button
                label={s.detail.deliver}
                variant="ok"
                haptic={false}
                disabled={!canHandOver}
                onPress={() => {
                  act(({ actor }) => {
                    lliurar(actor);
                  });
                }}
                style={{ flex: 1 }}
              />
            ) : null}
          </View>
          {/* On hold, the banner says it. */}
          {held || !owes ? null : (
            <View style={{ paddingHorizontal: 6 }}>
              <PayingLine order={order} />
            </View>
          )}
          {live && toBring.length === 0 ? (
            held ? null : (
              <Text variant="sub" style={{ paddingHorizontal: 6 }}>
                {s.detail.notReady}
              </Text>
            )
          ) : partlyHandedOver(order) ? (
            <Text variant="sub" style={{ paddingHorizontal: 6 }}>
              {s.detail.partNote}
            </Text>
          ) : null}
          {canBring(order) && !held ? (
            <Animated.View entering={fade.entering} exiting={fade.exiting} style={{ gap: 6 }}>
              <Button
                label={s.bring.action}
                icon="take"
                variant="soft"
                haptic={false}
                accessibilityLabel={s.bring.aria(order.number, s.where(destinationOf(order)))}
                onPress={() => {
                  act(({ actor }) => {
                    bring(order, actor);
                  });
                }}
              />
              <Text variant="sub" style={{ paddingHorizontal: 6 }}>
                {s.bring.hint}
              </Text>
            </Animated.View>
          ) : null}
          {canHold(order) || canChangeHandover(order) ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {canHold(order) ? (
                <Button
                  label={s.collect.hold}
                  icon="clock"
                  variant="soft"
                  size="sm"
                  haptic={false}
                  onPress={() => {
                    act(({ actor }) => {
                      holding.hold(order, actor);
                    });
                  }}
                />
              ) : null}
              {canChangeHandover(order) ? (
                <Button
                  label={s.move.action}
                  icon="pin"
                  variant="soft"
                  size="sm"
                  onPress={() => {
                    act(({ actor }) => {
                      move(actor);
                    });
                  }}
                />
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}

      {live ? <Tickets order={order} /> : null}

      <View style={{ gap: 8 }}>
        <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
          {s.detail.lines}
        </Text>
        <Card style={{ paddingHorizontal: 16, paddingTop: 2, paddingBottom: 8 }}>
          {order.lines.map((line) => (
            <Animated.View key={line.id} layout={listItem.layout}>
              <LineRow
                line={line}
                tag={
                  lineTag(line) ??
                  (refunded.has(line.id)
                    ? { label: t.orders.payment.refunded, tone: 'bad' as const }
                    : progressTag(order, line, live, roster.name))
                }
                showAlcohol={live && line.handedOver === undefined}
              />
            </Animated.View>
          ))}
          <Total label={s.detail.total} value={formatEur(order.money.dueCents)} size={26} />
          {paidIn > 0 ? <Total label={s.detail.paid} value={formatEur(paidIn)} size={20} /> : null}
          {order.money.refundedCents > 0 ? (
            <Total
              label={s.detail.refunded}
              value={`−${formatEur(order.money.refundedCents)}`}
              size={20}
              color={colors.badText}
            />
          ) : null}
          {owes ? <Total label={s.detail.owed} value={formatEur(order.money.balanceCents)} size={20} /> : null}
        </Card>
        {canChangeLines(order) ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label={s.detail.removeLine}
              onPress={() => {
                open('remove');
              }}
              style={{ flex: 1 }}
            />
            <Button
              label={s.detail.giveAwayLine}
              disabled={order.lines.every((line) => line.removed !== undefined || line.giveAway !== undefined)}
              onPress={() => {
                open('giveAway');
              }}
              style={{ flex: 1 }}
            />
          </View>
        ) : null}
      </View>

      <Payments order={order} />
      {canRefund(order) ? (
        <Button
          label={s.refund.action}
          icon="undo"
          variant="soft"
          accessibilityLabel={s.refund.actionLabel(order.number)}
          onPress={() => {
            open('refund');
          }}
          style={{ width: '100%' }}
        />
      ) : null}
      <History order={order} />

      {live ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Button
            label={s.detail.reject}
            variant="soft"
            onPress={() => {
              open('reject');
            }}
            style={{ flex: 1 }}
          />
          <Button
            label={s.detail.cancel}
            variant="danger"
            onPress={() => {
              open('cancel');
            }}
            style={{ flex: 1 }}
          />
        </View>
      ) : null}

      {sheet === 'handover' ? (
        <HandoverSheet
          orderId={order.id}
          actor={sheetActor}
          open
          onClose={close}
          onCharge={() => {
            setSheet(undefined);
            setTimeout(() => {
              setSheet('charge');
            }, 260);
          }}
        />
      ) : null}
      {picker}
      {moveSheets}
      <ChargeSheet
        open={sheet === 'charge'}
        onClose={close}
        order={order}
        {...(sheetActor.actingMember === undefined ? {} : { actingMember: sheetActor.actingMember })}
      />
      {sheet === 'refund' ? <RefundSheet order={order} actor={sheetActor} open onClose={close} /> : null}
      {sheet === 'reject' ? <RejectSheet order={order} actor={sheetActor} open onClose={close} /> : null}
      {sheet === 'remove' || sheet === 'giveAway' || sheet === 'cancel' ? (
        <EditSheet key={sheet} kind={sheet} order={order} actor={sheetActor} open onClose={close} />
      ) : null}
    </>
  );
}

/** Where a line is, while the order is in parts: «En preparació», «Llest», «De camí · Pau», «Lliurat 21:14». */
function progressTag(
  order: Order,
  line: OrderLine,
  live: boolean,
  nameOf: (memberId: MemberId) => string | undefined,
): LineRowProps['tag'] {
  if (!live || line.removed !== undefined) return undefined;
  const progress = lineProgress(order, line);
  if (progress === 'taken' && line.taken !== undefined) {
    const name = nameOf(line.taken.memberId);
    return { label: name === undefined ? s.detail.lineProgress.taken : s.detail.takenBy(name), tone: 'warn' };
  }
  if (progress === 'handedOver') {
    return {
      label:
        line.handedOver === undefined
          ? s.detail.lineProgress.handedOver
          : s.detail.handedOverAt(clockTime(line.handedOver.at)),
      tone: 'ok',
    };
  }
  if (progress === 'preparing' && isOnHold(order)) return undefined;
  return { label: s.detail.lineProgress[progress], tone: progress === 'ready' ? 'info' : 'neutral' };
}

/**
 * Each station's ticket (screens.md › Comandes): its name, whether it's ready (or how much of it), and «Llest» or
 * «Desfer», from any device: a phone does what the bar's tablet does, and the tablet follows live.
 */
function Tickets({ order }: { readonly order: Order }): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const stations = useQuery(stationsQuery(eventId)).data;
  const ready = useOptimisticMutation(markTicketReady);
  const unready = useOptimisticMutation(undoTicketReady);
  const act = useWithActor();
  if (order.tickets.length === 0) return null;
  const held = isOnHold(order);
  const nameOf = (stationId: StationId): string =>
    stations?.find((station) => station.id === stationId)?.name ?? s.detail.stations;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
        {s.detail.stations}
      </Text>
      <Card style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        {order.tickets.map((ticket, index) => {
          const name = nameOf(ticket.stationId);
          const lines = order.lines.filter((line) => ticket.lineIds.includes(line.id));
          const readyCount = lines.filter((line) => lineProgress(order, line) === 'ready').length;
          const isReady = ticket.status === 'ready';
          const label = isReady
            ? s.detail.ticketReady
            : readyCount > 0
              ? s.detail.ticketPart(readyCount, lines.length)
              : held
                ? s.collect.ticket
                : s.detail.ticketPreparing;
          return (
            <Animated.View
              key={ticket.stationId}
              entering={arrival.entering}
              layout={listItem.layout}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 10,
                borderTopWidth: index === 0 ? 0 : 2,
                borderStyle: 'dashed',
                borderColor: colors.line,
              }}
            >
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <Text variant="bodyStrong" size={16} numberOfLines={1}>
                  {name}
                </Text>
                <Animated.View key={label} entering={fade.entering} style={{ flexDirection: 'row' }}>
                  <Pill label={label} tone={isReady ? 'ok' : readyCount > 0 ? 'info' : held ? 'warn' : 'neutral'} />
                </Animated.View>
              </View>
              {readyCount > 0 ? (
                <Button
                  label={s.detail.undoReady}
                  variant="soft"
                  icon="undo"
                  accessibilityLabel={s.detail.undoReadyAria(name)}
                  onPress={() => {
                    act(({ actor }) => {
                      unready.mutate({
                        eventId,
                        orderId: order.id,
                        stationId: ticket.stationId,
                        version: order.version,
                        lineIds: lines.filter((line) => lineProgress(order, line) === 'ready').map((line) => line.id),
                        ...actor,
                      });
                      toast.show({ message: s.detail.unreadyToast(name) });
                    });
                  }}
                />
              ) : null}
              {/* On hold, nobody makes it until it's paid or let through (the API refuses it too). */}
              {isReady || held ? null : (
                <Button
                  label={s.detail.markReady}
                  variant="ok"
                  icon="check"
                  haptic={false}
                  accessibilityLabel={s.detail.markReadyAria(name)}
                  onPress={() => {
                    act(({ actor }) => {
                      haptics.success();
                      ready.mutate({ eventId, orderId: order.id, stationId: ticket.stationId, ...actor });
                      toast.show({ message: s.detail.readyToast(name) });
                    });
                  }}
                />
              )}
            </Animated.View>
          );
        })}
      </Card>
    </View>
  );
}

function Total({
  label,
  value,
  size,
  color,
}: {
  readonly label: string;
  readonly value: string;
  readonly size: number;
  readonly color?: string;
}): ReactNode {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingTop: 8,
        paddingBottom: 2,
      }}
    >
      <Text variant="bodyStrong" size={16}>
        {label}
      </Text>
      <Text variant="amount" size={size} {...(color === undefined ? {} : { color })}>
        {value}
      </Text>
    </View>
  );
}

/** Who took a payment: the member on the phone or at the terminal; nobody for the customer's own phone. */
function takenByOf(payment: Order['payments'][number]): MemberId | undefined {
  switch (payment.method) {
    case 'customerPhone':
      return undefined;
    case 'tapToPay':
      return payment.takenBy?.memberId;
    case 'externalTerminal':
    case 'cash':
      return payment.takenBy.memberId;
  }
}

function Payments({ order }: { readonly order: Order }): ReactNode {
  const roster = useRoster();
  // The providers set up for the event (the live snapshot's event): Stripe is named only when another is around.
  const eventProviders = useCurrentEvent().detail?.onlinePayments.available;
  const payments = order.payments.filter((payment) => payment.status === 'succeeded' || payment.status === 'pending');
  const rows = [
    ...payments.map((payment) => {
      const who = roster.name(takenByOf(payment));
      const provider = shownProvider(payment, order, eventProviders);
      const reference = bankReference(payment);
      return {
        key: payment.id,
        kind: payment.status === 'pending' ? s.detail.pendingKind : s.detail.paidKind,
        tone: payment.status === 'pending' ? ('warn' as const) : ('ok' as const),
        // «Al mòbil del client 8,00 € · Paycomet · 21:04»: the provider after the amount, as one more detail.
        text: [
          `${s.methods(TAP_TO_PAY_NAME)[payment.method]} ${formatEur(payment.amountCents)}`,
          ...(provider === undefined ? [] : [s.providers[provider]]),
          clockTime(payment.succeededAt ?? payment.createdAt),
          ...(who === undefined ? [] : [who]),
        ].join(' · '),
        // The bank's reference, small, to look the payment up in its panel (the runbook relies on it).
        reference: reference === undefined ? undefined : s.detail.bankRef(reference),
      };
    }),
    ...order.refunds
      .filter((refund) => refund.status !== 'failed')
      .map((refund) => {
        const who = refund.memberId === undefined ? undefined : roster.name(refund.memberId);
        const approver = refund.approverId === undefined ? undefined : roster.name(refund.approverId);
        const pending = refund.status === 'pending';
        return {
          key: refund.id,
          kind: pending ? s.refund.pendingKind : s.detail.refundKind,
          tone: pending ? ('warn' as const) : ('bad' as const),
          text: [
            `${formatEur(refund.amountCents)} ${s.refundVia[refund.route]}`,
            clockTime(refund.succeededAt ?? refund.createdAt),
            ...(who === undefined ? [] : [approver === undefined ? who : `${who} (${s.detail.approvedBy(approver)})`]),
          ].join(' · '),
          reference: undefined,
        };
      }),
  ];
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
        {s.detail.payments}
      </Text>
      <Card style={{ paddingHorizontal: 16, paddingVertical: 4 }}>
        {rows.length === 0 ? (
          <Text variant="body" tone="secondary" style={{ paddingVertical: 12 }}>
            {s.detail.noPayments}
          </Text>
        ) : (
          rows.map((row) => (
            <View key={row.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}>
              <Pill label={row.kind} tone={row.tone} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="body">{row.text}</Text>
                {row.reference === undefined ? null : (
                  // Selectable, to copy it into the panel's search.
                  <Text variant="sub" selectable>
                    {row.reference}
                  </Text>
                )}
              </View>
            </View>
          ))
        )}
      </Card>
    </View>
  );
}

function History({ order }: { readonly order: Order }): ReactNode {
  const { colors } = useTheme();
  const roster = useRoster();
  const entries = order.history ?? [];
  if (entries.length === 0) return null;
  // How long after placing each step came: «+6 min».
  const placedAt = order.placedAt ?? entries[0]?.at;
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
        {s.detail.history}
      </Text>
      <Card padding={16}>
        {entries.map((entry, index) => {
          const last = index === entries.length - 1;
          const label = historyLabel(order, entry);
          const name = entry.memberId === undefined ? undefined : roster.name(entry.memberId);
          const approver = entry.approverId === undefined ? undefined : roster.name(entry.approverId);
          const who =
            name === undefined
              ? entry.type === 'order.placed' && order.channel === 'customer'
                ? s.fromCustomer
                : undefined
              : approver === undefined
                ? name
                : `${name} · ${s.detail.approvedBy(approver)}`;
          return (
            <View key={entry.seq} style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ width: 18, alignItems: 'center' }}>
                <View
                  style={{
                    width: 18,
                    height: 18,
                    borderRadius: 9,
                    backgroundColor: last ? colors.primary : colors.surface,
                    borderWidth: last ? 0 : 3,
                    borderColor: colors.primary,
                    outlineColor: colors.primarySoft,
                    outlineWidth: last ? 4 : 0,
                    outlineStyle: 'solid',
                  }}
                />
                {last ? null : <View style={{ flex: 1, width: 3, borderRadius: 2, backgroundColor: colors.line }} />}
              </View>
              <View
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  justifyContent: 'space-between',
                  gap: 8,
                  paddingBottom: last ? 0 : 16,
                }}
              >
                <Text variant="bodyStrong" style={{ flexShrink: 1 }}>
                  {label}
                  {who === undefined ? null : <Text tone="secondary">{` · ${who}`}</Text>}
                </Text>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text variant="label" size={14}>
                    {clockTime(entry.at)}
                  </Text>
                  {placedAt === undefined || entry.at <= placedAt ? null : (
                    <Text variant="caption" tone="secondary">
                      {s.detail.after(minutesSince(placedAt, Date.parse(entry.at)))}
                    </Text>
                  )}
                </View>
              </View>
            </View>
          );
        })}
      </Card>
    </View>
  );
}
