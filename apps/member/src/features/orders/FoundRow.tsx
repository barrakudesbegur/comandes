import { useQuery } from '@tanstack/react-query';
import { useMemo, type ReactNode } from 'react';
import { View } from 'react-native';

import { formatEur, type EventId, type MemberId, type StationId } from '@comandes/domain';

import { openOrdersQuery, orderListQuery, type Order } from '@/api';
import { mergeOrders } from '@/api/every-order';
import { stationsQuery } from '@/features/bar/queries';
import { fontFamily } from '@/theme';
import { Card, OrderStatusPill, PaymentPill, Text } from '@/ui';

import { matchHints, nowSentence, orderNow, type FoundOrder, type MatchHint, type NowNames } from './find.ts';
import { clockTime, destinationOf, lineSummary } from './model.ts';
import { OrderNumber, WhereLabel } from './parts.tsx';
import { owingOrdersQuery, rosterQuery } from './queries.ts';
import { s } from './strings.ts';

/**
 * What «Cercar», Comandes and a table's sheet share (docs/plan-order-finder.md): every order the device holds, the
 * names a sentence needs, and one order's row.
 */

/** Every order this device holds, newest copy of each, and how the full list is doing. */
export function useHeldOrders(eventId: EventId): {
  readonly orders: readonly Order[];
  /** The full list hasn't come yet: only the open ones (and any cached) are searched so far. */
  readonly loadingAll: boolean;
  readonly failedAll: boolean;
} {
  const open = useQuery(openOrdersQuery(eventId)).data;
  // Only what's cached: the Comandes screen fetches it; here it adds nothing the full list won't.
  const owing = useQuery({ ...owingOrdersQuery(eventId), enabled: false }).data;
  // Caught up each time «Cercar» opens: a few kilobytes once the whole list is here.
  const every = useQuery({ ...orderListQuery(eventId, {}), refetchOnMount: 'always', staleTime: 0 });
  const orders = useMemo(
    () => mergeOrders(open ?? [], [...(owing ?? []), ...(every.data ?? [])]),
    [open, owing, every.data],
  );
  return {
    orders,
    loadingAll: every.data === undefined && every.isFetching,
    failedAll: every.isError,
  };
}

/** Station and member names, for «Es prepara a Barra», «De camí · Pau». */
export function useNowNames(eventId: EventId): NowNames {
  // The queries' own data (`undefined` until it comes), so the names change only when they do.
  const members = useQuery(rosterQuery(eventId)).data;
  const stations = useQuery(stationsQuery(eventId)).data;
  return useMemo(
    () => ({
      station: (stationId: StationId) => stations?.find((station) => station.id === stationId)?.name,
      member: (memberId: MemberId) => members?.find((member) => member.id === memberId)?.shortName,
    }),
    [stations, members],
  );
}

function hintText(hint: MatchHint): string {
  switch (hint.kind) {
    case 'person':
      return s.find.why[hint.person.role](hint.person.name);
    case 'reference':
      return s.find.reference(hint.reference);
    case 'amount':
      return formatEur(hint.cents);
    case 'time': {
      const minute = hint.moment.minute;
      const time = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
      return hint.moment.kind === 'placed' ? s.find.placedAt(time) : s.find.handedOverAt(time);
    }
  }
}

/**
 * One result: the number big, its state and payment, where it goes and the customer's name, the sentence that says
 * where it is now («Llesta a Barra, per recollir · fa 3 min»), what it has, when it was placed, and why it matched
 * when the row doesn't show it («Lliurada per Pau», «Ref. 2412AB…»). A tap opens its detail.
 */
export function FoundRow({
  found,
  nowMs,
  names,
  onOpen,
}: {
  readonly found: FoundOrder;
  readonly nowMs: number;
  readonly names: NowNames;
  readonly onOpen: (order: Order) => void;
}): ReactNode {
  const { order } = found;
  const sentence = nowSentence(orderNow(order), nowMs, names);
  const takenBy = order.taken === undefined ? undefined : (names.member(order.taken.memberId) ?? '…');
  const summary = lineSummary(order);
  const hints = matchHints(found.matches).map(hintText);
  const where = s.where(destinationOf(order));
  return (
    <Card
      onPress={() => {
        onOpen(order);
      }}
      accessibilityLabel={s.find.rowAria(
        s.orderTitle(order.number),
        sentence,
        [where, ...(order.customerName === undefined ? [] : [order.customerName])].join(', '),
        summary,
      )}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingLeft: 10,
        paddingRight: 14,
      }}
    >
      <OrderNumber number={order.number} />
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <OrderStatusPill status={order.status} takenBy={takenBy} />
          <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
          <WhereLabel order={order} />
        </View>
        <Text variant="bodyStrong" size={15}>
          {sentence}
        </Text>
        {summary === '' && order.customerName === undefined ? null : (
          <Text variant="sub" numberOfLines={1}>
            {order.customerName === undefined ? null : (
              <Text variant="sub" tone="default" style={{ fontFamily: fontFamily('body', 800) }}>
                {summary === '' ? order.customerName : `${order.customerName} · `}
              </Text>
            )}
            {summary}
          </Text>
        )}
        {hints.length === 0 ? null : (
          <Text variant="label" tone="primary" numberOfLines={1}>
            {hints.join(' · ')}
          </Text>
        )}
      </View>
      <Text variant="label">{clockTime(order.placedAt ?? order.createdAt)}</Text>
    </Card>
  );
}
