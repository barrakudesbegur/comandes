import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { apiClientsQuery } from '@/features/manage/data/queries';
import { listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Button, Card, Glyph, Pill, Text } from '@/ui';

import { shortDateTime } from '../format.ts';
import { Loaded } from '../parts.tsx';
import { AdminPage, useAdminWide } from '../shell.tsx';
import { a } from '../strings.ts';

/** API clients (screens.md › Admin › API clients): the apps and servers that use the API. */
export function ApiClientsScreen(): ReactNode {
  const query = useQuery(apiClientsQuery());
  const wide = useAdminWide();
  const { colors } = useTheme();
  return (
    <AdminPage
      title={a.sections.apiClients}
      headerRight={
        <Button
          label={a.apiClients.add}
          size="sm"
          variant="primary"
          icon="plus"
          onPress={() => {
            router.push({ pathname: '/admin/api-clients/[id]', params: { id: 'new' } });
          }}
        />
      }
    >
      <Text variant="body" tone="secondary">
        {a.apiClients.lead}
      </Text>
      <Loaded query={query}>
        {(clients) =>
          clients.length === 0 ? (
            <Text variant="sub">{a.apiClients.empty}</Text>
          ) : (
            <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } : { gap: 10 }}>
              {clients.map((client) => (
                <Animated.View
                  key={client.id}
                  entering={listItem.entering}
                  layout={listItem.layout}
                  style={wide ? { width: '48.5%' } : undefined}
                >
                  <Card
                    padding={16}
                    style={{ gap: 8 }}
                    accessibilityLabel={client.name}
                    onPress={() => {
                      router.push({ pathname: '/admin/api-clients/[id]', params: { id: client.id } });
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Glyph name="key" color={colors.primary} />
                      <Text variant="name" size={19} style={{ flex: 1 }}>
                        {client.name}
                      </Text>
                      <Glyph name="chevronRight" color={colors.text3} size={20} />
                    </View>
                    <Text variant="caption" numberOfLines={1}>
                      {client.publishableKey}
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      <Pill
                        label={
                          client.secretKeyHint === undefined
                            ? a.apiClients.noSecret
                            : a.apiClients.secretHint(client.secretKeyHint)
                        }
                        tone={client.secretKeyHint === undefined ? 'neutral' : 'info'}
                        glyph="lock"
                      />
                      {client.scopes.map((scope) => (
                        <Pill
                          key={scope.kind}
                          label={scope.kind === 'orders' ? a.apiClients.scopeOrders : a.apiClients.scopeMenu}
                          tone="ok"
                        />
                      ))}
                    </View>
                    <Text variant="sub" numberOfLines={2}>
                      {client.allowedOrigins.join(' · ')}
                    </Text>
                    <Text variant="caption">
                      {client.keysRotatedAt === undefined
                        ? a.apiClients.created_(shortDateTime(client.createdAt))
                        : a.apiClients.rotatedAt(shortDateTime(client.keysRotatedAt))}
                    </Text>
                  </Card>
                </Animated.View>
              ))}
            </View>
          )
        }
      </Loaded>
    </AdminPage>
  );
}
