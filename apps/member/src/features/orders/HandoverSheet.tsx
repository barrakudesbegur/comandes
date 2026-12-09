import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type LineId, type OrderId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { TAP_TO_PAY_NAME } from '@/features/selling';
import { usePop } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { AgeSign, Banner, Button, Glyph, PaymentPill, Sheet, stateProps, Text, toast, type GlyphName } from '@/ui';

import type { Acted } from './acting.ts';
import { useOrder, useRoster, useViewer } from './hooks.ts';
import {
  clockTime,
  defaultPick,
  destinationOf,
  handoverPlan,
  isLeft,
  lineTitle,
  lineProgress,
  linesICarry,
  linesLeft,
  otherCarriers,
  type LineProgress,
  type IdCheckOutcome,
  type OrderLine,
  type RefundRouteTotal,
} from './model.ts';
import { failIdCheck, handOver } from './mutations.ts';
import { lineTag, LineRow, OrderNumber, TickBox, type LineRowProps } from './parts.tsx';
import { s } from './strings.ts';

/**
 * The handover (screens.md › Handover; MemberDeliver › the sheet, MemberOrders › «Lliurar»), whole or in parts
 * (ADR 0010): the member ticks what they're handing over, starting with what's ready; what's already handed over shows
 * as such, and what's left stays for later. When what's ticked holds alcohol it shows «Demana el DNI»; «No ha passat el
 * DNI» removes those alcohol lines (no PIN needed) and says how the money goes back, then what's left to hand over.
 * «Lliurat» hands the ticked lines over; with money still owed, «Lliurar i cobrar» hands them over first, then opens
 * the charge sheet, so a payment never hands over anything the member isn't carrying.
 */
export interface HandoverSheetProps {
  readonly orderId: OrderId;
  readonly open: boolean;
  readonly onClose: () => void;
  /** «Cobrar»: the parent opens the charge sheet for it. */
  readonly onCharge: (order: Order) => void;
  /**
   * Who does it, on a shared device: the member picked at the tap that opened this (useWithActor), kept with the
   * change. Left out, nobody is named (a personal device).
   */
  readonly actor?: Acted;
}

/** «Vi blanc», «2 Estrelles»: how the banners name a line. */
function lineText(line: OrderLine): string {
  return lineTitle(line);
}

/** «Pagada amb Tap to Pay a l’iPhone · 7,50 €», from the latest payment. */
function paidInfo(order: Order): string {
  const latest = order.payments.filter((payment) => payment.status === 'succeeded').at(-1);
  if (order.money.balanceCents > 0 || latest === undefined) return s.handover.chargeOnHandover;
  return s.handover.paidInfo(s.paidWith(TAP_TO_PAY_NAME)[latest.method], order.money.paidCents);
}

function refundCopy(route: RefundRouteTotal, ownBox: boolean): { title: string; detail: string; glyph: GlyphName } {
  switch (route.route) {
    case 'cashBox':
      return {
        title: s.handover.refundCash(route.amountCents, ownBox),
        detail: s.handover.refundCashDetail,
        glyph: 'cash',
      };
    case 'stripe':
    case 'paycomet':
    case 'redsys':
      return { title: s.handover.refundCard(route.amountCents), detail: s.handover.refundCardDetail, glyph: 'undo' };
    case 'externalTerminal':
      return {
        title: s.handover.refundTerminal(route.amountCents),
        detail: s.handover.refundTerminalDetail,
        glyph: 'terminal',
      };
  }
}

/** What «No ha passat el DNI» did: how the money goes back, and what's left to hand over. */
function IdCheckResult({
  outcome,
  ownBox,
  left,
}: {
  readonly outcome: IdCheckOutcome;
  readonly ownBox: boolean;
  readonly left: readonly OrderLine[];
}): ReactNode {
  const { colors } = useTheme();
  const rest = left.length === 0 ? s.handover.restNone : s.handover.rest(left.map(lineText));
  if (outcome.refundCents === 0) {
    const notPaid = !outcome.wasPaid;
    return (
      <View
        accessibilityLiveRegion="polite"
        style={{
          gap: 4,
          borderRadius: 22,
          paddingVertical: 14,
          paddingHorizontal: 16,
          backgroundColor: notPaid ? colors.warnBg : colors.surface2,
        }}
      >
        {notPaid ? (
          <>
            <Text variant="h" size={19} color={colors.warnText}>
              {s.handover.notPaid}
            </Text>
            <Text variant="body" size={14} color={colors.warnText}>
              {s.handover.notPaidDetail(outcome.balanceAfterCents)}
            </Text>
          </>
        ) : null}
        <Text variant="bodyStrong" size={14} color={notPaid ? colors.warnText : colors.text}>
          {rest}
        </Text>
      </View>
    );
  }
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 10 }}>
      {outcome.refunds.map((route) => {
        const copy = refundCopy(route, ownBox);
        return (
          <View
            key={route.route}
            style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 12,
              borderRadius: 22,
              paddingVertical: 14,
              paddingHorizontal: 16,
              backgroundColor: colors.okBg,
            }}
          >
            <Glyph name={copy.glyph} color={colors.okText} size={30} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="h" size={19} color={colors.okText}>
                {copy.title}
              </Text>
              <Text variant="body" size={14} color={colors.okText}>
                {copy.detail}
              </Text>
            </View>
          </View>
        );
      })}
      <Text variant="bodyStrong" size={14} style={{ paddingHorizontal: 6 }}>
        {rest}
      </Text>
    </View>
  );
}

