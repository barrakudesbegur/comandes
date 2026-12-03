import { type ApiClientId, type EventId, isId, type WebhookEventType } from '@comandes/domain';

import { forgetCachedClients } from '../../auth/caller.ts';
import { hashToken, newId, randomBytes, token } from '../../auth/crypto.ts';
import { issueProofKey } from '../../auth/customer-proofs.ts';
import {
  type ApiClientRecord,
  deleteWebhookEndpoint,
  getApiClient,
  getWebhookEndpoint,
  insertApiClient,
  insertWebhookEndpoint,
  listApiClients,
  listWebhookEndpoints,
  updateApiClient,
  updateWebhookEndpoint,
  type WebhookEndpointRecord,
} from '../../db/api-clients.ts';
import { audit, type AuditRecord, listAudit } from '../../db/audit.ts';
import {
  addPurchasePrice,
  createCategory,
  deleteCategory,
  getCategory,
  getProduct,
  listCategories,
  listProducts,
  listPurchasePrices,
  saveProduct,
  setProductArchived,
  updateCategory,
} from '../../db/catalog.ts';
import { revokeMemberSessions } from '../../db/devices.ts';
import { getEvent } from '../../db/events.ts';
import {
  createInvitation,
  createMember,
  endInvitation,
  getInvitation,
  getMember,
  getMemberByEmail,
  type InvitationRecord,
  listInvitations,
  listMembers,
  managedEventIds,
  type MemberRecord,
  memberKindForEmail,
  stillInvited,
  updateMember,
} from '../../db/members.ts';
import { catalogToEvents } from '../../features/menu/catalog-to-events.ts';
import { forgetCachedOrigins } from '../../http/cors.ts';
import { ApiProblem } from '../../http/problem.ts';
import { accessList } from '../../integrations/access-sync.ts';
import { sealWebhookSecret } from '../../integrations/webhooks/secrets.ts';
import { queryRoom } from '../../room/stub.ts';
import { type ApiContext, auditActor, authorizeMember, nowIso, once, requireMember } from '../context.ts';
import { os } from '../orpc.ts';
import { disconnectEverywhere } from './auth.ts';

/** Members, invitations, the catalog, API clients and the audit log: what spans events (D1). Admins, mostly. */

function memberView(member: MemberRecord) {
  return {
    id: member.id,
    email: member.email,
    name: member.name,
    shortName: member.shortName,
    kind: member.kind,
    admin: member.admin,
    status: member.status,
    hasPin: member.pinHash !== undefined,
    pinLocked: member.pinLocked,
    createdAt: member.createdAt,
    ...(member.lastSignInAt === undefined ? {} : { lastSeenAt: member.lastSignInAt }),
    ...(member.avatarUrl === undefined ? {} : { avatarUrl: member.avatarUrl }),
  };
}

// Members ---------------------------------------------------------------------------------------------------------

export const listMembersProcedure = os.members.list.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'member.manage');
  const page = await listMembers(ctx.env.DB, {
    limit: input.query.limit,
    ...(input.query.status === undefined ? {} : { status: input.query.status }),
    ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
  });
  return {
    items: page.items.map(memberView),
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  };
});

export const createMemberProcedure = os.members.create.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'member.manage');
  const { body } = input;
  return once(
    ctx,
    'createMember',
    body,
    async () => {
      if (memberKindForEmail(body.email) !== 'barrakudes') {
        throw new ApiProblem('validation', {
          issues: [{ path: ['email'], message: 'External members come through invitations' }],
        });
      }
      if ((await getMemberByEmail(ctx.env.DB, body.email)) !== undefined) {
        throw new ApiProblem('conflict', {}, 'That member exists.');
      }
      const member = await createMember(
        ctx.env.DB,
        { email: body.email, name: body.name, shortName: body.shortName, admin: body.admin ?? false },
        nowIso(ctx),
      );
      await audit(
        ctx.env.DB,
        {
          action: 'member.manage',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'member', id: member.id },
          after: memberView(member),
        },
        nowIso(ctx),
      );
      return memberView(member);
    },
    { required: true },
  );
});

