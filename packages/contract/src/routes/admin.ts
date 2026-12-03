import { z } from 'zod';

import { operation } from '../base.ts';
import { idempotencyHeaders, memberHeaders, page, pageQuery } from '../http.ts';
import { EventId, MemberId } from '../primitives.ts';
import {
  ApiClient,
  ApiClientInput,
  ApiClientPatch,
  ApiClientWithSecret,
  AuditEntry,
  CategoryInput,
  Product,
  ProductInput,
  ProductPatch,
  PurchasePrice,
  PurchasePriceInput,
  RotateKeysInput,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEndpointInput,
  WebhookEndpointWithSecret,
} from '../resources/admin.ts';
import { Invitation, InvitationInput, Member, MemberInput, MemberPatch } from '../resources/member.ts';
import { Category } from '../resources/menu.ts';
import {
  categoryParams,
  clientParams,
  endpointParams,
  invitationParams,
  memberParams,
  productParams,
} from './params.ts';

/** What spans events: members, invitations, the catalog, API clients and the audit log. Admins, unless marked. */

const headers = z.object(memberHeaders);
const creating = z.object({ ...idempotencyHeaders, ...memberHeaders });
const ADMIN_PROBLEMS = ['approvalRequired'] as const;

function admin<const C extends readonly Parameters<typeof operation>[0]['problems'][number][]>(
  options: Omit<Parameters<typeof operation<C>>[0], 'auth' | 'access'>,
) {
  return operation({ ...options, auth: ['member'], access: 'admin' });
}

// Members ------------------------------------------------------------------------------------------------------------

export const listMembers = admin({
  method: 'GET',
  path: '/members',
  operationId: 'listMembers',
  summary: 'List members',
  tag: 'Members',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ query: z.object({ status: Member.shape.status.exactOptional(), ...pageQuery }) }))
  .output(page(Member));

export const createMember = admin({
  method: 'POST',
  path: '/members',
  operationId: 'createMember',
  summary: 'Add a member',
  description: 'For an @barrakudesbegur.org account. External members come in through invitations.',
  tag: 'Members',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'conflict', 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: creating, body: MemberInput }))
  .output(Member);

export const getMember = admin({
  method: 'GET',
  path: '/members/{memberId}',
  operationId: 'getMember',
  summary: 'Get a member',
  tag: 'Members',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: memberParams }))
  .output(Member);

export const updateMember = admin({
  method: 'PATCH',
  path: '/members/{memberId}',
  operationId: 'updateMember',
  summary: 'Change a member',
  description: 'Rename, make admin, or disable: a disabled member’s sessions end at once.',
  tag: 'Members',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: memberParams, headers, body: MemberPatch }))
  .output(Member);

// Invitations ----------------------------------------------------------------------------------------------------------

export const listInvitations = operation({
  method: 'GET',
  path: '/invitations',
  operationId: 'listInvitations',
  summary: 'List invitations',
  description: 'Admins see all; a manager the invitations for their events.',
  tag: 'Members',
  auth: ['member'],
  access: 'manager',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ query: z.object({ eventId: EventId.exactOptional(), ...pageQuery }) }))
  .output(page(Invitation));

export const createInvitation = operation({
  method: 'POST',
  path: '/invitations',
  operationId: 'createInvitation',
  summary: 'Invite an external member',
  description:
    'For the events named (a manager may name only their own events), or permanently (admins only). Accepting it ' +
    'adds the email to the Access list, so they can sign in with a one-time code.',
  tag: 'Members',
  auth: ['member'],
  access: 'manager',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'conflict', 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: creating, body: InvitationInput }))
  .output(Invitation);

export const revokeInvitation = operation({
  method: 'POST',
  path: '/invitations/{invitationId}/revoke',
  operationId: 'revokeInvitation',
  summary: 'Revoke an invitation',
  description: 'Removes the email from the Access list and ends the member’s access to those events.',
  tag: 'Members',
  auth: ['member'],
  access: 'manager',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: invitationParams, headers }))
  .output(Invitation);

// Catalog -----------------------------------------------------------------------------------------------------------

export const listCategories = operation({
  method: 'GET',
  path: '/categories',
  operationId: 'listCategories',
  summary: 'List the catalog’s categories',
  tag: 'Catalog',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({}))
  .output(z.object({ categories: z.array(Category) }));

export const createCategory = admin({
  method: 'POST',
  path: '/categories',
  operationId: 'createCategory',
  summary: 'Add a category',
  tag: 'Catalog',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: creating, body: CategoryInput }))
  .output(Category);

