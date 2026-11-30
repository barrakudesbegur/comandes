import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { Event } from '@/api';
import { eventsQuery } from '@/features/manage/data/queries';
import { listItem } from '@/motion';
import { Button, Card, Pill, Text, type PillTone } from '@/ui';

import { longDate } from './format.ts';
import { Loaded } from './parts.tsx';
import { AdminPage, useAdminWide } from './shell.tsx';
import { a } from './strings.ts';

const statusTone: Readonly<Record<Event['status'], PillTone>> = { draft: 'warn', open: 'ok', closed: 'neutral' };

/** Events (screens.md › Admin › Events): create one, copy from another, set the venue address. */
export function EventsScreen(): ReactNode {
  const query = useQuery(eventsQuery());
  const wide = useAdminWide();
  return (
    <AdminPage
      title={a.sections.events}
      headerRight={
        <Button
          label={a.events.add}
          size="sm"
          variant="primary"
          icon="plus"
          onPress={() => {
            router.push({ pathname: '/admin/events/[id]', params: { id: 'new' } });
          }}
        />
      }
    >
      <Text variant="body" tone="secondary">
        {a.events.lead}
      </Text>
      <Loaded query={query}>
        {(events) =>
          events.length === 0 ? (
            <Text variant="sub">{a.events.empty}</Text>
          ) : (
            <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } : { gap: 10 }}>
              {events.map((event) => {
                const copied = events.find((other) => other.id === event.copiedFromEventId);
                return (
                  <Animated.View
                    key={event.id}
                    entering={listItem.entering}
                    layout={listItem.layout}
                    style={wide ? { width: '32%', minWidth: 240 } : undefined}
                  >
                    <Card
                      padding={16}
                      style={{ gap: 8 }}
                      accessibilityLabel={`${event.name}, ${a.events.status[event.status]}`}
                      onPress={() => {
                        router.push({ pathname: '/admin/events/[id]', params: { id: event.id } });
                      }}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                        <Text variant="name" size={19} style={{ flex: 1 }} numberOfLines={2}>
                          {event.name}
                        </Text>
                        <Pill label={a.events.status[event.status]} tone={statusTone[event.status]} />
                      </View>
                      <Text variant="sub">
                        {[
                          event.slug,
                          event.startsAt === undefined ? undefined : longDate(event.startsAt),
                          a.events.managers(event.managerIds.length),
                        ]
                          .filter((part) => part !== undefined)
                          .join(' · ')}
                      </Text>
                      {event.venueAddress === undefined ? null : <Text variant="body">{event.venueAddress}</Text>}
                      {copied === undefined ? null : <Text variant="caption">{a.events.copiedFrom(copied.name)}</Text>}
                    </Card>
                  </Animated.View>
                );
              })}
            </View>
          )
        }
      </Loaded>
    </AdminPage>
  );
}