export const getMemberProcedure = os.members.get.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'member.manage');
  const member = await getMember(ctx.env.DB, input.params.memberId);
  if (member === undefined) throw new ApiProblem('notFound');
  return memberView(member);
});

export const updateMemberProcedure = os.members.update.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'member.manage', { targetId: input.params.memberId });
  const { memberId } = input.params;
  return once(ctx, 'updateMember', { memberId, body: input.body }, async () => {
    const before = await getMember(ctx.env.DB, memberId);
    if (before === undefined) throw new ApiProblem('notFound');
    const now = nowIso(ctx);
    await updateMember(ctx.env.DB, memberId, input.body, now);
    if (input.body.status === 'disabled' && before.status !== 'disabled') {
      const ended = await revokeMemberSessions(ctx.env.DB, memberId, 'memberDisabled', now);
      ctx.waitUntil(Promise.all(ended.map((sessionId) => disconnectEverywhere(ctx.env, { sessionId }))));
    }
    const after = await getMember(ctx.env.DB, memberId);
    if (after === undefined) throw new ApiProblem('notFound');
    await audit(
      ctx.env.DB,
      {
        action: 'member.manage',
        actor: auditActor(who),
        requestId: ctx.requestId,
        target: { kind: 'member', id: memberId },
        before: memberView(before),
        after: memberView(after),
      },
      now,
    );
    return memberView(after);
  });
});

// Invitations ---------------------------------------------------------------------------------------------------

function invitationView(invitation: InvitationRecord) {
  return {
    id: invitation.id,
    email: invitation.email,
    invitedBy: invitation.invitedBy,
    access: invitation.permanent
      ? { kind: 'permanent' as const }
      : { kind: 'events' as const, eventIds: invitation.eventIds },
    status: invitation.status,
    createdAt: invitation.createdAt,
    ...(invitation.acceptedAt === undefined ? {} : { acceptedAt: invitation.acceptedAt }),
    ...(invitation.memberId === undefined ? {} : { memberId: invitation.memberId }),
  };
}

/** Admins may do anything with invitations; a manager only with the events they manage. */
async function authorizeInvitation(ctx: ApiContext, eventIds: readonly EventId[] | 'permanent') {
  if (eventIds === 'permanent' || eventIds.length === 0) return authorizeMember(ctx, 'invitation.createAny');
  let last;
  for (const eventId of eventIds) last = await authorizeMember(ctx, 'invitation.createForEvent', { eventId });
  if (last === undefined) throw new ApiProblem('forbidden');
  return last;
}

export const listInvitationsProcedure = os.invitations.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.query;
  if (eventId === undefined) await authorizeMember(ctx, 'invitation.createAny');
  else {
    await authorizeMember(ctx, 'roster.read', { eventId }).then(async (who) => {
      if (!who.access.admin && !(await managedEventIds(ctx.env.DB, who.actor.member.id)).has(eventId)) {
        throw new ApiProblem('forbidden');
      }
    });
  }
  const page = await listInvitations(ctx.env.DB, {
    limit: input.query.limit,
    ...(eventId === undefined ? {} : { eventId }),
    ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
  });
  return {
    items: page.items.map(invitationView),
    ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
  };
});

export const createInvitationProcedure = os.invitations.create.handler(async ({ context: ctx, input }) => {
  const { body } = input;
  const who = await authorizeInvitation(ctx, body.access.kind === 'permanent' ? 'permanent' : body.access.eventIds);
  return once(
    ctx,
    'createInvitation',
    body,
    async () => {
      if (memberKindForEmail(body.email) === 'barrakudes') {
        throw new ApiProblem('conflict', {}, 'Barrakudes accounts sign in without an invitation.');
      }
      for (const eventId of body.access.kind === 'events' ? body.access.eventIds : []) {
        if ((await getEvent(ctx.env.DB, eventId)) === undefined) {
          throw new ApiProblem('notFound', {}, `No event ${eventId}.`);
        }
      }
      const invitation = await createInvitation(
        ctx.env.DB,
        {
          email: body.email,
          ...(body.name === undefined ? {} : { name: body.name }),
          invitedBy: who.authorized.memberId,
          eventIds: body.access.kind === 'events' ? body.access.eventIds : [],
          permanent: body.access.kind === 'permanent',
        },
        nowIso(ctx),
      );
      ctx.waitUntil(accessList(ctx.env).add(invitation.email));
      await audit(
        ctx.env.DB,
        {
          action: body.access.kind === 'permanent' ? 'invitation.createAny' : 'invitation.createForEvent',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'invitation', id: invitation.id },
        },
        nowIso(ctx),
      );
      return invitationView(invitation);
    },
    { required: true },
  );
});

