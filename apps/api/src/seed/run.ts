import { z } from 'zod';

import { type CategoryId, type EventId, newTableId, parseId, type ProductId, type RequestId } from '@comandes/domain';

import { createWebhookEndpointWithSecret, newKeys, rotateWebhookEndpointSecret } from '../api/procedures/admin.ts';
import { eventDoc, organizationView } from '../api/views.ts';
import { forgetCachedClients } from '../auth/caller.ts';
import { newId, randomBytes } from '../auth/crypto.ts';
import { issueProofKey } from '../auth/customer-proofs.ts';
import {
  insertApiClient,
  listApiClients,
  listWebhookEndpoints,
  sealedProofKey,
  updateApiClient,
} from '../db/api-clients.ts';
import { createCategory, getProducts, type ProductView, saveProduct } from '../db/catalog.ts';
import { defaultSettings, type EventRecord, getEvent, getEventBySlug, insertEvent, updateEvent } from '../db/events.ts';
import { managerIds } from '../db/members.ts';
import { getOrganization, putOrganization } from '../db/organization.ts';
import { all } from '../db/sql.ts';
import type { Config } from '../env.ts';
import { ILLUSTRATION_KEY_PATTERN, ILLUSTRATION_PREFIX, illustrationFor, mediaTypeOf } from '../files/illustrations.ts';
import { forgetCachedOrigins } from '../http/cors.ts';
import { entryFromProduct } from '../room/menu-entries.ts';
import { callRoom, queryRoom } from '../room/stub.ts';
import {
  CARD_PRODUCTS,
  CATEGORIES,
  EVENTS,
  FAKE_ORGANIZATION,
  PRODUCTS,
  QUINA_CLIENT,
  QUINA_WEBHOOK,
  TABLE_LABELS,
} from './quina.ts';

/**
 * The seed (local and staging, never production): `POST /v1/internal/seed` with `Authorization: Bearer <SEED_TOKEN>`
 * and the illustrations as `{ files: { "product-cervesa.svg": "<svg…" } }` (scripts/seed.ts sends them). It's
 * idempotent: what exists (by name, slug or URL) is kept, so it can run again after a deploy. It answers what quina
 * needs (event ids, entry ids, keys, its webhook endpoint); each secret (the secret key, the proof key, the webhook
 * signing secret) only when it was just made or rotated. Proof key and signing secret are sealed in D1, as the admin
 * procedures keep them.
 */

export const SeedInput = z.object({
  files: z.record(z.string(), z.string()).default({}),
  /** Rotate the existing client's secret key and answer it (the script asks when its file has none). */
  issueSecretKey: z.boolean().default(false),
  /** Rotate quina's proof key and its webhook endpoint's signing secret, and answer them (`--rotate-quina-secrets`). */
  rotateQuinaSecrets: z.boolean().default(false),
});

const IdRow = z.object({ id: z.string(), name: z.string() });

async function byName(db: D1Database, table: 'categories' | 'products'): Promise<Map<string, string>> {
  const rows = await all(db, IdRow, `SELECT id, name FROM ${table}`);
  return new Map(rows.map((row) => [row.name, row.id]));
}

function parsed<K extends 'category' | 'product' | 'event'>(kind: K, value: string) {
  const id = parseId(kind, value);
  if (id === undefined) throw new Error(`Not a ${kind} id: ${value}`);
  return id;
}

async function syncRoom(env: Env, config: Config, event: EventRecord, requestId: RequestId): Promise<void> {
  const [managers, organization] = await Promise.all([managerIds(env.DB, event.id), getOrganization(env.DB)]);
  await callRoom(
    env,
    event.id,
    'event.configure',
    {
      eventId: event.id,
      event: eventDoc(event, managers, config),
      ...(organization === undefined ? {} : { organization: organizationView(organization) }),
    },
    { caller: { kind: 'system' }, requestId },
  );
}

