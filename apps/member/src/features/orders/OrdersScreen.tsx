import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import {
  orderListQuery,
  queryClient,
  useLiveMessages,
  useUnreadableOrders,
  type Order,
  type UnreadableOrder,
} from '@/api';
import { arrival, listItem } from '@/motion';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { Card, Chip, EmptyState, OrderStatusPill, PaymentPill, Screen, SkeletonCard, Text } from '@/ui';

import { useOpenOrders, useRoster, useViewer } from './hooks.ts';
import {
  clockTime,
  destinationOf,
  filterOrders,
  groupByDestination,
  lineSummary,
  listedOrders,
  ORDER_FILTERS,
  type OrderFilter,
} from './model.ts';
import { placeInRecent, placeOwing } from './mutations.ts';
import { OrderNumber, WhereLabel } from './parts.tsx';
import { owingOrdersQuery } from './queries.ts';
import { s } from './strings.ts';

/**
 * Comandes (screens.md › Comandes; design/mockups/MemberOrders): the open orders, live from the member socket, newest
 * first, plus the ones handed over that still owe money. Filters: «Totes», «Meves», «Sense pagar», «Per taula», and
 * «Tancades» (handed over, cancelled), fetched when picked, so a manager can still open one and refund it. New orders
 * zoom in as they arrive; the first render doesn't animate.
 */
export function OrdersScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const viewer = useViewer();
  const { orders: open, loading, failed } = useOpenOrders();
  const owing = useQuery(owingOrdersQuery(eventId)).data ?? [];
  const unreadable = useUnreadableOrders(eventId);
  const [filter, setFilter] = useState<OrderFilter>('all');
  const closedOnly = filter === 'closed';
  const every = useQuery({ ...orderListQuery(eventId, {}), enabled: closedOnly });

  // Orders leave the socket's open list when they're handed over; those that still owe stay listed here.
  useLiveMessages(eventId, (message) => {
    if (message.type !== 'order.upserted') return;
    placeOwing(queryClient, message.order);
    placeInRecent(queryClient, message.order);
  });

  const listed = filterOrders(closedOnly ? (every.data ?? []) : listedOrders(open, owing), filter, viewer.memberId);
  const empty = listed.length === 0 && (closedOnly || unreadable.length === 0);

  const filters = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={s.filters.label}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 12 }}
    >
      {ORDER_FILTERS.map((candidate) => (
        <Chip
          key={candidate}
          label={s.filters.names[candidate]}
          selected={candidate === filter}
          onPress={() => {
            setFilter(candidate);
          }}
        />
      ))}
    </ScrollView>
  );

  return (
    <Screen title={t.titles.comandes} {...(eyebrow === undefined ? {} : { eyebrow })} toolbar={filters}>
      {(closedOnly ? every.isPending : loading && open.length === 0) ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : (closedOnly ? every.isError && every.data === undefined : failed) ? (
        <EmptyState title={s.list.failed} detail={t.errors.network} />
      ) : empty && filter === 'all' ? (
        <EmptyState
          title={s.list.emptyAll}
          detail={s.list.emptyDetail}
          stickers={['product-cervesa', 'product-tall-de-pizza', 'product-refresc']}
        />
      ) : empty ? (
        <Card padding={18} variant="flat">
          <Text variant="body" tone="secondary" size={15}>
            {closedOnly ? s.list.emptyClosed : s.list.empty}
          </Text>
        </Card>
      ) : (
        <LayoutAnimationConfig skipEntering>
          <View style={{ gap: 10 }}>
            {filter === 'byTable'
              ? groupByDestination(listed, (order) => order).map((group) => (
                  <Animated.View key={group.key} layout={listItem.layout} style={{ gap: 10 }}>
                    <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4, paddingTop: 6 }}>
                      {s.where(group.destination)}
                    </Text>
                    {group.items.map((order) => (
                      <OrderRow key={order.id} order={order} />
                    ))}
                  </Animated.View>
                ))
              : listed.map((order) => <OrderRow key={order.id} order={order} />)}
            {closedOnly ? null : unreadable.map((order) => <UnreadableRow key={order.id} order={order} />)}
          </View>
        </LayoutAnimationConfig>
      )}
    </Screen>
  );
}

function OrderRow({ order }: { readonly order: Order }): ReactNode {
  const roster = useRoster();
  const destination = s.where(destinationOf(order));
  const takenBy = order.taken === undefined ? undefined : (roster.name(order.taken.memberId) ?? '…');
  const summary = lineSummary(order);
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      <Card
        onPress={() => {
          router.push({
            pathname: '/[eventId]/comandes/[orderId]',
            params: { eventId: order.eventId, orderId: order.id },
          });
        }}
        accessibilityLabel={s.list.open(order.number, destination)}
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
            <WhereLabel order={order} />
          </View>
          <Text variant="sub" numberOfLines={1}>
            {summary === '' ? s.list.noLines : summary}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Text variant="label">{clockTime(order.placedAt ?? order.createdAt)}</Text>
          <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
        </View>
      </Card>
    </Animated.View>
  );
}

/** An order from a newer API this version can't read: shown, never acted on. */
function UnreadableRow({ order }: { readonly order: UnreadableOrder }): ReactNode {
  return (
    <Card
      variant="flat"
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
      <Text variant="body" tone="secondary" style={{ flex: 1 }}>
        {t.errors.outdated}
      </Text>
    </Card>
  );
}