export const revokeInvitationProcedure = os.invitations.revoke.handler(async ({ context: ctx, input }) => {
  const invitation = await getInvitation(ctx.env.DB, input.params.invitationId);
  if (invitation === undefined) throw new ApiProblem('notFound');
  const who = await authorizeInvitation(ctx, invitation.permanent ? 'permanent' : invitation.eventIds);
  await endInvitation(ctx.env.DB, invitation.id, 'revoked', who.authorized.memberId, nowIso(ctx));
  if (!(await stillInvited(ctx.env.DB, invitation.email))) ctx.waitUntil(accessList(ctx.env).remove(invitation.email));
  await audit(
    ctx.env.DB,
    {
      action: 'invitation.revoke',
      actor: auditActor(who),
      requestId: ctx.requestId,
      target: { kind: 'invitation', id: invitation.id },
    },
    nowIso(ctx),
  );
  const after = await getInvitation(ctx.env.DB, invitation.id);
  if (after === undefined) throw new ApiProblem('notFound');
  return invitationView(after);
});

// Catalog --------------------------------------------------------------------------------------------------------

/** Products are read by admins and by the managers of any event («Afegir del catàleg»). */
async function requireCatalogReader(ctx: ApiContext): Promise<void> {
  const actor = await requireMember(ctx);
  if (actor.member.admin) return;
  if ((await managedEventIds(ctx.env.DB, actor.member.id)).size > 0) return;
  throw new ApiProblem('forbidden', { action: 'menu.edit' });
}

export const listCategoriesProcedure = os.catalog.listCategories.handler(async ({ context: ctx }) => {
  await requireMember(ctx, { requireActing: false });
  return { categories: await listCategories(ctx.env.DB, ctx.config.publicOrigin) };
});

export const createCategoryProcedure = os.catalog.createCategory.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'catalog.edit');
  return once(
    ctx,
    'createCategory',
    input.body,
    async () => {
      const id = await createCategory(ctx.env.DB, input.body, nowIso(ctx));
      const category = await getCategory(ctx.env.DB, id, ctx.config.publicOrigin);
      if (category === undefined) throw new ApiProblem('internal');
      await audit(
        ctx.env.DB,
        {
          action: 'catalog.edit',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'category', id },
          after: category,
        },
        nowIso(ctx),
      );
      return category;
    },
    { required: true },
  );
});

export const updateCategoryProcedure = os.catalog.updateCategory.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'catalog.edit');
  const { categoryId } = input.params;
  return once(ctx, 'updateCategory', { categoryId, body: input.body }, async () => {
    const changed = await updateCategory(ctx.env.DB, categoryId, input.body, nowIso(ctx));
    if (!changed) throw new ApiProblem('notFound');
    const category = await getCategory(ctx.env.DB, categoryId, ctx.config.publicOrigin);
    if (category === undefined) throw new ApiProblem('notFound');
    await audit(
      ctx.env.DB,
      {
        action: 'catalog.edit',
        actor: auditActor(who),
        requestId: ctx.requestId,
        target: { kind: 'category', id: categoryId },
        after: category,
      },
      nowIso(ctx),
    );
    // The menus' copies follow at every event that isn't closed (follow-catalog.ts › Categories).
    await catalogToEvents(ctx.env, { categories: [category] }, ctx.requestId);
    return category;
  });
});