export function HandoverSheet({ orderId, open, onClose, onCharge, actor = {} }: HandoverSheetProps): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const viewer = useViewer();
  const who = actor.actingMember ?? viewer.memberId;
  const roster = useRoster();
  const { order } = useOrder(orderId);
  const deliver = useOptimisticMutation(handOver);
  const fail = useOptimisticMutation(failIdCheck);
  const [failed, setFailed] = useState<IdCheckOutcome | undefined>();
  // What the member ticked; until they touch it, what they carry, or else what's ready and nobody carries (ADR 0012).
  // It follows the order live while untouched.
  const [ticked, setTicked] = useState<ReadonlySet<LineId> | undefined>();

  if (order === undefined) return null;
  const left = linesLeft(order);
  const startPick = defaultPick(order, who);
  const picked = (ticked === undefined ? startPick : [...ticked]).filter((id) => left.some((line) => line.id === id));
  const plan = handoverPlan(order, picked);
  const owes = order.money.balanceCents > 0;
  const where = s.where(destinationOf(order));
  const carried = linesICarry(order, who);
  const others = otherCarriers(order, who);
  const takenBy = others[0] === undefined ? undefined : roster.name(others[0]);
  const subtitle =
    carried.length > 0
      ? carried.length < left.length
        ? s.handover.yoursPart
        : s.handover.yours
      : takenBy === undefined
        ? t.orders.status[order.status === 'ready' && order.taken !== undefined ? 'taken' : order.status]
        : s.handover.takenBy(takenBy);
  const rest = left.filter((line) => !picked.includes(line.id));

  const toggle = (lineId: LineId): void => {
    haptics.selection();
    const next = new Set(picked);
    if (next.has(lineId)) next.delete(lineId);
    else next.add(lineId);
    setTicked(next);
  };

  const finish = (then?: () => void): void => {
    const lineIds = plan.partial ? picked : undefined;
    deliver.mutate({ eventId, orderId: order.id, lineIds, memberId: who, ...actor });
    haptics.success();
    const message =
      left.length === 0
        ? s.handover.doneNothingLeft(order.number)
        : plan.partial
          ? s.handover.donePart(order.number)
          : failed === undefined
            ? s.handover.done(order.number)
            : s.handover.doneWithoutAlcohol(order.number);
    toast.show({ message });
    if (then === undefined) onClose();
    else then();
  };

  const failId = (): void => {
    const outcome = plan.idCheck;
    if (outcome === undefined || who === undefined) return;
    haptics.warning();
    setFailed(outcome);
    fail.mutate({
      eventId,
      orderId: order.id,
      version: order.version,
      memberId: who,
      ...actor,
      lineIds: outcome.lineIds,
    });
  };

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <OrderNumber number={order.number} size={52} minWidth={0} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="lead" size={18} numberOfLines={2}>
          {where}
        </Text>
        <Text variant="sub">{subtitle}</Text>
      </View>
    </View>
  );

  const main =
    left.length === 0 ? (
      <Button
        label={s.handover.nothingLeft}
        variant="ok"
        size="lg"
        haptic={false}
        onPress={() => {
          onClose();
        }}
        style={{ width: '100%' }}
      />
    ) : !plan.canHandOver ? (
      <Button label={s.handover.pickNothing} variant="ok" size="lg" disabled style={{ width: '100%' }} />
    ) : owes ? (
      <Button
        label={s.handover.deliverAndCharge(order.money.balanceCents)}
        variant="primary"
        size="lg"
        haptic={false}
        onPress={() => {
          finish(() => {
            onCharge(order);
          });
        }}
        style={{ width: '100%' }}
      />
    ) : (
      <Button
        label={plan.partial ? s.handover.deliverSome(picked.length) : s.handover.delivered}
        variant="ok"
        size="lg"
        haptic={false}
        onPress={() => {
          finish();
        }}
        style={{ width: '100%' }}
      />
    );

  return (
    <Sheet open={open} onClose={onClose} header={header} accessibilityLabel={s.handover.title(order.number)}>
      {plan.askId && failed === undefined ? (
        <Banner
          tone="info"
          announce
          icon={<AgeSign size={34} tilt="none" />}
          title={s.handover.askId}
          detail={s.handover.askIdDetail(plan.alcohol.map(lineText))}
        />
      ) : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} size="md" />
        <Text variant="body" size={14} tone="secondary">
          {paidInfo(order)}
        </Text>
      </View>
      <View style={{ gap: 2, paddingHorizontal: 4 }}>
        <Text variant="h" accessibilityRole="header">
          {s.handover.pickTitle}
        </Text>
        <Text variant="sub">{s.handover.pickHint}</Text>
      </View>
      <View
        style={{
          borderWidth: 2,
          borderColor: colors.line,
          borderRadius: 22,
          paddingHorizontal: 14,
          paddingVertical: 2,
        }}
      >
        {order.lines.map((line) =>
          isLeft(order, line) ? (
            <PickLine
              key={line.id}
              line={line}
              on={picked.includes(line.id)}
              stage={stageTag(
                lineProgress(order, line),
                line.taken === undefined ? undefined : roster.name(line.taken.memberId),
              )}
              onToggle={() => {
                toggle(line.id);
              }}
            />
          ) : (
            <LineRow
              key={line.id}
              line={line}
              showAlcohol={false}
              tag={
                lineTag(line) ?? {
                  label:
                    line.handedOver === undefined
                      ? s.handover.already
                      : `${s.handover.already} · ${clockTime(line.handedOver.at)}`,
                  tone: 'ok',
                }
              }
            />
          ),
        )}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 10,
            paddingBottom: 8,
          }}
        >
          <Text variant="lead">{failed === undefined ? s.handover.total : s.handover.totalWithoutAlcohol}</Text>
          <Text variant="amount" size={26}>
            {formatEur(order.money.dueCents)}
          </Text>
        </View>
      </View>
      {failed === undefined ? null : <IdCheckResult outcome={failed} ownBox={!viewer.shared} left={left} />}
      {left.length > 0 && picked.length === 0 && startPick.length === 0 ? (
        <Text variant="sub" style={{ paddingHorizontal: 6 }}>
          {s.handover.notReady}
        </Text>
      ) : null}
      {plan.partial && rest.length > 0 ? (
        <Text variant="sub" style={{ paddingHorizontal: 6 }} accessibilityLiveRegion="polite">
          {s.handover.restLater(rest.map(lineText))}
        </Text>
      ) : null}
      {main}
      {plan.canHandOver && owes ? (
        <Text variant="sub" align="center">
          {s.handover.chargeAndDeliver}
        </Text>
      ) : null}
      {plan.askId && failed === undefined && plan.idCheck !== undefined ? (
        <Button
          label={s.handover.failedId}
          variant="danger"
          haptic={false}
          onPress={failId}
          style={{ width: '100%' }}
        />
      ) : null}
    </Sheet>
  );
}

