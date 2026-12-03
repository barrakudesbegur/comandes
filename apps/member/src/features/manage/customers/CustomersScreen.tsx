import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { listItem } from '@/motion';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { Card, Chip, Divider, EmptyState, Pill, Screen, SegmentedControl, SkeletonCard, Text } from '@/ui';

import { NotAllowed } from '../components.tsx';
import { customersQuery } from '../data/queries.ts';
import { clock } from '../format.ts';
import { useManagerAccess } from '../guard.tsx';
import { m } from '../strings.ts';
import { useBlockCustomer } from './BlockCustomer.tsx';

/** Customers (screens.md › Customers): each phone at the event, and blocking one that's pranking. */
export function CustomersScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const customers = useQuery(customersQuery(eventId));
  const ask = useBlockCustomer(eventId);
  const [filter, setFilter] = useState<'all' | 'blocked'>('all');
  const all = [...(customers.data ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const numbered = all.map((customer, index) => ({ customer, n: index + 1 }));
  const shown = numbered.filter(({ customer }) => filter === 'all' || customer.blocked).reverse();
  return (
    <Screen
      title={m.customers.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/manage', params: { eventId } }, label: m.hub.title } }}
    >
      {!access.allowed ? (
        <NotAllowed />
      ) : (
        <>
          <Text variant="sub" size={14}>
            {m.customers.lead}
          </Text>
          <SegmentedControl
            accessibilityLabel={m.customers.title}
            value={filter}
            onChange={setFilter}
            segments={[
              { value: 'all', label: m.customers.filterAll },
              { value: 'blocked', label: m.customers.filterBlocked },
            ]}
          />
          {customers.data === undefined ? (
            <SkeletonCard />
          ) : shown.length === 0 ? (
            <EmptyState title={m.customers.empty} stickers={['product-refresc']} />
          ) : (
            <Card padding={16} style={{ paddingVertical: 4 }}>
              {shown.map(({ customer, n }, index) => (
                <Animated.View key={customer.id} layout={listItem.layout}>
                  <View
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 8 }}
                  >
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="lead" size={16}>
                        {m.customers.customer(n)}
                      </Text>
                      <Text variant="sub">{`${m.customers.orders(customer.orderCount)} · ${m.customers.since(clock(customer.createdAt))}`}</Text>
                    </View>
                    {customer.blocked ? <Pill label={m.customers.blocked} tone="bad" /> : null}
                    <Chip
                      variant="soft"
                      label={customer.blocked ? m.customers.unblock : m.customers.block}
                      accessibilityLabel={`${customer.blocked ? m.customers.unblock : m.customers.block}: ${m.customers.customer(n)}`}
                      onPress={() => {
                        void ask(customer.id, !customer.blocked);
                      }}
                    />
                  </View>
                  {index < shown.length - 1 ? <Divider /> : null}
                </Animated.View>
              ))}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
