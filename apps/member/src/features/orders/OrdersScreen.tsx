import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import type { EventId, TableId } from '@comandes/domain';

import { orderListQuery, useUnreadableOrders, type Order, type UnreadableOrder } from '@/api';
import { useWithActor } from '@/features/bar/ActingMember';
import { ChargeSheet } from '@/features/selling';
import { useAndroidBack } from '@/features/selling/parts/useAndroidBack';
import { arrival, fade, listItem } from '@/motion';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import {
  Button,
  Card,
  Chip,
  EmptyState,
  IconButton,
  PaymentPill,
  Screen,
  SearchCloseButton,
  SkeletonCard,
  Text,
} from '@/ui';

import type { Acted } from './acting.ts';
import { groupOrders, sortOrders } from './arrange.ts';
import { useArrangeControl } from './ArrangeControl.tsx';
import type { FindScope, FoundOrder } from './find.ts';
import { FindField, OrderFinder } from './Finder.tsx';
import { useHeldOrders } from './FoundRow.tsx';
import { GroupHeader, useGroupNames } from './Grouped.tsx';
import { useOpenOrders, useRoster, useViewer } from './hooks.ts';
import {
  clockTime,
  destinationOf,
  filterOrders,
  lineSummary,
  listedOrders,
  ORDER_FILTERS,
  type OrderFilter,
} from './model.ts';
import { OrderNumber, StatusPill, WhereLabel } from './parts.tsx';
import { PayingLine } from './PayingLine.tsx';
import { owingOrdersQuery } from './queries.ts';
import { s } from './strings.ts';
import { TablesMap, useTableSheet } from './Tables.tsx';

/**
 * Comandes (screens.md › Comandes; design/mockups/MemberOrders): the open orders, live from the member socket, newest
 * first, plus the ones handed over that still owe money. Filters: «Totes», «Meves», «Sense pagar» and «Tancades»
 * (handed over, cancelled), fetched when picked, so a manager can still open one and refund it. Under «Sense pagar»
 * each row has its own «Cobrar», for whoever walks around with the datàfon (ADR 0018). New orders zoom in as
 * they arrive; the first render doesn't animate.
 *
 * Before the filters (docs/plan-order-finder.md): the magnifier is «Cercar», as in Nova (the filters give way to the
 * search box, and the list to every order of the event that fits, Finder.tsx); ⇅ is «Ordena i agrupa», kept on the
 * device. «Per taula» shows the map of tables on top, and a table (on the map, or its group's header) opens its sheet.
 */
export function OrdersScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const viewer = useViewer();
  const { orders: open, loading, failed } = useOpenOrders();
  const owing = useQuery(owingOrdersQuery(eventId)).data ?? [];
  const unreadable = useUnreadableOrders(eventId);
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<FindScope>('all');
  const [charging, setCharging] = useState<{ readonly order: Order; readonly actor: Acted } | undefined>();
  const asActor = useWithActor();
  const firstRef = useRef<Order | undefined>(undefined);
  const onResults = useCallback((found: readonly FoundOrder[]) => {
    firstRef.current = found[0]?.order;
  }, []);
  const closedOnly = filter === 'closed';
  const every = useQuery({ ...orderListQuery(eventId, {}), enabled: closedOnly });
  const { arrangement, button: arrangeButton, sheet: arrangeSheet } = useArrangeControl();
  const groupNames = useGroupNames(eventId);
  const { openTable, sheet: tableSheet } = useTableSheet(eventId, openOrder);

  // Orders leave the socket's open list when they're handed over; those that still owe stay listed here, kept live
  // by the socket wherever the app is (live-apply.ts › placeInOrderLists).
  const listed = sortOrders(
    filterOrders(closedOnly ? (every.data ?? []) : listedOrders(open, owing), filter, viewer.memberId),
    arrangement.sort,
  );
  const groups =
    arrangement.group === 'none' ? undefined : groupOrders(listed, (order) => order, arrangement.group, groupNames);
  const empty = listed.length === 0 && (closedOnly || unreadable.length === 0);

  const stopSearching = useCallback((): void => {
    setSearching(false);
    setQuery('');
    setScope('all');
  }, []);
  // Android's back closes the search first, as a step inside the screen.
  useAndroidBack(searching, stopSearching);

  // «Sense pagar» is for walking around with the datàfon: each row charges by itself, without opening the order.
  const chargeRow =
    filter === 'unpaid'
      ? (order: Order): void => {
          asActor(({ actor }) => {
            setCharging({ order, actor });
          });
        }
      : undefined;

  const filters = searching ? (
    <Animated.View
      entering={fade.entering}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 12,
      }}
    >
      <FindField
        value={query}
        onChangeText={setQuery}
        autoFocus
        onSubmit={() => {
          const first = firstRef.current;
          if (first !== undefined) openOrder(first);
        }}
      />
      <SearchCloseButton accessibilityLabel={s.find.close} onPress={stopSearching} />
    </Animated.View>
  ) : (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={s.filters.label}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 18, paddingTop: 6, paddingBottom: 12 }}
    >
      <IconButton
        glyph="search"
        variant="plain"
        accessibilityLabel={s.find.openAria}
        onPress={() => {
          setSearching(true);
        }}
      />
      {arrangeButton}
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

  const list: ReactNode = (closedOnly ? every.isPending : loading && open.length === 0) ? (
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
        {groups === undefined
          ? listed.map((order) => <OrderRow key={order.id} order={order} onCharge={chargeRow} />)
          : groups.map((group) => (
              <Animated.View key={group.key} layout={listItem.layout} style={{ gap: 10 }}>
                <GroupHeader
                  title={groupNames.title(group.title)}
                  count={group.items.length}
                  table={
                    group.tableId === undefined || group.title.kind !== 'destination'
                      ? undefined
                      : {
                          tableId: group.tableId,
                          label: group.title.destination.kind === 'table' ? group.title.destination.label : '',
                        }
                  }
                  onTable={openTable}
                />
                {group.items.map((order) => (
                  <OrderRow key={order.id} order={order} onCharge={chargeRow} />
                ))}
              </Animated.View>
            ))}
        {closedOnly ? null : unreadable.map((order) => <UnreadableRow key={order.id} order={order} />)}
      </View>
    </LayoutAnimationConfig>
  );

  return (
    <Screen title={t.titles.comandes} {...(eyebrow === undefined ? {} : { eyebrow })} toolbar={filters}>
      {searching ? (
        <OrderFinder
          eventId={eventId}
          query={query}
          scope={scope}
          onScope={setScope}
          onOpen={openOrder}
          onResults={onResults}
          inset={18}
        />
      ) : (
        <>
          {arrangement.group === 'table' ? <TablesSection eventId={eventId} onTable={openTable} /> : null}
          {list}
        </>
      )}
      {searching ? null : arrangeSheet}
      {tableSheet}
      {charging === undefined ? null : (
        <ChargeSheet
          open
          order={charging.order}
          {...(charging.actor.actingMember === undefined ? {} : { actingMember: charging.actor.actingMember })}
          onClose={() => {
            setCharging(undefined);
          }}
        />
      )}
    </Screen>
  );
}