/** Where a line still to hand over is: «En preparació», «Llest», «De camí · Pau» (ADR 0012). */
function stageTag(stage: LineProgress, carrier: string | undefined): NonNullable<LineRowProps['tag']> {
  switch (stage) {
    case 'taken':
      return {
        label: carrier === undefined ? s.detail.lineProgress.taken : s.handover.lineTakenBy(carrier),
        tone: 'warn',
      };
    case 'ready':
      return { label: s.handover.ready, tone: 'ok' };
    case 'preparing':
      return { label: s.handover.preparing, tone: 'neutral' };
    case 'handedOver':
      return { label: s.handover.already, tone: 'ok' };
  }
}

/** A line still to hand over, to tick: what it is, whether it's ready, and the tick popping as it's picked. */
function PickLine({
  line,
  on,
  stage,
  onToggle,
}: {
  readonly line: OrderLine;
  readonly on: boolean;
  readonly stage: NonNullable<LineRowProps['tag']>;
  readonly onToggle: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const [pops, setPops] = useState(0);
  const pop = usePop(pops, 0.18);
  return (
    <Pressable
      accessibilityRole="checkbox"
      {...stateProps('checkbox', { checked: on })}
      accessibilityLabel={s.handover.pickAria(lineText(line), on)}
      onPress={() => {
        setPops((count) => count + 1);
        onToggle();
      }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 56,
        borderRadius: 14,
        backgroundColor: pressed ? colors.surface2 : 'transparent',
      })}
    >
      <Animated.View style={pop}>
        <TickBox on={on} />
      </Animated.View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <LineRow line={line} divider={false} tag={lineTag(line) ?? stage} />
      </View>
    </Pressable>
  );
}
