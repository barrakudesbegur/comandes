import { useQuery } from '@tanstack/react-query';
import { useCallback, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import Animated, { LayoutAnimationConfig } from 'react-native-reanimated';

import { parseOrderQuery, type EventId } from '@comandes/domain';

import { useOnline, type Order } from '@/api';
import { fade, listItem } from '@/motion';
import { announce } from '@/platform/announce';
import { Button, Card, Chip, EmptyState, SearchField, SkeletonCard, Text } from '@/ui';

import { groupOrders, sortItems } from './arrange.ts';
import { useArrangeControl } from './ArrangeControl.tsx';
import { describedOrder, FIND_SCOPES, findOrders, type FindScope, type FoundOrder } from './find.ts';
import { FoundRow, useHeldOrders, useNowNames } from './FoundRow.tsx';
import { GroupHeader, useGroupNames } from './Grouped.tsx';
import { useNow } from './hooks.ts';
import { destinationOf, type Destination } from './model.ts';
import { OrderNumber } from './parts.tsx';
import { venueMapQuery } from './queries.ts';
import { forgetRecentOrders, useRecentOrders } from './recent.ts';
import { s } from './strings.ts';
import { tableForQuery } from './tables.ts';
import { TablesMap, useTableSheet } from './Tables.tsx';

/**
 * «Cercar» (docs/plan-order-finder.md): the pieces the phone's Comandes and the bar's «Cercar comandes» share. The
 * search runs on the device, over every order it holds: the open ones (live from the socket), the ones handed over
 * that still owe, and every order of the event (fetched whole once, then only what changed, every-order.ts). So a
 * result comes with each key, and the finder still works on what's cached when the signal drops (ADR 0007).
 */

/** How many orders «Les últimes» shows at first, and how many more each «Veure'n més» adds. */
const PAGE = 30;

/**
 * The search box: the magnifier, «Número, taula, nom o hora», the clear button. Numbers come first: on an iPhone the
 * keyboard opens on its numbers and punctuation (letters a tap away); elsewhere on the usual one. Enter opens the
 * first result.
 */
export function FindField({
  value,
  onChangeText,
  onSubmit,
  autoFocus = false,
}: {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly onSubmit?: () => void;
  readonly autoFocus?: boolean;
}): ReactNode {
  return (
    <SearchField
      value={value}
      onChangeText={onChangeText}
      placeholder={s.find.field}
      accessibilityLabel={s.find.fieldAria}
      autoFocus={autoFocus}
      autoCapitalize="none"
      autoComplete="off"
      enterKeyHint="search"
      {...(Platform.OS === 'ios' ? { keyboardType: 'numbers-and-punctuation' as const } : {})}
      {...(onSubmit === undefined ? {} : { onSubmitEditing: onSubmit })}
      style={{ flex: 1 }}
    />
  );
}

/** «Totes», «En curs», «Sense pagar», «Lliurades», «Cancel·lades»: one at a time, «Totes» to start with. */
export function ScopeChips({
  value,
  onChange,
  inset = 0,
  leading,
}: {
  readonly value: FindScope;
  readonly onChange: (scope: FindScope) => void;
  readonly inset?: number;
  /** Before the filters: «Ordena i agrupa». */
  readonly leading?: ReactNode;
}): ReactNode {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, marginHorizontal: -inset }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: inset, alignItems: 'center' }}
    >
      {leading}
      <View role="radiogroup" accessibilityLabel={s.find.scopes.label} style={{ flexDirection: 'row', gap: 8 }}>
        {FIND_SCOPES.map((scope) => (
          <Chip
            key={scope}
            role="radio"
            label={s.find.scopes.names[scope]}
            selected={scope === value}
            onPress={() => {
              onChange(scope);
            }}
          />
        ))}
      </View>
    </ScrollView>
  );
}

