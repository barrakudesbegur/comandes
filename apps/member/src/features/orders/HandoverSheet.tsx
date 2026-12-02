import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { formatEur, type OrderId } from '@comandes/domain';

import { useOptimisticMutation, type Order } from '@/api';
import { TAP_TO_PAY_NAME } from '@/features/selling';
import { haptics } from '@/platform/haptics';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Banner, Button, Glyph, PaymentPill, Sheet, Text, toast, type GlyphName } from '@/ui';

import { useOrder, useRoster, useViewer } from './hooks.ts';
import {
  activeLines,
  destinationOf,
  handoverPlan,
  lineName,
  type IdCheckOutcome,
  type OrderLine,
  type RefundRouteTotal,
} from './model.ts';
import { failIdCheck, handOver } from './mutations.ts';
import { lineTag, LineRow, OrderNumber } from './parts.tsx';
import { s } from './strings.ts';

/**
 * The handover (screens.md › Handover; MemberDeliver › the sheet, MemberOrders › «Lliurar»). An order with alcohol
 * shows «Demana el DNI». «No ha passat el DNI» removes the alcohol lines (no PIN needed) and says how the money goes
 * back, then what's left to hand over. «Lliurat» hands it over; an unpaid one is charged first («Cobrar»), and the
 * payment that settles a taken delivery hands it over by itself.
 */
export interface HandoverSheetProps {
  readonly orderId: OrderId;
  readonly open: boolean;
  readonly onClose: () => void;
  /** «Cobrar»: the parent opens the charge sheet for it. */
  readonly onCharge: (order: Order) => void;
}

/** «Vi blanc», «2 × Cervesa»: how the DNI banner names a line. */
function lineText(line: OrderLine): string {
  return line.quantity > 1 ? `${String(line.quantity)} × ${lineName(line)}` : lineName(line);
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
  const rest =
    left.length === 0
      ? s.handover.restNone
      : s.handover.rest(left.map((line) => `${String(line.quantity)} × ${lineName(line)}`));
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

export function HandoverSheet({ orderId, open, onClose, onCharge }: HandoverSheetProps): ReactNode {
  const eventId = useEventId();
  const { colors } = useTheme();
  const viewer = useViewer();
  const roster = useRoster();
  const { order } = useOrder(orderId);
  const deliver = useOptimisticMutation(handOver);
  const fail = useOptimisticMutation(failIdCheck);
  const [failed, setFailed] = useState<IdCheckOutcome | undefined>();

  if (order === undefined) return null;
  const plan = handoverPlan(order);
  const left = activeLines(order);
  const owes = order.money.balanceCents > 0;
  const where = s.where(destinationOf(order));
  const mine = order.taken !== undefined && order.taken.memberId === viewer.memberId;
  const takenBy = order.taken === undefined ? undefined : roster.name(order.taken.memberId);
  const subtitle = mine
    ? s.handover.yours
    : takenBy === undefined
      ? t.orders.status[order.status === 'ready' && order.taken !== undefined ? 'taken' : order.status]
      : s.handover.takenBy(takenBy);

  const finish = (): void => {
    deliver.mutate({ eventId, orderId: order.id });
    haptics.success();
    const message =
      left.length === 0
        ? s.handover.doneNothingLeft(order.number)
        : failed === undefined
          ? s.handover.done(order.number)
          : s.handover.doneWithoutAlcohol(order.number);
    toast.show({ message });
    onClose();
  };

  const failId = (): void => {
    const outcome = plan.idCheck;
    if (outcome === undefined || viewer.memberId === undefined) return;
    haptics.warning();
    setFailed(outcome);
    fail.mutate({
      eventId,
      orderId: order.id,
      version: order.version,
      memberId: viewer.memberId,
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

  const main = !plan.canHandOver ? (
    <Button label={s.handover.delivered} variant="ok" size="lg" disabled style={{ width: '100%' }} />
  ) : left.length === 0 ? (
    <Button
      label={s.handover.nothingLeft}
      variant="ok"
      size="lg"
      haptic={false}
      onPress={finish}
      style={{ width: '100%' }}
    />
  ) : owes ? (
    <Button
      label={s.deliver.charge(order.money.balanceCents)}
      variant="primary"
      size="lg"
      onPress={() => {
        onCharge(order);
      }}
      style={{ width: '100%' }}
    />
  ) : (
    <Button
      label={s.handover.delivered}
      variant="ok"
      size="lg"
      haptic={false}
      onPress={finish}
      style={{ width: '100%' }}
    />
  );

  return (
    <Sheet open={open} onClose={onClose} header={header} accessibilityLabel={s.handover.title(order.number)}>
      {plan.askId && failed === undefined ? (
        <Banner
          tone="info"
          loud
          announce
          glyph="idCard"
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
      <View
        style={{
          borderWidth: 2,
          borderColor: colors.line,
          borderRadius: 22,
          paddingHorizontal: 14,
          paddingVertical: 2,
        }}
      >
        {order.lines.map((line) => (
          <LineRow key={line.id} line={line} tag={lineTag(line)} />
        ))}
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
      {!plan.canHandOver ? (
        <Text variant="sub" style={{ paddingHorizontal: 6 }}>
          {s.handover.notReady}
        </Text>
      ) : null}
      {main}
      {plan.canHandOver && owes && left.length > 0 ? (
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