export const deleteCategoryProcedure = os.catalog.deleteCategory.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'catalog.edit');
  const outcome = await deleteCategory(ctx.env.DB, input.params.categoryId);
  if (outcome === 'notFound') throw new ApiProblem('notFound');
  if (outcome === 'inUse') throw new ApiProblem('conflict', {}, 'Products are still in that category.');
  await audit(
    ctx.env.DB,
    {
      action: 'catalog.edit',
      actor: auditActor(who),
      requestId: ctx.requestId,
      target: { kind: 'category', id: input.params.categoryId },
      reason: 'deleted',
    },
    nowIso(ctx),
  );
});

export const listProductsProcedure = os.catalog.listProducts.handler(async ({ context: ctx, input }) => {
  await requireCatalogReader(ctx);
  const page = await listProducts(
    ctx.env.DB,
    {
      limit: input.query.limit,
      ...(input.query.archived === undefined ? {} : { archived: input.query.archived }),
      ...(input.query.categoryId === undefined ? {} : { categoryId: input.query.categoryId }),
      ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
    },
    ctx.config.publicOrigin,
  );
  return page;
});

export const getProductProcedure = os.catalog.getProduct.handler(async ({ context: ctx, input }) => {
  await requireCatalogReader(ctx);
  const product = await getProduct(ctx.env.DB, input.params.productId, ctx.config.publicOrigin);
  if (product === undefined) throw new ApiProblem('notFound');
  return product;
});

async function writeProduct(
  ctx: ApiContext,
  operation: string,
  body: Parameters<typeof saveProduct>[1],
  productId?: Parameters<typeof getProduct>[1],
) {
  const who = await authorizeMember(ctx, 'catalog.edit');
  return once(
    ctx,
    operation,
    { productId, body },
    async () => {
      if ((await getCategory(ctx.env.DB, body.categoryId, ctx.config.publicOrigin)) === undefined) {
        throw new ApiProblem('validation', { issues: [{ path: ['categoryId'], message: 'No such category' }] });
      }
      if (productId !== undefined && (await getProduct(ctx.env.DB, productId, ctx.config.publicOrigin)) === undefined) {
        throw new ApiProblem('notFound');
      }
      const id = await saveProduct(ctx.env.DB, body, nowIso(ctx), productId);
      const product = await getProduct(ctx.env.DB, id, ctx.config.publicOrigin);
      if (product === undefined) throw new ApiProblem('internal');
      await audit(
        ctx.env.DB,
        {
          action: 'catalog.edit',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'product', id },
          after: { name: product.name },
        },
        nowIso(ctx),
      );
      // What the catalog owns flows into the product's entries at every event that isn't closed (a new product has none).
      if (productId !== undefined) await catalogToEvents(ctx.env, { products: [product] }, ctx.requestId);
      return product;
    },
    { required: productId === undefined },
  );
}

export const createProductProcedure = os.catalog.createProduct.handler(({ context: ctx, input }) =>
  writeProduct(ctx, 'createProduct', input.body),
);

export const replaceProductProcedure = os.catalog.replaceProduct.handler(({ context: ctx, input }) =>
  writeProduct(ctx, 'replaceProduct', input.body, input.params.productId),
);

export const updateProductProcedure = os.catalog.updateProduct.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'catalog.edit');
  const { productId } = input.params;
  if (!(await setProductArchived(ctx.env.DB, productId, input.body, nowIso(ctx)))) throw new ApiProblem('notFound');
  const product = await getProduct(ctx.env.DB, productId, ctx.config.publicOrigin);
  if (product === undefined) throw new ApiProblem('notFound');
  await audit(
    ctx.env.DB,
    {
      action: 'catalog.edit',
      actor: auditActor(who),
      requestId: ctx.requestId,
      target: { kind: 'product', id: productId },
      after: input.body,
    },
    nowIso(ctx),
  );
  return product;
});

export const listPurchasePricesProcedure = os.catalog.listPurchasePrices.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'catalog.edit');
  const items = await listPurchasePrices(ctx.env.DB, input.params.productId);
  return { items: items.map(({ id, amountCents, from, setBy }) => ({ id, amountCents, from, setBy })) };
});

