import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { WEBHOOK_EVENT_TYPES, type ApiClientId, type ProductId, type WebhookEventType } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import {
  apiClientsQuery,
  eventsQuery,
  productsQuery,
  webhookDeliveriesQuery,
  webhookEndpointsQuery,
} from '@/features/manage/data/queries';
import type { ApiClient, ApiClientScope, WebhookEndpoint } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { Button, Card, Divider, IconButton, Pill, SwitchRow, Text, TextField, toast, type PillTone } from '@/ui';

import { ORIGIN_PATTERN, shortDateTime } from '../format.ts';
import {
  createApiClient,
  createWebhookEndpoint,
  deleteWebhookEndpoint,
  rotateApiClientKeys,
  rotateWebhookSecret,
  testWebhookEndpoint,
  updateApiClient,
  updateWebhookEndpoint,
} from '../mutations.ts';
import { FieldGroup, KeyText, Loaded, MultiChips, SecretOnce } from '../parts.tsx';
import { AdminPage, Column, Columns } from '../shell.tsx';
import { a } from '../strings.ts';

type Field = 'prices' | 'availability' | 'soldOutOptionIds';
const FIELDS: readonly Field[] = ['prices', 'availability', 'soldOutOptionIds'];
const EVENT_TYPES: readonly WebhookEventType[] = WEBHOOK_EVENT_TYPES.filter((type) => type !== 'webhook.test');

interface Secret {
  readonly title: string;
  readonly value: string;
}

/** One API client: its keys (the secret shown once), allowed origins, scopes, and webhook endpoints. */
export function ApiClientScreen({ clientId }: { readonly clientId?: ApiClientId }): ReactNode {
  const query = useQuery(apiClientsQuery());
  // A client just created hands its secret key over in memory (never into the cache, never persisted).
  const [secret, setSecret] = useState<Secret | undefined>(() => takePendingSecret(clientId));
  const client = query.data?.find((item) => item.id === clientId);
  return (
    <AdminPage
      title={clientId === undefined ? a.apiClients.newTitle : (client?.name ?? a.sections.apiClients)}
      back={{ label: a.sections.apiClients, href: '/admin/api-clients' }}
    >
      {secret === undefined ? null : (
        <Animated.View entering={listItem.entering}>
          <SecretOnce
            title={secret.title}
            secret={secret.value}
            onDone={() => {
              setSecret(undefined);
            }}
          />
        </Animated.View>
      )}
      {clientId === undefined ? (
        <ClientForm client={undefined} />
      ) : (
        <Loaded query={query}>
          {(clients) => {
            const found = clients.find((item) => item.id === clientId);
            if (found === undefined) return <Text variant="sub">{a.apiClients.empty}</Text>;
            return (
              <Columns>
                <Column>
                  <Keys client={found} onSecret={setSecret} />
                  <ClientForm key={found.id} client={found} />
                </Column>
                <Column>
                  <Webhooks client={found} onSecret={setSecret} />
                </Column>
              </Columns>
            );
          }}
        </Loaded>
      )}
    </AdminPage>
  );
}

function Keys({
  client,
  onSecret,
}: {
  readonly client: ApiClient;
  readonly onSecret: (secret: Secret) => void;
}): ReactNode {
  const rotate = useOptimisticMutation(rotateApiClientKeys);
  const ask = async (which: 'publishable' | 'secret'): Promise<void> => {
    const name = which === 'publishable' ? a.apiClients.publishable : a.apiClients.secret;
    const guard = await guardChange({
      title: a.apiClients.rotateAsk(name.toLowerCase()),
      message: a.apiClients.rotateDetail,
      confirmLabel: a.apiClients.rotateYes,
      tone: 'danger',
      action: 'apiClient.manage',
      targetId: client.id,
    });
    if (guard === null) return;
    rotate.mutate(
      { clientId: client.id, keys: [which], ...guard },
      {
        onSuccess: (rotated) => {
          haptics.success();
          toast.show({ message: a.apiClients.rotated });
          if (rotated.secretKey !== undefined) onSecret({ title: a.apiClients.secretTitle, value: rotated.secretKey });
        },
      },
    );
  };
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <FieldGroup label={a.apiClients.publishable} hint={a.apiClients.publishableHint}>
        <KeyText value={client.publishableKey} label={a.apiClients.publishable} />
      </FieldGroup>
      <FieldGroup label={a.apiClients.secret}>
        <Text variant="body">
          {client.secretKeyHint === undefined ? a.apiClients.noSecret : a.apiClients.secretHint(client.secretKeyHint)}
        </Text>
      </FieldGroup>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={a.apiClients.rotatePublishable}
          size="sm"
          variant="soft"
          icon="refresh"
          onPress={() => {
            void ask('publishable');
          }}
        />
        <Button
          label={a.apiClients.rotateSecret}
          size="sm"
          variant="soft"
          icon="key"
          loading={rotate.isPending}
          onPress={() => {
            void ask('secret');
          }}
        />
      </View>
    </Card>
  );
}