export const updateCategory = admin({
  method: 'PUT',
  path: '/categories/{categoryId}',
  operationId: 'updateCategory',
  summary: 'Change a category',
  description:
    'Each menu’s copy of it (name, order, tone, icon) follows at every event that isn’t closed. Nothing is streamed: ' +
    'clients see it the next time they read the menu.',
  tag: 'Catalog',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: categoryParams, headers, body: CategoryInput }))
  .output(Category);

export const deleteCategory = admin({
  method: 'DELETE',
  path: '/categories/{categoryId}',
  operationId: 'deleteCategory',
  summary: 'Delete an empty category',
  description: 'Only when no product, archived or not, is in it (`conflict` otherwise).',
  tag: 'Catalog',
  successStatus: 204,
  problems: [...ADMIN_PROBLEMS, 'conflict'],
})
  .input(z.object({ params: categoryParams, headers }))
  .output(z.void());

export const listProducts = operation({
  method: 'GET',
  path: '/products',
  operationId: 'listProducts',
  summary: 'List the catalog’s products',
  description: 'For «Afegir del catàleg» (managers) and the catalog editor (admins). Archived ones only when asked.',
  tag: 'Catalog',
  auth: ['member'],
  access: 'manager',
  problems: [],
})
  .input(
    z.object({
      query: z.object({
        archived: z.boolean().exactOptional(),
        categoryId: Category.shape.id.exactOptional(),
        ...pageQuery,
      }),
    }),
  )
  .output(page(Product));

export const createProduct = admin({
  method: 'POST',
  path: '/products',
  operationId: 'createProduct',
  summary: 'Add a product',
  tag: 'Catalog',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: creating, body: ProductInput }))
  .output(Product);

export const getProduct = operation({
  method: 'GET',
  path: '/products/{productId}',
  operationId: 'getProduct',
  summary: 'Get a product',
  tag: 'Catalog',
  auth: ['member'],
  access: 'manager',
  problems: [],
})
  .input(z.object({ params: productParams }))
  .output(Product);

export const replaceProduct = admin({
  method: 'PUT',
  path: '/products/{productId}',
  operationId: 'replaceProduct',
  summary: 'Change a product',
  description: 'The whole product: its variants, option groups, options, combinations and illustrations.',
  tag: 'Catalog',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: productParams, headers, body: ProductInput }))
  .output(Product);

export const updateProduct = admin({
  method: 'PATCH',
  path: '/products/{productId}',
  operationId: 'updateProduct',
  summary: 'Archive a product, or move it',
  description: 'Products are archived, never deleted.',
  tag: 'Catalog',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: productParams, headers, body: ProductPatch }))
  .output(Product);

export const listPurchasePrices = admin({
  method: 'GET',
  path: '/products/{productId}/purchase-prices',
  operationId: 'listPurchasePrices',
  summary: 'List a product’s purchase prices',
  description: 'Newest first. The first is the current one.',
  tag: 'Catalog',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: productParams }))
  .output(z.object({ items: z.array(PurchasePrice) }));

export const addPurchasePrice = admin({
  method: 'POST',
  path: '/products/{productId}/purchase-prices',
  operationId: 'addPurchasePrice',
  summary: 'Record a purchase price',
  description: 'Appends to the history; earlier entries are never changed.',
  tag: 'Catalog',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ params: productParams, headers: creating, body: PurchasePriceInput }))
  .output(PurchasePrice);

// API clients ----------------------------------------------------------------------------------------------------------

export const listApiClients = admin({
  method: 'GET',
  path: '/api-clients',
  operationId: 'listApiClients',
  summary: 'List API clients',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({}))
  .output(z.object({ items: z.array(ApiClient) }));

export const createApiClient = admin({
  method: 'POST',
  path: '/api-clients',
  operationId: 'createApiClient',
  summary: 'Add an API client',
  description: 'Returns its publishable key, and its secret key and proof key this once.',
  tag: 'API clients',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: creating, body: ApiClientInput }))
  .output(ApiClientWithSecret);

export const getApiClient = admin({
  method: 'GET',
  path: '/api-clients/{clientId}',
  operationId: 'getApiClient',
  summary: 'Get an API client',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: clientParams }))
  .output(ApiClient);