export const addPurchasePriceProcedure = os.catalog.addPurchasePrice.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'catalog.edit');
  const { productId } = input.params;
  return once(
    ctx,
    'addPurchasePrice',
    { productId, body: input.body },
    async () => {
      if ((await getProduct(ctx.env.DB, productId, ctx.config.publicOrigin)) === undefined) {
        throw new ApiProblem('notFound');
      }
      const price = await addPurchasePrice(
        ctx.env.DB,
        {
          productId,
          amountCents: input.body.amountCents,
          from: input.body.from ?? nowIso(ctx),
          setBy: who.authorized.memberId,
        },
        nowIso(ctx),
      );
      await audit(
        ctx.env.DB,
        {
          action: 'catalog.edit',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'product', id: productId },
          after: { purchasePriceCents: price.amountCents },
        },
        nowIso(ctx),
      );
      return { id: price.id, amountCents: price.amountCents, from: price.from, setBy: price.setBy };
    },
    { required: true },
  );
});

// API clients ------------------------------------------------------------------------------------------------------

function clientView(client: ApiClientRecord) {
  if (client.publishableKey === undefined) throw new ApiProblem('internal');
  return {
    id: client.id,
    name: client.name,
    publishableKey: client.publishableKey,
    ...(client.secretKeyHint === undefined ? {} : { secretKeyHint: client.secretKeyHint }),
    allowedOrigins: client.allowedOrigins,
    scopes: client.scopes,
    createdAt: client.createdAt,
  };
}

function endpointView(endpoint: WebhookEndpointRecord) {
  return {
    id: endpoint.id,
    clientId: endpoint.apiClientId,
    url: endpoint.url,
    eventTypes: endpoint.eventTypes,
    enabled: endpoint.status === 'active',
    createdAt: endpoint.createdAt,
  };
}

async function requireClient(ctx: ApiContext, id: ApiClientId): Promise<ApiClientRecord> {
  const client = await getApiClient(ctx.env.DB, id);
  if (client === undefined) throw new ApiProblem('notFound');
  return client;
}

/** Makes a client's keys: the publishable key as is, the secret key as its hash plus a 4-character hint. */
export async function newKeys(pepper: string) {
  const publishableKey = token('publishableKey');
  const secretKey = token('secretKey');
  return {
    publishableKey,
    secretKey,
    secretKeyHash: await hashToken(pepper, secretKey),
    secretKeyHint: secretKey.slice(-4),
  };
}

/** A Standard Webhooks signing secret: `whsec_` and the base64 of 24 random bytes. */
export function newWebhookSecret(): string {
  return `whsec_${btoa(String.fromCharCode(...randomBytes(24)))}`;
}

/** How long a rotated-out signing secret still signs deliveries, so receivers can switch without missing any. */
const PREVIOUS_SECRET_TTL_MS = 24 * 60 * 60 * 1000;

/** A new webhook endpoint for the client, its signing secret sealed in D1: `signingSecret` is shown this once. */
export async function createWebhookEndpointWithSecret(
  db: D1Database,
  pepper: string,
  input: {
    readonly apiClientId: ApiClientId;
    readonly url: string;
    readonly eventTypes: readonly WebhookEventType[];
    readonly enabled?: boolean;
  },
  now: string,
): Promise<{ readonly endpoint: WebhookEndpointRecord; readonly signingSecret: string }> {
  const signingSecret = newWebhookSecret();
  const id = newId('webhookEndpoint');
  const endpoint = await insertWebhookEndpoint(
    db,
    { id, ...input, secret: await sealWebhookSecret(pepper, id, signingSecret) },
    now,
  );
  return { endpoint, signingSecret };
}

/** A new signing secret for the endpoint, sealed; the old one also signs for 24 h. The new one is shown this once. */
export async function rotateWebhookEndpointSecret(
  db: D1Database,
  pepper: string,
  endpoint: WebhookEndpointRecord,
  now: Date,
): Promise<string> {
  const signingSecret = newWebhookSecret();
  await updateWebhookEndpoint(
    db,
    endpoint.id,
    {
      secret: await sealWebhookSecret(pepper, endpoint.id, signingSecret),
      // As stored: sealed, or clear for an endpoint made before secrets were sealed.
      previousSecret: endpoint.secret,
      previousSecretExpiresAt: new Date(now.getTime() + PREVIOUS_SECRET_TTL_MS).toISOString(),
    },
    now.toISOString(),
  );
  return signingSecret;
}