/** The map of tables, over every order the device holds (the night's history too), mounted only «Per taula». */
function TablesSection({
  eventId,
  onTable,
}: {
  readonly eventId: EventId;
  readonly onTable: (tableId: TableId, label: string) => void;
}): ReactNode {
  const { orders } = useHeldOrders(eventId);
  return <TablesMap eventId={eventId} orders={orders} onTable={onTable} />;
}

/** An order's detail, inside the Comandes tab. */
function openOrder(order: Pick<Order, 'eventId' | 'id'>): void {
  router.push({ pathname: '/[eventId]/comandes/[orderId]', params: { eventId: order.eventId, orderId: order.id } });
}

/**
 * One order: its number, status, where, what, when and how much it owes; a tap opens it. With `onCharge` (the filter
 * «Sense pagar»), «Cobrar 12,50 €» under it and how the customer says they'll pay.
 */
function OrderRow({
  order,
  onCharge,
}: {
  readonly order: Order;
  readonly onCharge?: ((order: Order) => void) | undefined;
}): ReactNode {
  const roster = useRoster();
  const destination = s.where(destinationOf(order));
  const takenBy = order.taken === undefined ? undefined : (roster.name(order.taken.memberId) ?? '…');
  const summary = lineSummary(order);
  const open = (): void => {
    openOrder(order);
  };
  const label = s.list.open(order.number, destination);
  const time = <Text variant="label">{clockTime(order.placedAt ?? order.createdAt)}</Text>;
  const state = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
      <StatusPill order={order} takenBy={takenBy} />
      <WhereLabel order={order} />
    </View>
  );
  const lines = (
    <Text variant="sub" numberOfLines={1}>
      {summary === '' ? s.list.noLines : summary}
    </Text>
  );
  return (
    <Animated.View entering={arrival.entering} exiting={listItem.exiting} layout={listItem.layout}>
      {onCharge === undefined ? (
        <Card
          onPress={open}
          accessibilityLabel={label}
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
            {state}
            {lines}
          </View>
          <View style={{ alignItems: 'flex-end', gap: 6 }}>
            {time}
            <PaymentPill state={order.paymentState} owed={order.money.balanceCents} refunded={order.refunded} />
          </View>
        </Card>
      ) : (
        <Card style={{ flexDirection: 'row', gap: 12, paddingVertical: 12, paddingLeft: 10, paddingRight: 12 }}>
          <OrderNumber number={order.number} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Card
              variant="flat"
              onPress={open}
              accessibilityLabel={label}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 44,
                backgroundColor: 'transparent',
              }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>{state}</View>
              {time}
            </Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                {lines}
                <PayingLine order={order} />
              </View>
              <Button
                label={s.deliver.charge(order.money.balanceCents)}
                accessibilityLabel={`${s.deliver.charge(order.money.balanceCents)}, ${s.orderTitle(order.number)}`}
                variant="primary"
                size="sm"
                onPress={() => {
                  onCharge(order);
                }}
              />
            </View>
          </View>
        </Card>
      )}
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