function ClientForm({ client }: { readonly client: ApiClient | undefined }): ReactNode {
  const products = useQuery(productsQuery()).data ?? [];
  const create = useOptimisticMutation(createApiClient);
  const update = useOptimisticMutation(updateApiClient);
  const menuScope = client?.scopes.find((scope) => scope.kind === 'menuEntries');
  const [name, setName] = useState(client?.name ?? '');
  const [origins, setOrigins] = useState<{ readonly id: number; readonly value: string }[]>(() =>
    (client?.allowedOrigins ?? ['']).map((value, id) => ({ id, value })),
  );
  const [menu, setMenu] = useState(menuScope !== undefined);
  const [productIds, setProductIds] = useState<ProductId[]>(
    menuScope?.kind === 'menuEntries' ? menuScope.productIds : [],
  );
  const [fields, setFields] = useState<Field[]>(
    menuScope?.kind === 'menuEntries' ? menuScope.fields : ['prices', 'availability'],
  );
  const [orders, setOrders] = useState(client?.scopes.some((scope) => scope.kind === 'orders') ?? false);
  const [tried, setTried] = useState(false);

  const cleanOrigins = origins
    .map((origin) => origin.value.trim().replace(/\/+$/u, ''))
    .filter((origin) => origin !== '');
  const badOrigin = cleanOrigins.some((origin) => !ORIGIN_PATTERN.test(origin));
  const badScope = menu && (productIds.length === 0 || fields.length === 0);
  const valid = name.trim() !== '' && !badOrigin && !badScope;
  const scopes = (): ApiClientScope[] => [
    ...(menu ? [{ kind: 'menuEntries' as const, productIds, fields }] : []),
    ...(orders ? [{ kind: 'orders' as const }] : []),
  ];

  const submit = async (): Promise<void> => {
    setTried(true);
    if (!valid) return;
    const guard = await guardChange({
      title: client === undefined ? a.apiClients.createAsk(name.trim()) : a.apiClients.saveAsk(name.trim()),
      message: client === undefined ? a.apiClients.createDetail : a.apiClients.saveDetail,
      confirmLabel: client === undefined ? a.apiClients.createYes : a.apiClients.saveYes,
      action: 'apiClient.manage',
      ...(client === undefined ? {} : { targetId: client.id }),
    });
    if (guard === null) return;
    if (client === undefined) {
      create.mutate(
        { client: { name: name.trim(), allowedOrigins: cleanOrigins, scopes: scopes() }, ...guard },
        {
          onSuccess: (created) => {
            haptics.success();
            toast.show({ message: a.apiClients.created(created.client.name) });
            if (created.secretKey !== undefined) {
              pendingSecret = {
                clientId: created.client.id,
                secret: { title: a.apiClients.secretTitle, value: created.secretKey },
              };
            }
            router.replace({ pathname: '/admin/api-clients/[id]', params: { id: created.client.id } });
          },
        },
      );
      return;
    }
    update.mutate(
      { clientId: client.id, patch: { name: name.trim(), allowedOrigins: cleanOrigins, scopes: scopes() }, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          toast.show({ message: a.apiClients.savedDone });
        },
      },
    );
  };

  return (
    <Card padding={16} style={{ gap: 14 }}>
      <TextField
        label={a.apiClients.name}
        value={name}
        onChangeText={setName}
        maxLength={60}
        {...(tried && name.trim() === '' ? { error: a.product.needName } : {})}
      />
      <FieldGroup
        label={a.apiClients.origins}
        hint={tried && badOrigin ? a.apiClients.badOrigin : a.apiClients.originsHint}
      >
        {origins.map((origin, index) => (
          <View key={origin.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <TextField
              value={origin.value}
              onChangeText={(text) => {
                setOrigins((current) =>
                  current.map((item) => (item.id === origin.id ? { ...item, value: text } : item)),
                );
              }}
              autoCapitalize="none"
              keyboardType="url"
              placeholder="https://quina.barrakudesbegur.org"
              accessibilityLabel={`${a.apiClients.origins} ${String(index + 1)}`}
              style={{ flex: 1 }}
            />
            <IconButton
              glyph="close"
              accessibilityLabel={a.remove}
              onPress={() => {
                setOrigins((current) => current.filter((item) => item.id !== origin.id));
              }}
            />
          </View>
        ))}
        <Button
          label={a.apiClients.addOrigin}
          size="sm"
          variant="soft"
          icon="plus"
          style={{ alignSelf: 'flex-start' }}
          onPress={() => {
            setOrigins((current) => [
              ...current,
              { id: current.reduce((max, item) => Math.max(max, item.id + 1), 0), value: '' },
            ]);
          }}
        />
      </FieldGroup>
      <Divider />
      <Text variant="h">{a.apiClients.scopes}</Text>
      <SwitchRow label={a.apiClients.scopeMenu} hint={a.apiClients.scopeMenuHint} value={menu} onChange={setMenu} />
      {menu ? (
        <View style={{ gap: 12 }}>
          <FieldGroup label={a.apiClients.pickProducts}>
            <MultiChips
              values={productIds}
              onChange={setProductIds}
              options={products.map((product) => ({ value: product.id, label: product.name }))}
            />
          </FieldGroup>
          <MultiChips
            values={fields}
            onChange={setFields}
            options={FIELDS.map((field) => ({ value: field, label: a.apiClients.fields[field] }))}
          />
          {tried && badScope ? (
            <Text variant="sub" tone="bad">
              {a.apiClients.needProducts}
            </Text>
          ) : null}
        </View>
      ) : null}
      <SwitchRow
        label={a.apiClients.scopeOrders}
        hint={a.apiClients.scopeOrdersHint}
        value={orders}
        onChange={setOrders}
      />
      <Button
        label={client === undefined ? a.apiClients.add : a.save}
        variant="primary"
        icon={client === undefined ? 'plus' : 'check'}
        loading={create.isPending || update.isPending}
        style={{ alignSelf: 'flex-start', minWidth: 160 }}
        onPress={() => {
          void submit();
        }}
      />
    </Card>
  );
}

