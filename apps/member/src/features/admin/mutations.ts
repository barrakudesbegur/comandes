/**
 * Admin's mutations (W9), registered at startup (src/features/mutations.ts imports this file). Each one changes the
 * cache at once where it can, rolls back with a toast if the API refuses, and carries its Idempotency-Key (and, on a
 * shared device, a manager's approval: features/manage/guard.tsx). Answers that hold a secret (a new secret key, a
 * webhook's signing secret) are only handed to the screen that asked; they never go into a query, so they're never
 * persisted.
 */
import type { QueryClient } from '@tanstack/react-query';
import type { z } from 'zod';

import {
  Organization as OrganizationSchema,
  type ApiClientInput,
  type ApiClientPatch,
  type CategoryInput,
  type EventInput,
  type EventPatch,
  type InvitationInput,
  type MemberInput,
  type MemberPatch,
  type OrganizationInput,
  type WebhookEndpointInput,
} from '@comandes/contract';
import {
  isId,
  type ApiClientId,
  type CategoryId,
  type EventId,
  type MemberId,
  type ProductId,
  type WebhookEndpointId,
} from '@comandes/domain';

import { defineMutation, keys, optimisticUpdate, type Category, type Event } from '@/api';
import { backend } from '@/features/manage/data/backend';
import { w9Keys } from '@/features/manage/data/queries';
import type {
  ApiClient,
  Invitation,
  Member,
  Product,
  ProductInput,
  PurchasePrice,
  WebhookDelivery,
  WebhookEndpoint,
} from '@/features/manage/data/types';
import { guarded, type Guard } from '@/features/manage/guard';

type In<T> = Guard & T;

function upsertById<T extends { readonly id: string }>(list: readonly T[] | undefined, item: T): T[] | undefined {
  if (list === undefined) return undefined;
  const index = list.findIndex((candidate) => candidate.id === item.id);
  return index < 0 ? [...list, item] : list.map((candidate) => (candidate.id === item.id ? item : candidate));
}

// Members ------------------------------------------------------------------------------------------------------------