export const updateApiClient = admin({
  method: 'PATCH',
  path: '/api-clients/{clientId}',
  operationId: 'updateApiClient',
  summary: 'Change an API client',
  description: 'Its name, allowed origins (CORS) and scopes.',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: clientParams, headers, body: ApiClientPatch }))
  .output(ApiClient);

export const rotateApiClientKeys = admin({
  method: 'POST',
  path: '/api-clients/{clientId}/rotate-keys',
  operationId: 'rotateApiClientKeys',
  summary: 'Replace an API client’s keys',
  description:
    'The old keys stop working at once. A new secret key or proof key is returned this once. A new proof key changes ' +
    'every customer’s `customerProof`: phones get the new one from `GET /events/{eventId}/customers/me`.',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: clientParams, headers, body: RotateKeysInput }))
  .output(ApiClientWithSecret);

export const listWebhookEndpoints = admin({
  method: 'GET',
  path: '/api-clients/{clientId}/webhook-endpoints',
  operationId: 'listWebhookEndpoints',
  summary: 'List an API client’s webhook endpoints',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: clientParams }))
  .output(z.object({ items: z.array(WebhookEndpoint) }));

export const createWebhookEndpoint = admin({
  method: 'POST',
  path: '/api-clients/{clientId}/webhook-endpoints',
  operationId: 'createWebhookEndpoint',
  summary: 'Add a webhook endpoint',
  description: 'Returns its signing secret (`whsec_…`) this once.',
  tag: 'API clients',
  successStatus: 201,
  problems: [...ADMIN_PROBLEMS, 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ params: clientParams, headers: creating, body: WebhookEndpointInput }))
  .output(WebhookEndpointWithSecret);

export const updateWebhookEndpoint = admin({
  method: 'PUT',
  path: '/api-clients/{clientId}/webhook-endpoints/{endpointId}',
  operationId: 'updateWebhookEndpoint',
  summary: 'Change a webhook endpoint',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: endpointParams, headers, body: WebhookEndpointInput }))
  .output(WebhookEndpoint);

export const deleteWebhookEndpoint = admin({
  method: 'DELETE',
  path: '/api-clients/{clientId}/webhook-endpoints/{endpointId}',
  operationId: 'deleteWebhookEndpoint',
  summary: 'Delete a webhook endpoint',
  tag: 'API clients',
  successStatus: 204,
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: endpointParams, headers }))
  .output(z.void());

export const rotateWebhookSecret = admin({
  method: 'POST',
  path: '/api-clients/{clientId}/webhook-endpoints/{endpointId}/rotate-secret',
  operationId: 'rotateWebhookSecret',
  summary: 'Replace a webhook endpoint’s signing secret',
  description: 'For 24 h deliveries are signed with both, so the receiver can switch without missing any.',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: endpointParams, headers }))
  .output(WebhookEndpointWithSecret);

export const testWebhookEndpoint = admin({
  method: 'POST',
  path: '/api-clients/{clientId}/webhook-endpoints/{endpointId}/test',
  operationId: 'testWebhookEndpoint',
  summary: 'Send a test webhook',
  description: '«Send test»: delivers a `webhook.test` message now, and returns its first attempt.',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: endpointParams, headers, body: z.object({ eventId: EventId }) }))
  .output(WebhookDelivery);

export const listWebhookDeliveries = admin({
  method: 'GET',
  path: '/api-clients/{clientId}/webhook-endpoints/{endpointId}/deliveries',
  operationId: 'listWebhookDeliveries',
  summary: 'List recent deliveries',
  description: 'Newest first, kept 7 days.',
  tag: 'API clients',
  problems: ADMIN_PROBLEMS,
})
  .input(z.object({ params: endpointParams, query: z.object(pageQuery) }))
  .output(page(WebhookDelivery));

// Audit -------------------------------------------------------------------------------------------------------------

export const listAudit = admin({
  method: 'GET',
  path: '/audit',
  operationId: 'listAudit',
  summary: 'Read the audit log',
  description: 'Newest first. Entries made on a shared device without verification have `identification: selected`.',
  tag: 'Audit',
  problems: ADMIN_PROBLEMS,
})
  .input(
    z.object({
      query: z.object({
        eventId: EventId.exactOptional(),
        memberId: MemberId.exactOptional(),
        action: z.string().max(64).exactOptional(),
        ...pageQuery,
      }),
    }),
  )
  .output(page(AuditEntry));