/** A new client's secret, handed from the "new" screen to its detail screen, in memory only, never persisted. */
let pendingSecret: { readonly clientId: ApiClientId; readonly secret: Secret } | undefined;

function takePendingSecret(clientId: ApiClientId | undefined): Secret | undefined {
  if (pendingSecret === undefined || pendingSecret.clientId !== clientId) return undefined;
  const { secret } = pendingSecret;
  pendingSecret = undefined;
  return secret;
}

const deliveryTone: Readonly<Record<'pending' | 'succeeded' | 'failed', PillTone>> = {
  pending: 'warn',
  succeeded: 'ok',
  failed: 'bad',
};

function Webhooks({
  client,
  onSecret,
}: {
  readonly client: ApiClient;
  readonly onSecret: (secret: Secret) => void;
}): ReactNode {
  const query = useQuery(webhookEndpointsQuery(client.id));
  const create = useOptimisticMutation(createWebhookEndpoint);
  const [url, setUrl] = useState('');
  const [types, setTypes] = useState<WebhookEventType[]>(['order.placed', 'order.ready', 'order.cancelled']);
  const [tried, setTried] = useState(false);
  const urlOk = /^https:\/\/\S+$/u.test(url.trim());

  const add = async (): Promise<void> => {
    setTried(true);
    if (!urlOk || types.length === 0) return;
    const guard = await guardChange({
      title: a.apiClients.endpointAsk(url.trim()),
      message: a.apiClients.endpointDetail,
      confirmLabel: a.apiClients.endpointYes,
      action: 'apiClient.manage',
      targetId: client.id,
    });
    if (guard === null) return;
    create.mutate(
      { clientId: client.id, endpoint: { url: url.trim(), eventTypes: types, enabled: true }, ...guard },
      {
        onSuccess: (created) => {
          haptics.success();
          toast.show({ message: a.apiClients.endpointAdded });
          setUrl('');
          setTried(false);
          if (created.signingSecret !== undefined) {
            onSecret({ title: a.apiClients.signingSecret, value: created.signingSecret });
          }
        },
      },
    );
  };

  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.apiClients.webhooks}</Text>
      <Text variant="sub">{a.apiClients.webhooksLead}</Text>
      <Loaded query={query} lines={2}>
        {(endpoints) => (
          <View style={{ gap: 12 }}>
            {endpoints.map((endpoint) => (
              <Animated.View
                key={endpoint.id}
                entering={listItem.entering}
                exiting={listItem.exiting}
                layout={listItem.layout}
              >
                <Endpoint client={client} endpoint={endpoint} onSecret={onSecret} />
              </Animated.View>
            ))}
          </View>
        )}
      </Loaded>
      <Divider />
      <Text variant="name">{a.apiClients.addEndpoint}</Text>
      <TextField
        label={a.apiClients.url}
        value={url}
        onChangeText={setUrl}
        autoCapitalize="none"
        keyboardType="url"
        placeholder="https://exemple.org/hooks/comandes"
        {...(tried && !urlOk ? { error: a.apiClients.badUrl } : {})}
      />
      <FieldGroup label={a.apiClients.types} {...(tried && types.length === 0 ? { hint: a.apiClients.needTypes } : {})}>
        <MultiChips
          values={types}
          onChange={setTypes}
          options={EVENT_TYPES.map((type) => ({ value: type, label: type }))}
        />
      </FieldGroup>
      <Button
        label={a.apiClients.addEndpoint}
        variant="plain"
        icon="plus"
        loading={create.isPending}
        style={{ alignSelf: 'flex-start' }}
        onPress={() => {
          void add();
        }}
      />
    </Card>
  );
}