export const listApiClientsProcedure = os.apiClients.list.handler(async ({ context: ctx }) => {
  await authorizeMember(ctx, 'apiClient.manage');
  return { items: (await listApiClients(ctx.env.DB)).map(clientView) };
});

export const createApiClientProcedure = os.apiClients.create.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'apiClient.manage');
  return once(
    ctx,
    'createApiClient',
    input.body,
    async () => {
      const keys = await newKeys(ctx.config.sessionPepper);
      const client = await insertApiClient(
        ctx.env.DB,
        {
          name: input.body.name,
          publishableKey: keys.publishableKey,
          secretKeyHash: keys.secretKeyHash,
          secretKeyHint: keys.secretKeyHint,
          allowedOrigins: input.body.allowedOrigins,
          scopes: input.body.scopes,
          usesComandesPush: false,
          createdBy: who.authorized.memberId,
        },
        nowIso(ctx),
      );
      const proofKey = await issueProofKey(ctx.env.DB, ctx.config.sessionPepper, client.id);
      forgetCachedOrigins();
      await audit(
        ctx.env.DB,
        {
          action: 'apiClient.manage',
          actor: auditActor(who),
          requestId: ctx.requestId,
          target: { kind: 'apiClient', id: client.id },
          after: clientView(client),
        },
        nowIso(ctx),
      );
      return { client: clientView(client), secretKey: keys.secretKey, proofKey };
    },
    { required: true },
  );
});

export const getApiClientProcedure = os.apiClients.get.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'apiClient.manage');
  return clientView(await requireClient(ctx, input.params.clientId));
});

export const updateApiClientProcedure = os.apiClients.update.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'apiClient.manage');
  const before = await requireClient(ctx, input.params.clientId);
  await updateApiClient(ctx.env.DB, before.id, input.body, nowIso(ctx));
  forgetCachedClients();
  forgetCachedOrigins();
  const after = await requireClient(ctx, before.id);
  await audit(
    ctx.env.DB,
    {
      action: 'apiClient.manage',
      actor: auditActor(who),
      requestId: ctx.requestId,
      target: { kind: 'apiClient', id: before.id },
      before: clientView(before),
      after: clientView(after),
    },
    nowIso(ctx),
  );
  return clientView(after);
});

export const rotateKeysProcedure = os.apiClients.rotateKeys.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'apiClient.manage');
  const client = await requireClient(ctx, input.params.clientId);
  const keys = await newKeys(ctx.config.sessionPepper);
  const which = new Set(input.body.keys);
  const proofKey = which.has('proof')
    ? await issueProofKey(ctx.env.DB, ctx.config.sessionPepper, client.id)
    : undefined;
  await updateApiClient(
    ctx.env.DB,
    client.id,
    {
      ...(which.has('publishable') ? { publishableKey: keys.publishableKey } : {}),
      ...(which.has('secret') ? { secretKeyHash: keys.secretKeyHash, secretKeyHint: keys.secretKeyHint } : {}),
    },
    nowIso(ctx),
  );
  forgetCachedClients();
  await audit(
    ctx.env.DB,
    {
      action: 'apiClient.manage',
      actor: auditActor(who),
      requestId: ctx.requestId,
      target: { kind: 'apiClient', id: client.id },
      reason: `rotated ${[...which].join(', ')}`,
    },
    nowIso(ctx),
  );
  return {
    client: clientView(await requireClient(ctx, client.id)),
    ...(which.has('secret') ? { secretKey: keys.secretKey } : {}),
    ...(proofKey === undefined ? {} : { proofKey }),
  };
});

export const listWebhookEndpointsProcedure = os.apiClients.listWebhookEndpoints.handler(
  async ({ context: ctx, input }) => {
    await authorizeMember(ctx, 'apiClient.manage');
    const client = await requireClient(ctx, input.params.clientId);
    return { items: (await listWebhookEndpoints(ctx.env.DB, client.id)).map(endpointView) };
  },
);