export async function runSeed(env: Env, config: Config, input: z.output<typeof SeedInput>, requestId: RequestId) {
  const db = env.DB;
  const at = new Date();
  const now = at.toISOString();

  // The seller: a fake one, only if nobody filled it in.
  if ((await getOrganization(db)) === undefined) await putOrganization(db, FAKE_ORGANIZATION, undefined, now);

  // Illustrations and icons, into R2.
  let uploaded = 0;
  for (const [key, body] of Object.entries(input.files)) {
    const mediaType = mediaTypeOf(key);
    if (!ILLUSTRATION_KEY_PATTERN.test(key) || mediaType === undefined) continue;
    await env.FILES.put(`${ILLUSTRATION_PREFIX}${key}`, body, { httpMetadata: { contentType: mediaType } });
    uploaded += 1;
  }

  // The catalog.
  const categories = await byName(db, 'categories');
  const categoryIds = new Map<string, CategoryId>();
  for (const [index, category] of CATEGORIES.entries()) {
    const existing = categories.get(category.name);
    const id =
      existing === undefined
        ? await createCategory(
            db,
            {
              name: category.name,
              sortOrder: index,
              tone: category.tone,
              ...(category.icon === undefined ? {} : { iconKey: category.icon }),
            },
            now,
          )
        : parsed('category', existing);
    categoryIds.set(category.key, id);
  }
  const products = await byName(db, 'products');
  const productIds = new Map<string, ProductId>();
  for (const [index, product] of PRODUCTS.entries()) {
    const existing = products.get(product.name);
    if (existing !== undefined) {
      productIds.set(product.key, parsed('product', existing));
      continue;
    }
    const categoryId = categoryIds.get(product.category);
    if (categoryId === undefined) throw new Error(`No category ${product.category}`);
    const variants = (product.variants ?? [{ name: product.name, illustration: undefined }]).map((variant) => ({
      id: newId('variant'),
      name: variant.name,
      defaultPriceCents: product.priceCents,
      ...(variant.illustration === undefined ? {} : { illustrationKey: variant.illustration }),
    }));
    const options = (product.group?.options ?? []).map((option) => ({
      id: newId('option'),
      name: option.name,
      defaultPriceDeltaCents: option.deltaCents,
      ...(option.illustration === undefined ? {} : { illustrationKey: option.illustration }),
    }));
    const id = await saveProduct(
      db,
      {
        name: product.name,
        categoryId,
        alcohol: product.alcohol ?? false,
        sortOrder: index,
        ...(product.illustration === undefined ? {} : { illustrationKey: product.illustration }),
        variants,
        optionGroups:
          product.group === undefined
            ? []
            : [
                {
                  name: product.group.name,
                  min: product.group.min,
                  ...(product.group.max === undefined ? {} : { max: product.group.max }),
                  options,
                },
              ],
        combinations: (product.combinations ?? []).flatMap((combination) => {
          const variant = variants.find((candidate) => candidate.name === combination.variant);
          const option = options.find((candidate) => candidate.name === combination.option);
          return variant === undefined || option === undefined
            ? []
            : [{ variantId: variant.id, optionIds: [option.id], illustrationKey: combination.illustration }];
        }),
      },
      now,
    );
    productIds.set(product.key, id);
  }

  // quina's API client: the card entries' price and availability, and reading orders to catch up.
  const cardProductIds = CARD_PRODUCTS.map((key) => {
    const id = productIds.get(key);
    if (id === undefined) throw new Error(`No product ${key}`);
    return id;
  });
  let client = (await listApiClients(db)).find((candidate) => candidate.name === QUINA_CLIENT.name);
  let secretKey: string | undefined;
  if (client === undefined) {
    const keys = await newKeys(config.sessionPepper);
    client = await insertApiClient(
      db,
      {
        name: QUINA_CLIENT.name,
        publishableKey: keys.publishableKey,
        secretKeyHash: keys.secretKeyHash,
        secretKeyHint: keys.secretKeyHint,
        allowedOrigins: QUINA_CLIENT.allowedOrigins,
        scopes: [
          { kind: 'menuEntries', productIds: cardProductIds, fields: ['prices', 'availability'] },
          { kind: 'orders' },
        ],
        usesComandesPush: false,
      },
      now,
    );
    secretKey = keys.secretKey;
    forgetCachedClients();
    forgetCachedOrigins();
  } else if (input.issueSecretKey) {
    const keys = await newKeys(config.sessionPepper);
    await updateApiClient(db, client.id, { secretKeyHash: keys.secretKeyHash, secretKeyHint: keys.secretKeyHint }, now);
    secretKey = keys.secretKey;
    forgetCachedClients();
  }
  // Its proof key: made with the client (or on its first use), then only rotated when asked.
  const proofKey =
    input.rotateQuinaSecrets || (await sealedProofKey(db, client.id)) === undefined
      ? await issueProofKey(db, config.sessionPepper, client.id)
      : undefined;
  // Its webhook endpoint: one at quina's URL, kept as it is once made; its signing secret only rotated when asked.
  // Never locally: quina's URL is its production cloud, and local order traffic (tests, load runs) must not reach it.
  const local = config.environment === 'local';
  let endpoint = local
    ? undefined
    : (await listWebhookEndpoints(db, client.id)).find((candidate) => candidate.url === QUINA_WEBHOOK.url);
  let signingSecret: string | undefined;
  if (local) {
    await db
      .prepare('DELETE FROM webhook_endpoints WHERE api_client_id = ? AND url = ?')
      .bind(client.id, QUINA_WEBHOOK.url)
      .run();
  } else if (endpoint === undefined) {
    ({ endpoint, signingSecret } = await createWebhookEndpointWithSecret(
      db,
      config.sessionPepper,
      { apiClientId: client.id, url: QUINA_WEBHOOK.url, eventTypes: QUINA_WEBHOOK.eventTypes },
      now,
    ));
  } else if (input.rotateQuinaSecrets) {
    signingSecret = await rotateWebhookEndpointSecret(db, config.sessionPepper, endpoint, at);
  }

  // The events: a station, the menu, the tables; opened.
  const seededProducts = await getProducts(db, [...productIds.values()], config.publicOrigin);
  const productByKey = new Map<string, ProductView>();
  for (const product of PRODUCTS) {
    const view = seededProducts.find((candidate) => candidate.id === productIds.get(product.key));
    if (view !== undefined) productByKey.set(product.key, view);
  }
  const taken = new Set<string>();
  const tables = TABLE_LABELS.map((label, index) => {
    const id = newTableId(randomBytes, taken);
    taken.add(id);
    return {
      id,
      label,
      shape: index % 3 === 0 ? ('round' as const) : ('rect' as const),
      x: 40 + (index % 5) * 70,
      y: 60 + Math.floor(index / 5) * 70,
      width: 40,
      height: 40,
      rotation: 0,
      areaId: undefined as string | undefined,
    };
  });
  const carpa = newId('area');
  const venueMap = {
    width: 420,
    height: 320,
    tables: tables.map(({ areaId: _areaId, ...table }) => ({ ...table, areaId: carpa })),
    landmarks: [
      { id: newId('landmark'), label: 'Barra', x: 380, y: 30, icon: 'barra' },
      { id: newId('landmark'), label: 'Escenari', x: 200, y: 290 },
    ],
    areas: [{ id: carpa, label: 'Carpa', x: 20, y: 40, width: 380, height: 220 }],
    version: 1,
  };

  const events = [];
  for (const seed of EVENTS) {
    const event =
      (await getEventBySlug(db, seed.slug)) ??
      (await insertEvent(
        db,
        {
          id: newId('event'),
          slug: seed.slug,
          name: seed.name,
          startsAt: seed.startsAt,
          venueAddress: FAKE_ORGANIZATION.address,
          settings: defaultSettings(config.publicOrigin),
        },
        now,
      ));
    const eventId: EventId = event.id;
    await syncRoom(env, config, event, requestId);
    const template = await queryRoom(env, eventId, 'template.export', {}, { kind: 'system' });
    if ((template.entries ?? []).length === 0) {
      const stationId = newId('station');
      const roomCategories = CATEGORIES.flatMap((category, index) => {
        const id = categoryIds.get(category.key);
        if (id === undefined) return [];
        const icon = illustrationFor(config.publicOrigin, category.icon);
        return [
          { id, name: category.name, sortOrder: index, tone: category.tone, ...(icon === undefined ? {} : { icon }) },
        ];
      });
      const entries = PRODUCTS.filter((product) => product.onMenu).flatMap((product, index) => {
        const view = productByKey.get(product.key);
        if (view === undefined) return [];
        return [
          entryFromProduct(view, {
            id: newId('menuEntry'),
            stationId,
            sortOrder: index,
            now,
            ...(product.availability === undefined
              ? {}
              : {
                  availability:
                    product.availability.kind === 'soldOut'
                      ? { kind: 'soldOut', cause: 'manual' }
                      : product.availability,
                }),
          }),
        ];
      });
      await callRoom(
        env,
        eventId,
        'template.import',
        {
          stations: [{ id: stationId, name: 'Barra', sortOrder: 0, cashBoxId: newId('cashBox'), createdAt: now }],
          categories: roomCategories,
          entries,
          venueMap,
        },
        { caller: { kind: 'system' }, requestId },
      );
    }
    if (seed.open) {
      const state = await queryRoom(env, eventId, 'event.getPublic', {}, { kind: 'system' });
      if (state.status === 'draft') {
        const opened = await callRoom(env, eventId, 'event.open', {}, { caller: { kind: 'system' }, requestId });
        await updateEvent(
          db,
          eventId,
          { status: 'open', ...(opened.value.openedAt === undefined ? {} : { openedAt: opened.value.openedAt }) },
          now,
        );
      }
    }
    const current = await getEvent(db, eventId);
    const exported = await queryRoom(env, eventId, 'template.export', {}, { kind: 'system' });
    const entries = exported.entries ?? [];
    const entryOf = (key: string) => {
      const productId = productIds.get(key);
      const entry = entries.find((candidate) => candidate.productId === productId);
      return entry === undefined
        ? undefined
        : {
            entryId: entry.id,
            productId: entry.productId,
            variantId: entry.variants[0]?.id,
            priceCents: entry.variants[0]?.priceCents,
          };
    };
    events.push({
      key: seed.key,
      id: eventId,
      slug: seed.slug,
      name: seed.name,
      status: current?.status ?? 'draft',
      stationId: exported.stations?.[0]?.id,
      cards: { normal: entryOf('cartro-normal'), especial: entryOf('cartro-especial') },
      entries: entries.map((entry) => ({ id: entry.id, name: entry.name, productId: entry.productId })),
      tables: (exported.venueMap?.tables ?? []).map((table) => ({ id: table.id, label: table.label })),
    });
  }

  return {
    environment: config.environment,
    apiBase: `${config.publicOrigin}/v1`,
    uploadedIllustrations: uploaded,
    organization: 'fake',
    apiClient: {
      id: client.id,
      name: client.name,
      publishableKey: client.publishableKey,
      ...(secretKey === undefined ? {} : { secretKey }),
      ...(proofKey === undefined ? {} : { proofKey }),
      scopes: client.scopes,
    },
    ...(endpoint === undefined
      ? {}
      : {
          webhook: {
            id: endpoint.id,
            url: endpoint.url,
            types: endpoint.eventTypes,
            ...(signingSecret === undefined ? {} : { secret: signingSecret }),
          },
        }),
    events,
  };
}