function Endpoint({
  client,
  endpoint,
  onSecret,
}: {
  readonly client: ApiClient;
  readonly endpoint: WebhookEndpoint;
  readonly onSecret: (secret: Secret) => void;
}): ReactNode {
  const events = useQuery(eventsQuery()).data ?? [];
  const deliveries = useQuery(webhookDeliveriesQuery(client.id, endpoint.id));
  const update = useOptimisticMutation(updateWebhookEndpoint);
  const remove = useOptimisticMutation(deleteWebhookEndpoint);
  const rotate = useOptimisticMutation(rotateWebhookSecret);
  const test = useOptimisticMutation(testWebhookEndpoint);
  const testEvent = events.find((event) => event.status === 'open') ?? events[0];

  const toggle = async (enabled: boolean): Promise<void> => {
    const guard = await guardChange({
      title: a.apiClients.endpointSaveAsk,
      confirmLabel: a.apiClients.saveYes,
      action: 'apiClient.manage',
      targetId: endpoint.id,
    });
    if (guard === null) return;
    update.mutate(
      {
        clientId: client.id,
        endpointId: endpoint.id,
        endpoint: { url: endpoint.url, eventTypes: endpoint.eventTypes, enabled },
        ...guard,
      },
      {
        onSuccess: () => {
          toast.show({ message: a.apiClients.endpointSaved });
        },
      },
    );
  };

  const destroy = async (): Promise<void> => {
    const guard = await guardChange({
      title: a.apiClients.endpointDeleteAsk(endpoint.url),
      message: a.apiClients.endpointDeleteDetail,
      confirmLabel: a.apiClients.endpointDeleteYes,
      tone: 'danger',
      action: 'apiClient.manage',
      targetId: endpoint.id,
    });
    if (guard === null) return;
    remove.mutate(
      { clientId: client.id, endpointId: endpoint.id, ...guard },
      {
        onSuccess: () => {
          haptics.warning();
          toast.show({ message: a.apiClients.endpointDeleted });
        },
      },
    );
  };

  const rotateSecret = async (): Promise<void> => {
    const guard = await guardChange({
      title: a.apiClients.rotateSigningAsk,
      message: a.apiClients.rotateSigningDetail,
      confirmLabel: a.apiClients.rotateYes,
      action: 'apiClient.manage',
      targetId: endpoint.id,
    });
    if (guard === null) return;
    rotate.mutate(
      { clientId: client.id, endpointId: endpoint.id, ...guard },
      {
        onSuccess: (rotated) => {
          haptics.success();
          if (rotated.signingSecret !== undefined) {
            onSecret({ title: a.apiClients.signingSecret, value: rotated.signingSecret });
          }
        },
      },
    );
  };

  const sendTest = (): void => {
    if (testEvent === undefined) {
      toast.error(a.apiClients.testNeedsEvent);
      return;
    }
    test.mutate(
      { clientId: client.id, endpointId: endpoint.id, eventId: testEvent.id },
      {
        onSuccess: (delivery) => {
          if (delivery.status === 'succeeded') haptics.success();
          else haptics.warning();
          toast.show({
            message: a.apiClients.testSent(
              delivery.responseStatus === undefined
                ? a.apiClients.delivery[delivery.status]
                : a.apiClients.http(delivery.responseStatus),
            ),
            tone: delivery.status === 'failed' ? 'error' : 'ok',
          });
        },
      },
    );
  };

  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={2} selectable>
          {endpoint.url}
        </Text>
        {endpoint.enabled ? null : <Pill label={a.apiClients.disabled} tone="warn" />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {endpoint.eventTypes.map((type) => (
          <Pill key={type} label={type} tone="neutral" />
        ))}
      </View>
      <SwitchRow
        label={a.apiClients.enabled}
        value={endpoint.enabled}
        onChange={(enabled) => {
          void toggle(enabled);
        }}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={a.apiClients.sendTest}
          size="sm"
          variant="tint"
          icon="arrowRight"
          loading={test.isPending}
          onPress={sendTest}
        />
        <Button
          label={a.apiClients.rotateSigning}
          size="sm"
          variant="soft"
          icon="key"
          onPress={() => {
            void rotateSecret();
          }}
        />
        <Button
          label={a.apiClients.delete}
          size="sm"
          variant="danger"
          icon="trash"
          onPress={() => {
            void destroy();
          }}
        />
      </View>
      <Text variant="label">{a.apiClients.deliveries}</Text>
      <Loaded query={deliveries} lines={1}>
        {(list) =>
          list.length === 0 ? (
            <Text variant="sub">{a.apiClients.noDeliveries}</Text>
          ) : (
            <View style={{ gap: 6 }}>
              {list.slice(0, 10).map((delivery) => (
                <Animated.View
                  key={delivery.id}
                  entering={listItem.entering}
                  style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
                >
                  <Text variant="caption" style={{ minWidth: 72 }}>
                    {shortDateTime(delivery.at)}
                  </Text>
                  <Text variant="sub" style={{ flex: 1 }} numberOfLines={1}>
                    {delivery.type}
                  </Text>
                  <Pill label={a.apiClients.delivery[delivery.status]} tone={deliveryTone[delivery.status]} />
                  <Text variant="caption">
                    {[
                      delivery.responseStatus === undefined ? undefined : a.apiClients.http(delivery.responseStatus),
                      a.apiClients.attempt(delivery.attempt),
                      delivery.nextAttemptAt === undefined
                        ? undefined
                        : a.apiClients.next(shortDateTime(delivery.nextAttemptAt)),
                    ]
                      .filter((part) => part !== undefined)
                      .join(' · ')}
                  </Text>
                </Animated.View>
              ))}
            </View>
          )
        }
      </Loaded>
      <Divider />
    </View>
  );
}