export const createWebhookEndpointProcedure = os.apiClients.createWebhookEndpoint.handler(
  async ({ context: ctx, input }) => {
    const who = await authorizeMember(ctx, 'apiClient.manage');
    const client = await requireClient(ctx, input.params.clientId);
    return once(
      ctx,
      'createWebhookEndpoint',
      { clientId: client.id, body: input.body },
      async () => {
        const { endpoint, signingSecret } = await createWebhookEndpointWithSecret(
          ctx.env.DB,
          ctx.config.sessionPepper,
          {
            apiClientId: client.id,
            url: input.body.url,
            eventTypes: input.body.eventTypes,
            ...(input.body.enabled === undefined ? {} : { enabled: input.body.enabled }),
          },
          nowIso(ctx),
        );
        await audit(
          ctx.env.DB,
          {
            action: 'apiClient.manage',
            actor: auditActor(who),
            requestId: ctx.requestId,
            target: { kind: 'webhookEndpoint', id: endpoint.id },
            after: endpointView(endpoint),
          },
          nowIso(ctx),
        );
        return { endpoint: endpointView(endpoint), signingSecret };
      },
      { required: true },
    );
  },
);

async function requireEndpoint(
  ctx: ApiContext,
  clientId: ApiClientId,
  endpointId: string,
): Promise<WebhookEndpointRecord> {
  const endpoint = await getWebhookEndpoint(ctx.env.DB, clientId, endpointId);
  if (endpoint === undefined) throw new ApiProblem('notFound');
  return endpoint;
}

export const updateWebhookEndpointProcedure = os.apiClients.updateWebhookEndpoint.handler(
  async ({ context: ctx, input }) => {
    const who = await authorizeMember(ctx, 'apiClient.manage');
    const { clientId, endpointId } = input.params;
    await requireEndpoint(ctx, clientId, endpointId);
    await updateWebhookEndpoint(ctx.env.DB, endpointId, input.body, nowIso(ctx));
    const after = await requireEndpoint(ctx, clientId, endpointId);
    await audit(
      ctx.env.DB,
      {
        action: 'apiClient.manage',
        actor: auditActor(who),
        requestId: ctx.requestId,
        target: { kind: 'webhookEndpoint', id: endpointId },
        after: endpointView(after),
      },
      nowIso(ctx),
    );
    return endpointView(after);
  },
);

export const deleteWebhookEndpointProcedure = os.apiClients.deleteWebhookEndpoint.handler(
  async ({ context: ctx, input }) => {
    const who = await authorizeMember(ctx, 'apiClient.manage');
    const { clientId, endpointId } = input.params;
    await requireEndpoint(ctx, clientId, endpointId);
    await deleteWebhookEndpoint(ctx.env.DB, endpointId);
    await audit(
      ctx.env.DB,
      {
        action: 'apiClient.manage',
        actor: auditActor(who),
        requestId: ctx.requestId,
        target: { kind: 'webhookEndpoint', id: endpointId },
        reason: 'deleted',
      },
      nowIso(ctx),
    );
  },
);

export const rotateWebhookSecretProcedure = os.apiClients.rotateWebhookSecret.handler(
  async ({ context: ctx, input }) => {
    const who = await authorizeMember(ctx, 'apiClient.manage');
    const { clientId, endpointId } = input.params;
    const endpoint = await requireEndpoint(ctx, clientId, endpointId);
    // For 24 h deliveries are signed with both secrets, so receivers can switch without missing any.
    const signingSecret = await rotateWebhookEndpointSecret(ctx.env.DB, ctx.config.sessionPepper, endpoint, ctx.now);
    await audit(
      ctx.env.DB,
      {
        action: 'apiClient.manage',
        actor: auditActor(who),
        requestId: ctx.requestId,
        target: { kind: 'webhookEndpoint', id: endpointId },
        reason: 'rotated secret',
      },
      nowIso(ctx),
    );
    return { endpoint: endpointView(await requireEndpoint(ctx, clientId, endpointId)), signingSecret };
  },
);

// Audit -------------------------------------------------------------------------------------------------------------