export interface OrderFinderProps {
  readonly eventId: EventId;
  readonly query: string;
  readonly scope: FindScope;
  readonly onScope: (scope: FindScope) => void;
  readonly onOpen: (order: Order) => void;
  /** The orders found, best first, whenever they change: Enter opens the first. */
  readonly onResults?: (found: readonly FoundOrder[]) => void;
  /** Left and right padding of the screen it's in, so the chips can scroll to its edges. */
  readonly inset?: number;
}

/**
 * The results: the filter's chips, then «Vistes fa poc» and «Les últimes» while nothing is typed, or what matches,
 * best first, with how many and why each one is there. The count is read out once typing settles.
 */
export function OrderFinder({
  eventId,
  query,
  scope,
  onScope,
  onOpen,
  onResults,
  inset = 0,
}: OrderFinderProps): ReactNode {
  const { orders, loadingAll, failedAll } = useHeldOrders(eventId);
  const online = useOnline();
  const names = useNowNames(eventId);
  const now = useNow();
  const recent = useRecentOrders(eventId);
  // Typing stays quick on a slow tablet: the list catches up a moment later.
  const typed = useDeferredValue(query);
  // «Veure'n més» for this search; a new search or filter starts again from the first page.
  const pageKey = `${scope}\n${typed}`;
  const [paging, setPaging] = useState({ key: pageKey, count: PAGE });
  const shown = paging.key === pageKey ? paging.count : PAGE;

  const describe = useCallback((order: Order) => describedOrder(order, names.member), [names]);
  const result = useMemo(() => findOrders(orders, typed, scope, describe), [orders, typed, scope, describe]);
  const { arrangement, button: arrangeButton, sheet: arrangeSheet } = useArrangeControl();
  const groupNames = useGroupNames(eventId);
  const { openTable, sheet: tableSheet } = useTableSheet(eventId, onOpen);
  const mapTables = useQuery(venueMapQuery(eventId)).data?.tables;
  // A search that names a table offers its sheet; grouped «Per taula», its group's header already does.
  const namedTable =
    result.browsing || arrangement.group === 'table'
      ? undefined
      : tableForQuery(parseOrderQuery(typed), mapTables ?? []);
  // «Més noves» with something typed keeps the best match first.
  const sorted = useMemo(
    () =>
      sortItems(
        result.found,
        (found) => found.order,
        arrangement.sort,
        !result.browsing && arrangement.sort === 'newest',
      ),
    [result, arrangement.sort],
  );

  useEffect(() => {
    onResults?.(result.found);
  }, [onResults, result.found]);

  // The count, read out once the typing settles (WCAG 4.1.3: a status message), not at every key.
  const countText = result.browsing ? undefined : s.find.countAria(result.found.length);
  useEffect(() => {
    if (countText === undefined) return;
    const timer = setTimeout(() => {
      announce(countText);
    }, 700);
    return () => {
      clearTimeout(timer);
    };
  }, [countText]);

  const recentOrders = result.browsing
    ? recent.flatMap((orderId) => {
        const found = orders.find((order) => order.id === orderId);
        return found === undefined ? [] : [found];
      })
    : [];
  const visible = sorted.slice(0, shown);
  const groups =
    arrangement.group === 'none'
      ? undefined
      : groupOrders(visible, (found) => found.order, arrangement.group, groupNames);
  const row = (found: FoundOrder): ReactNode => (
    <Animated.View key={found.order.id} entering={listItem.entering} exiting={fade.exiting}>
      <FoundRow found={found} nowMs={now} names={names} onOpen={onOpen} />
    </Animated.View>
  );
  const status = failedAll ? s.find.failedAll : !online ? s.find.offline : loadingAll ? s.find.loadingAll : undefined;

  return (
    <View style={{ gap: 12 }}>
      <ScopeChips value={scope} onChange={onScope} inset={inset} leading={arrangeButton} />
      {status === undefined ? null : (
        <Animated.View entering={fade.entering} exiting={fade.exiting}>
          <Text variant="sub" accessibilityLiveRegion="polite">
            {status}
          </Text>
        </Animated.View>
      )}
      {recentOrders.length > 0 ? (
        <RecentRow
          orders={recentOrders}
          onOpen={onOpen}
          onClear={() => {
            forgetRecentOrders(eventId);
          }}
        />
      ) : null}
      {namedTable === undefined ? null : (
        <Animated.View entering={fade.entering}>
          <Button
            label={s.tables.open(namedTable.label)}
            accessibilityLabel={s.tables.openAria(namedTable.label)}
            icon="table"
            variant="soft"
            onPress={() => {
              openTable(namedTable.id, namedTable.label);
            }}
          />
        </Animated.View>
      )}
      {result.browsing && arrangement.group === 'table' ? (
        <TablesMap eventId={eventId} orders={orders} onTable={openTable} />
      ) : null}
      {result.browsing && groups === undefined ? (
        <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
          {s.find.latest}
        </Text>
      ) : result.browsing ? null : result.found.length > 0 ? (
        <Text variant="label" style={{ paddingHorizontal: 4 }}>
          {s.find.count(result.found.length)}
        </Text>
      ) : null}
      {orders.length === 0 && loadingAll ? (
        <>
          <SkeletonCard />
          <SkeletonCard />
        </>
      ) : result.found.length === 0 ? (
        <EmptyState
          title={result.browsing ? s.find.noneHere : s.find.none(typed)}
          detail={s.find.hint}
          {...(result.hidden > 0 && scope !== 'all'
            ? {
                action: (
                  <Button
                    label={s.find.moreInAll(result.hidden)}
                    variant="soft"
                    onPress={() => {
                      onScope('all');
                    }}
                  />
                ),
              }
            : {})}
        />
      ) : (
        <LayoutAnimationConfig skipEntering>
          <View style={{ gap: 10 }}>
            {groups === undefined
              ? visible.map(row)
              : groups.map((group) => (
                  <View key={group.key} style={{ gap: 10 }}>
                    <GroupHeader
                      title={groupNames.title(group.title)}
                      count={group.items.length}
                      table={
                        group.tableId === undefined || group.title.kind !== 'destination'
                          ? undefined
                          : { tableId: group.tableId, label: tableLabel(group.title.destination) }
                      }
                      onTable={openTable}
                    />
                    {group.items.map(row)}
                  </View>
                ))}
          </View>
        </LayoutAnimationConfig>
      )}
      {result.found.length > shown ? (
        <Button
          label={s.find.more}
          variant="soft"
          onPress={() => {
            setPaging({ key: pageKey, count: shown + PAGE });
          }}
        />
      ) : null}
      {result.found.length > 0 && result.hidden > 0 && scope !== 'all' ? (
        <Button
          label={s.find.moreInAll(result.hidden)}
          variant="plain"
          onPress={() => {
            onScope('all');
          }}
        />
      ) : null}
      {arrangeSheet}
      {tableSheet}
    </View>
  );
}

function tableLabel(destination: Destination): string {
  return destination.kind === 'table' ? destination.label : '';
}

/** «Vistes fa poc»: the last orders opened here, as big numbers, with «Esborrar». */
function RecentRow({
  orders,
  onOpen,
  onClear,
}: {
  readonly orders: readonly Order[];
  readonly onOpen: (order: Order) => void;
  readonly onClear: () => void;
}): ReactNode {
  return (
    <Animated.View entering={fade.entering} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="h" accessibilityRole="header" style={{ paddingHorizontal: 4 }}>
          {s.find.recent}
        </Text>
        <Button
          label={s.find.recentClear}
          accessibilityLabel={s.find.recentClearAria}
          variant="plain"
          size="sm"
          onPress={onClear}
        />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {orders.map((order) => (
          <Card
            key={order.id}
            onPress={() => {
              onOpen(order);
            }}
            accessibilityLabel={s.list.open(order.number, s.where(destinationOf(order)))}
            padding={0}
            style={{
              minWidth: 64,
              minHeight: 56,
              paddingHorizontal: 12,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <OrderNumber number={order.number} size={28} minWidth={40} />
          </Card>
        ))}
      </View>
    </Animated.View>
  );
}