export const updateMember = defineMutation({
  key: ['admin', 'members', 'update'],
  run: async (input: In<{ memberId: MemberId; patch: z.input<typeof MemberPatch> }>, { idempotencyKey }) =>
    await backend.members.update(
      { params: { memberId: input.memberId }, body: input.patch },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Member[]>(client, w9Keys.members(), (list) =>
      list?.map((member) =>
        member.id === input.memberId
          ? {
              ...member,
              ...(input.patch.admin === undefined ? {} : { admin: input.patch.admin }),
              ...(input.patch.status === undefined ? {} : { status: input.patch.status }),
              ...(input.patch.name === undefined ? {} : { name: input.patch.name }),
              ...(input.patch.shortName === undefined ? {} : { shortName: input.patch.shortName }),
            }
          : member,
      ),
    ),
  onSuccess: (client, member) => {
    client.setQueryData<Member[]>(w9Keys.members(), (list) => upsertById(list, member));
    void client.invalidateQueries({ queryKey: keys.me() });
  },
});

export const createMember = defineMutation({
  key: ['admin', 'members', 'create'],
  run: async (input: In<{ member: z.input<typeof MemberInput> }>, { idempotencyKey }) =>
    await backend.members.create({ body: input.member }, guarded(idempotencyKey, input)),
  onSuccess: (client, member) => {
    client.setQueryData<Member[]>(w9Keys.members(), (list) => upsertById(list, member));
  },
  invalidate: () => [w9Keys.members()],
});

// Invitations ------------------------------------------------------------------------------------------------------

export const createInvitation = defineMutation({
  key: ['admin', 'invitations', 'create'],
  run: async (input: In<{ invitation: z.input<typeof InvitationInput> }>, { idempotencyKey }) =>
    await backend.invitations.create({ body: input.invitation }, guarded(idempotencyKey, input)),
  onSuccess: (client, invitation) => {
    client.setQueryData<Invitation[]>(w9Keys.invitations(), (list) =>
      list === undefined ? undefined : [invitation, ...list.filter((item) => item.id !== invitation.id)],
    );
  },
  // The events it names: someone comandes already knows can work there at once (their picker and roster change).
  invalidate: (input) => [
    ['admin', 'invitations'],
    ...(input.invitation.access.kind === 'events'
      ? input.invitation.access.eventIds
          .filter((eventId): eventId is EventId => isId('event', eventId))
          .flatMap((eventId) => [w9Keys.knownMembers(eventId), w9Keys.roster(eventId)])
      : [['event']]),
  ],
});

// Catalog: categories ------------------------------------------------------------------------------------------------

export const createCategory = defineMutation({
  key: ['admin', 'categories', 'create'],
  run: async (input: In<{ category: z.input<typeof CategoryInput> }>, { idempotencyKey }) =>
    await backend.catalog.createCategory({ body: input.category }, guarded(idempotencyKey, input)),
  onSuccess: (client, category) => {
    client.setQueryData<Category[]>(w9Keys.categories(), (list) => upsertById(list, category));
  },
  invalidate: () => [w9Keys.categories()],
});

export const updateCategory = defineMutation({
  key: ['admin', 'categories', 'update'],
  run: async (input: In<{ categoryId: CategoryId; category: z.input<typeof CategoryInput> }>, { idempotencyKey }) =>
    await backend.catalog.updateCategory(
      { params: { categoryId: input.categoryId }, body: input.category },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Category[]>(client, w9Keys.categories(), (list) =>
      list?.map((category) =>
        category.id === input.categoryId
          ? {
              ...category,
              name: input.category.name,
              sortOrder: input.category.sortOrder ?? category.sortOrder,
              ...(input.category.tone === undefined ? {} : { tone: input.category.tone }),
            }
          : category,
      ),
    ),
  onSuccess: (client, category) => {
    client.setQueryData<Category[]>(w9Keys.categories(), (list) => upsertById(list, category));
  },
});

export const deleteCategory = defineMutation({
  key: ['admin', 'categories', 'delete'],
  run: async (input: In<{ categoryId: CategoryId }>, { idempotencyKey }) => {
    await backend.catalog.deleteCategory({ params: { categoryId: input.categoryId } }, guarded(idempotencyKey, input));
  },
  optimistic: (client, input) =>
    optimisticUpdate<Category[]>(client, w9Keys.categories(), (list) =>
      list?.filter((category) => category.id !== input.categoryId),
    ),
  invalidate: () => [w9Keys.categories()],
});

// Catalog: products --------------------------------------------------------------------------------------------------

function writeProduct(client: QueryClient, product: Product): void {
  client.setQueryData<Product>(w9Keys.product(product.id), product);
  client.setQueryData<Product[]>(w9Keys.products(false), (list) =>
    product.archived ? list?.filter((item) => item.id !== product.id) : upsertById(list, product),
  );
  client.setQueryData<Product[]>(w9Keys.products(true), (list) =>
    product.archived ? upsertById(list, product) : list?.filter((item) => item.id !== product.id),
  );
}

export const createProduct = defineMutation({
  key: ['admin', 'products', 'create'],
  run: async (input: In<{ product: ProductInput }>, { idempotencyKey }) =>
    await backend.catalog.createProduct({ body: input.product }, guarded(idempotencyKey, input)),
  onSuccess: (client, product) => {
    writeProduct(client, product);
  },
  invalidate: () => [w9Keys.products(false)],
});

export const replaceProduct = defineMutation({
  key: ['admin', 'products', 'replace'],
  run: async (input: In<{ productId: ProductId; product: ProductInput }>, { idempotencyKey }) =>
    await backend.catalog.replaceProduct(
      { params: { productId: input.productId }, body: input.product },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, product) => {
    writeProduct(client, product);
  },
});

export const archiveProduct = defineMutation({
  key: ['admin', 'products', 'archive'],
  run: async (input: In<{ productId: ProductId; archived: boolean }>, { idempotencyKey }) =>
    await backend.catalog.updateProduct(
      { params: { productId: input.productId }, body: { archived: input.archived } },
      guarded(idempotencyKey, input),
    ),
  optimistic: async (client, input) => {
    const snapshot = await optimisticUpdate<Product[]>(client, w9Keys.products(!input.archived), (list) =>
      list?.filter((product) => product.id !== input.productId),
    );
    return snapshot;
  },
  onSuccess: (client, product) => {
    writeProduct(client, product);
  },
  invalidate: () => [w9Keys.products(false), w9Keys.products(true)],
});

export const addPurchasePrice = defineMutation({
  key: ['admin', 'products', 'purchase-price'],
  run: async (input: In<{ productId: ProductId; amountCents: number }>, { idempotencyKey }) =>
    await backend.catalog.addPurchasePrice(
      { params: { productId: input.productId }, body: { amountCents: input.amountCents } },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, price, input) => {
    client.setQueryData<PurchasePrice[]>(w9Keys.purchasePrices(input.productId), (list) =>
      list === undefined ? [price] : [price, ...list],
    );
  },
  invalidate: (input) => [w9Keys.product(input.productId), w9Keys.products(false)],
});

// Events -----------------------------------------------------------------------------------------------------------

function writeEvent(client: QueryClient, event: Event): void {
  client.setQueryData<Event[]>(w9Keys.events(), (list) => (list === undefined ? undefined : upsertById(list, event)));
  client.setQueryData(keys.event.detail(event.id), event);
  void client.invalidateQueries({ queryKey: keys.me() });
}

export const createEvent = defineMutation({
  key: ['admin', 'events', 'create'],
  run: async (input: In<{ event: z.input<typeof EventInput> }>, { idempotencyKey }) =>
    await backend.events.create({ body: input.event }, guarded(idempotencyKey, input)),
  onSuccess: (client, event) => {
    client.setQueryData<Event[]>(w9Keys.events(), (list) => (list === undefined ? undefined : [event, ...list]));
    writeEvent(client, event);
  },
  invalidate: () => [w9Keys.events()],
});

export const updateEvent = defineMutation({
  key: ['admin', 'events', 'update'],
  run: async (input: In<{ eventId: EventId; patch: z.input<typeof EventPatch> }>, { idempotencyKey }) =>
    await backend.events.update(
      { params: { eventId: input.eventId }, body: input.patch },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<Event[]>(client, w9Keys.events(), (list) =>
      list?.map((event) =>
        event.id === input.eventId
          ? {
              ...event,
              ...(input.patch.name === undefined ? {} : { name: input.patch.name }),
              ...(typeof input.patch.venueAddress === 'string' ? { venueAddress: input.patch.venueAddress } : {}),
            }
          : event,
      ),
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
});

export const copyEventFrom = defineMutation({
  key: ['admin', 'events', 'copy-from'],
  run: async (
    input: In<{ eventId: EventId; sourceEventId: EventId; parts: readonly ('menu' | 'stations' | 'venueMap')[] }>,
    { idempotencyKey },
  ) =>
    await backend.events.copyFrom(
      { params: { eventId: input.eventId }, body: { sourceEventId: input.sourceEventId, parts: [...input.parts] } },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, event) => {
    writeEvent(client, event);
  },
  invalidate: (input) => [keys.event.all(input.eventId)],
  scope: null,
});

// API clients and webhooks ------------------------------------------------------------------------------------------

export const createApiClient = defineMutation({
  key: ['admin', 'api-clients', 'create'],
  run: async (input: In<{ client: z.input<typeof ApiClientInput> }>, { idempotencyKey }) =>
    await backend.apiClients.create({ body: input.client }, guarded(idempotencyKey, input)),
  onSuccess: (client, created) => {
    client.setQueryData<ApiClient[]>(w9Keys.apiClients(), (list) => upsertById(list, created.client));
  },
  invalidate: () => [w9Keys.apiClients()],
  scope: null,
});

export const updateApiClient = defineMutation({
  key: ['admin', 'api-clients', 'update'],
  run: async (input: In<{ clientId: ApiClientId; patch: z.input<typeof ApiClientPatch> }>, { idempotencyKey }) =>
    await backend.apiClients.update(
      { params: { clientId: input.clientId }, body: input.patch },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<ApiClient[]>(client, w9Keys.apiClients(), (list) =>
      list?.map((item) =>
        item.id === input.clientId
          ? {
              ...item,
              ...(input.patch.name === undefined ? {} : { name: input.patch.name }),
              ...(input.patch.allowedOrigins === undefined ? {} : { allowedOrigins: input.patch.allowedOrigins }),
            }
          : item,
      ),
    ),
  onSuccess: (client, updated) => {
    client.setQueryData<ApiClient[]>(w9Keys.apiClients(), (list) => upsertById(list, updated));
  },
});

export const rotateApiClientKeys = defineMutation({
  key: ['admin', 'api-clients', 'rotate'],
  run: async (input: In<{ clientId: ApiClientId; keys: readonly ('publishable' | 'secret')[] }>, { idempotencyKey }) =>
    await backend.apiClients.rotateKeys(
      { params: { clientId: input.clientId }, body: { keys: [...input.keys] } },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, rotated) => {
    client.setQueryData<ApiClient[]>(w9Keys.apiClients(), (list) => upsertById(list, rotated.client));
  },
  scope: null,
});

export const createWebhookEndpoint = defineMutation({
  key: ['admin', 'webhooks', 'create'],
  run: async (
    input: In<{ clientId: ApiClientId; endpoint: z.input<typeof WebhookEndpointInput> }>,
    { idempotencyKey },
  ) =>
    await backend.apiClients.createWebhookEndpoint(
      { params: { clientId: input.clientId }, body: input.endpoint },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, created, input) => {
    client.setQueryData<WebhookEndpoint[]>(w9Keys.endpoints(input.clientId), (list) =>
      upsertById(list, created.endpoint),
    );
  },
  invalidate: (input) => [w9Keys.endpoints(input.clientId)],
  scope: null,
});

export const updateWebhookEndpoint = defineMutation({
  key: ['admin', 'webhooks', 'update'],
  run: async (
    input: In<{
      clientId: ApiClientId;
      endpointId: WebhookEndpointId;
      endpoint: z.input<typeof WebhookEndpointInput>;
    }>,
    { idempotencyKey },
  ) =>
    await backend.apiClients.updateWebhookEndpoint(
      { params: { clientId: input.clientId, endpointId: input.endpointId }, body: input.endpoint },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) =>
    optimisticUpdate<WebhookEndpoint[]>(client, w9Keys.endpoints(input.clientId), (list) =>
      list?.map((endpoint) =>
        endpoint.id === input.endpointId
          ? {
              ...endpoint,
              url: input.endpoint.url,
              enabled: input.endpoint.enabled ?? endpoint.enabled,
            }
          : endpoint,
      ),
    ),
  onSuccess: (client, endpoint, input) => {
    client.setQueryData<WebhookEndpoint[]>(w9Keys.endpoints(input.clientId), (list) => upsertById(list, endpoint));
  },
});

export const deleteWebhookEndpoint = defineMutation({
  key: ['admin', 'webhooks', 'delete'],
  run: async (input: In<{ clientId: ApiClientId; endpointId: WebhookEndpointId }>, { idempotencyKey }) => {
    await backend.apiClients.deleteWebhookEndpoint(
      { params: { clientId: input.clientId, endpointId: input.endpointId } },
      guarded(idempotencyKey, input),
    );
  },
  optimistic: (client, input) =>
    optimisticUpdate<WebhookEndpoint[]>(client, w9Keys.endpoints(input.clientId), (list) =>
      list?.filter((endpoint) => endpoint.id !== input.endpointId),
    ),
  invalidate: (input) => [w9Keys.endpoints(input.clientId)],
});

export const rotateWebhookSecret = defineMutation({
  key: ['admin', 'webhooks', 'rotate'],
  run: async (input: In<{ clientId: ApiClientId; endpointId: WebhookEndpointId }>, { idempotencyKey }) =>
    await backend.apiClients.rotateWebhookSecret(
      { params: { clientId: input.clientId, endpointId: input.endpointId } },
      guarded(idempotencyKey, input),
    ),
  scope: null,
});

export const testWebhookEndpoint = defineMutation({
  key: ['admin', 'webhooks', 'test'],
  run: async (
    input: In<{ clientId: ApiClientId; endpointId: WebhookEndpointId; eventId: EventId }>,
    { idempotencyKey },
  ) =>
    await backend.apiClients.testWebhookEndpoint(
      { params: { clientId: input.clientId, endpointId: input.endpointId }, body: { eventId: input.eventId } },
      guarded(idempotencyKey, input),
    ),
  onSuccess: (client, delivery, input) => {
    client.setQueryData<WebhookDelivery[]>(w9Keys.deliveries(input.clientId, input.endpointId), (list) =>
      list === undefined ? undefined : [delivery, ...list.filter((item) => item.id !== delivery.id)],
    );
  },
  invalidate: (input) => [w9Keys.deliveries(input.clientId, input.endpointId)],
  scope: null,
});

// The organization ----------------------------------------------------------------------------------------------------

export const updateOrganization = defineMutation({
  key: ['admin', 'organization', 'update'],
  run: async (input: In<{ organization: z.input<typeof OrganizationInput> }>, { idempotencyKey }) =>
    await backend.organization.update({ body: input.organization }, guarded(idempotencyKey, input)),
  optimistic: (client, input) =>
    optimisticUpdate(client, w9Keys.organization(), () => strictOrganization(input.organization)),
  onSuccess: (client, organization) => {
    client.setQueryData(w9Keys.organization(), organization);
  },
});

/** The optimistic organization: what was sent, as the API will keep it (or the old one if it doesn't parse). */
function strictOrganization(value: z.input<typeof OrganizationInput>): z.output<typeof OrganizationSchema> | undefined {
  const parsed = OrganizationSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
