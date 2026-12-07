import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, type EventId, type StationId } from '@comandes/domain';

import { orderListQuery, type Order } from '@/api';
import { useOrder } from '@/features/orders/hooks';
import { clockTime, lineSummary } from '@/features/orders/model';
import { canRefund } from '@/features/orders/refund';
import { RefundSheet } from '@/features/orders/RefundSheet';
import { listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Button, Divider, EmptyState, PaymentPill, SkeletonCard, Text } from '@/ui';

import type { Actor } from './acting-gate.ts';
import { BarModal } from './BarModal.tsx';
import { tb } from './strings.ts';

/**
 * «Cobrades»: the latest orders this station took money for, counter sales («Venda al moment») included, newest
 * first, each with «Retornar» while some of its money can still go back (orders/RefundSheet.tsx, with a manager's PIN
 * on a shared tablet). Handed-over orders leave the queue and the shelf, so this is where the bar finds them again.
 */
const SHOWN = 60;

export function PaidOrders({
  open,
  onClose,
  eventId,
  stationId,
  onRefund,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly eventId: EventId;
  readonly stationId: StationId;
  readonly onRefund: (order: Order) => void;
}): ReactNode {
  const query = useQuery({ ...orderListQuery(eventId, {}), enabled: open, refetchOnMount: 'always' });
  const orders = (query.data ?? []).filter((order) => tookMoney(order) && atStation(order, stationId)).slice(0, SHOWN);
  return (
    <BarModal open={open} onClose={onClose} title={tb.paid.title} maxWidth={720} height="90%">
      <Text variant="sub">{tb.paid.detail}</Text>
      {query.isPending ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : orders.length === 0 ? (
        <EmptyState title={tb.paid.empty} detail={tb.paid.emptyDetail} />
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 12 }}>
          {orders.map((order, index) => (
            <Animated.View key={order.id} entering={listItem.entering} layout={listItem.layout}>
              {index === 0 ? null : <Divider />}
              <PaidRow order={order} onRefund={onRefund} />
            </Animated.View>
          ))}
        </ScrollView>
      )}
    </BarModal>
  );
}

function PaidRow({ order, onRefund }: { readonly order: Order; readonly onRefund: (order: Order) => void }): ReactNode {
  const { colors } = useTheme();
  const label = order.number === undefined ? tb.paid.spot : tb.paid.number(order.number);
  const paidIn = cents(order.money.paidCents + order.money.refundedCents);
  const summary = lineSummary(order);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <Text variant="h" size={20}>
            {label}
          </Text>
          <Text variant="label">{clockTime(order.placedAt ?? order.createdAt)}</Text>
          <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
        </View>
        {summary === '' ? null : (
          <Text variant="sub" numberOfLines={1}>
            {summary}
          </Text>
        )}
        <Text variant="bodyStrong" size={14}>
          {tb.paid.paid(paidIn)}
          {order.money.refundedCents > 0 ? (
            <Text variant="bodyStrong" size={14} color={colors.badText}>
              {` · ${tb.paid.refunded(order.money.refundedCents)}`}
            </Text>
          ) : null}
        </Text>
      </View>
      {canRefund(order) ? (
        <Button
          label={tb.paid.refund}
          accessibilityLabel={tb.paid.refundAria(label, formatEur(paidIn))}
          icon="undo"
          variant="soft"
          onPress={() => {
            onRefund(order);
          }}
        />
      ) : null}
    </View>
  );
}

/** Some payment went through. */
function tookMoney(order: Order): boolean {
  return order.payments.some((payment) => payment.status === 'succeeded');
}

/** A line of this station's, or only custom amounts (they have no station). */
function atStation(order: Order, stationId: StationId): boolean {
  return (
    order.lines.some((line) => line.kind === 'menuEntry' && line.stationId === stationId) ||
    order.lines.every((line) => line.kind === 'customAmount')
  );
}

/**
 * The refund sheet for an order picked in «Cobrades», following the order live (its detail), so `If-Match` is fresh.
 * `actor` is who tapped «Retornar» on a shared device: the refund keeps their name.
 */
export function RefundFromBar({
  order,
  actor,
  onClose,
}: {
  readonly order: Order;
  readonly actor: Actor;
  readonly onClose: () => void;
}): ReactNode {
  const live = useOrder(order.id).order;
  return <RefundSheet open order={live ?? order} actor={actor} onClose={onClose} />;
}