function auditView(record: AuditRecord) {
  const requestIdCandidate = record.requestId ?? `req_${record.id.slice(4)}`;
  if (!isId('request', requestIdCandidate)) throw new ApiProblem('internal');
  const actor = (() => {
    const id = record.actor.id;
    switch (record.actor.kind) {
      case 'member':
        if (!isId('member', id)) return { kind: 'system' as const };
        return { kind: 'member' as const, memberId: id, identification: record.actor.identification ?? 'session' };
      case 'customer':
        return isId('customer', id) ? { kind: 'customer' as const, customerId: id } : { kind: 'system' as const };
      case 'apiClient':
        return isId('apiClient', id) ? { kind: 'apiClient' as const, apiClientId: id } : { kind: 'system' as const };
      case 'system':
        return { kind: 'system' as const };
    }
  })();
  const snapshot = (value: unknown) =>
    typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value } : undefined;
  const before = snapshot(record.before);
  const after = snapshot(record.after);
  return {
    id: record.id,
    at: record.at,
    action: record.action,
    outcome: record.outcome,
    actor,
    ...(record.approverId !== undefined && isId('member', record.approverId) ? { approverId: record.approverId } : {}),
    ...(record.target === undefined ? {} : { target: record.target }),
    ...(before === undefined ? {} : { before }),
    ...(after === undefined ? {} : { after }),
    ...(record.reason === undefined ? {} : { reason: record.reason }),
    ...(record.eventId === undefined ? {} : { eventId: record.eventId }),
    ...(record.deviceId !== undefined && isId('device', record.deviceId) ? { deviceId: record.deviceId } : {}),
    requestId: requestIdCandidate,
  };
}

export const listAuditProcedure = os.audit.list.handler(async ({ context: ctx, input }) => {
  await authorizeMember(ctx, 'audit.read');
  const { eventId, memberId, action, cursor, limit } = input.query;
  const fromD1 = await listAudit(ctx.env.DB, {
    limit,
    ...(eventId === undefined ? {} : { eventId }),
    ...(memberId === undefined ? {} : { memberId }),
    ...(cursor === undefined ? {} : { cursor }),
  });
  let items = fromD1.items.map(auditView);
  if (eventId !== undefined) {
    const fromRoom = await queryRoom(
      ctx.env,
      eventId,
      'log.audit',
      { limit, ...(memberId === undefined ? {} : { memberId }), ...(cursor === undefined ? {} : { cursor }) },
      { kind: 'system' },
    ).catch(() => []);
    items = [...items, ...fromRoom];
  }
  items = items
    .filter((item) => action === undefined || item.action === action)
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, limit);
  const last = items.at(-1);
  return items.length === limit && last !== undefined ? { items, nextCursor: last.id } : { items };
});

export const PROCEDURES = {
  members: {
    list: listMembersProcedure,
    create: createMemberProcedure,
    get: getMemberProcedure,
    update: updateMemberProcedure,
  },
  invitations: { list: listInvitationsProcedure, create: createInvitationProcedure, revoke: revokeInvitationProcedure },
  catalog: {
    listCategories: listCategoriesProcedure,
    createCategory: createCategoryProcedure,
    updateCategory: updateCategoryProcedure,
    deleteCategory: deleteCategoryProcedure,
    listProducts: listProductsProcedure,
    createProduct: createProductProcedure,
    getProduct: getProductProcedure,
    replaceProduct: replaceProductProcedure,
    updateProduct: updateProductProcedure,
    listPurchasePrices: listPurchasePricesProcedure,
    addPurchasePrice: addPurchasePriceProcedure,
  },
  apiClients: {
    list: listApiClientsProcedure,
    create: createApiClientProcedure,
    get: getApiClientProcedure,
    update: updateApiClientProcedure,
    rotateKeys: rotateKeysProcedure,
    listWebhookEndpoints: listWebhookEndpointsProcedure,
    createWebhookEndpoint: createWebhookEndpointProcedure,
    updateWebhookEndpoint: updateWebhookEndpointProcedure,
    deleteWebhookEndpoint: deleteWebhookEndpointProcedure,
    rotateWebhookSecret: rotateWebhookSecretProcedure,
  },
  audit: { list: listAuditProcedure },
};
