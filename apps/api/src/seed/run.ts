import { z } from 'zod';

import { MenuEntry, ProductInput } from '@comandes/contract';
import {
  type CategoryId,
  type EventId,
  illustrationFileName,
  newTableId,
  parseId,
  type ProductId,
  type RequestId,
} from '@comandes/domain';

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
import {
  type CategoryView,
  createCategory,
  deleteCategory,
  getProducts,
  listCategories,
  moveCategoryProducts,
  type ProductView,
  saveProduct,
  setProductArchived,
  updateCategory,
} from '../db/catalog.ts';
import { defaultSettings, type EventRecord, getEvent, getEventBySlug, insertEvent, updateEvent } from '../db/events.ts';
import { managerIds } from '../db/members.ts';
import { getOrganization, putOrganization } from '../db/organization.ts';
import { all } from '../db/sql.ts';
import type { Config } from '../env.ts';
import { catalogToEvents } from '../features/menu/catalog-to-events.ts';
import { hashedKeyFor, ILLUSTRATION_PREFIX, illustrationFor, mediaTypeOf } from '../files/illustrations.ts';
import { forgetCachedOrigins } from '../http/cors.ts';
import { entryFromProduct } from '../room/menu-entries.ts';
import type { MenuEntryDoc, StationDoc } from '../room/state.ts';
import { callRoom, queryRoom } from '../room/stub.ts';
import {
  CARD_PRODUCTS,
  CATEGORIES,
  EVENTS,
  FAKE_ORGANIZATION,
  PRODUCTS,
  QUINA_CLIENT,
  RETIRED_QUINA_ORIGINS,
  QUINA_WEBHOOK,
  RETIRED_CATEGORIES,
  RETIRED_PRODUCTS,
  STATIONS,
  type StationKey,
  stationOf,
  STOCK_ITEMS,
  TABLE_LABELS,
} from './quina.ts';
import {
  drawingKey,
  entryChange,
  findCategory,
  findProduct,
  isNamed,
  type KeyFor,
  keyOf,
  productBody,
  sameProduct,
  stockLinksPatch,
} from './sync.ts';

/**
 * The seed (local and staging, never production): `POST /v1/internal/seed` with `Authorization: Bearer <SEED_TOKEN>`
 * and the illustrations as `{ files: { "product-cervesa.svg": "<svg…" } }` (scripts/seed.ts sends them). It can run
 * again after a deploy or a change to quina.ts:
 * - the catalog and the menus follow quina.ts: what exists (found by name, see sync.ts) is updated in place, keeping
 *   its ids, what's missing is added, and the retired products are archived and taken off the menus. A retired
 *   category's products move into the one it was merged into, and it's deleted. A category's name, order, tone and
 *   icon reach the menus' copies of it, and what the catalog
 *   owns flows into every event's entries as a catalog save does (`catalogToEvents`); a menu entry keeps its id,
 *   availability and sold-out options; the card entries (quina prices them) otherwise only move to «Cartrons»;
 * - events, quina's client, its keys and its webhook endpoint are kept as they are (by slug, name or URL).
 * Each file goes into R2 under its hashed key (`product-xarrup.3f9a1c0b7d22.svg`), which is what the catalog names
 * (sync.ts › drawingKey), and under its plain name too, for what still names that (legacy keys: older member app
 * builds), served as mutable. A changed drawing is a new key, so its product is saved and the menus get the new URL.
 * It answers what quina needs (event ids, entry ids, keys, its webhook endpoint); each secret (the secret key, the
 * proof key, the webhook signing secret) only when it was just made or rotated. Proof key and signing secret are
 * sealed in D1, as the admin procedures keep them.
 */

export const SeedInput = z.object({
  files: z.record(z.string(), z.string()).default({}),
  /** Rotate the existing client's secret key and answer it (the script asks when its file has none). */
  issueSecretKey: z.boolean().default(false),
  /** Rotate quina's proof key and its webhook endpoint's signing secret, and answer them (`--rotate-quina-secrets`). */
  rotateQuinaSecrets: z.boolean().default(false),
});

const IdRow = z.object({ id: z.string(), name: z.string() });

function parsed<K extends 'category' | 'product' | 'station'>(kind: K, value: string) {
  const id = parseId(kind, value);
  if (id === undefined) throw new Error(`Not a ${kind} id: ${value}`);
  return id;
}

interface CatalogCounts {
  categoriesCreated: number;
  categoriesUpdated: number;
  categoriesDeleted: number;
  productsCreated: number;
  productsUpdated: number;
  productsArchived: number;
}

/** Loads products by id, a page of ids at a time (D1 binds at most 100 parameters). */
async function productsById(db: D1Database, ids: readonly ProductId[], origin: string): Promise<ProductView[]> {
  const views: ProductView[] = [];
  for (let start = 0; start < ids.length; start += 90) {
    views.push(...(await getProducts(db, ids.slice(start, start + 90), origin)));
  }
  return views;
}

/**
 * The catalog as quina.ts has it: categories by name or a former one (their name, order, tone and icon updated),
 * products by name or a former one (updated when they differ, brought back if archived), the retired products
 * archived, and the retired categories merged away. Drawings by the keys `keyFor` gives (sync.ts › drawingKey).
 */
async function syncCatalog(db: D1Database, config: Config, now: string, keyFor: KeyFor) {
  const counts: CatalogCounts = {
    categoriesCreated: 0,
    categoriesUpdated: 0,
    categoriesDeleted: 0,
    productsCreated: 0,
    productsUpdated: 0,
    productsArchived: 0,
  };
  const active = await listCategories(db, config.publicOrigin);
  const anyCategory = await all(db, IdRow, 'SELECT id, name FROM categories');
  const categoryIds = new Map<string, CategoryId>();
  const iconKeys = new Map<string, string>();
  for (const [index, category] of CATEGORIES.entries()) {
    const found = findCategory(category, active);
    const iconKey = category.icon === undefined ? undefined : drawingKey(category.icon, found?.icon, keyFor);
    if (iconKey !== undefined) iconKeys.set(category.key, iconKey);
    const input = {
      name: category.name,
      sortOrder: index,
      tone: category.tone,
      ...(iconKey === undefined ? {} : { iconKey }),
    };
    const archived = findCategory(category, anyCategory);
    let id: CategoryId;
    if (found !== undefined) {
      id = found.id;
      const same =
        found.name === category.name &&
        found.sortOrder === index &&
        found.tone === category.tone &&
        keyOf(found.icon) === iconKey;
      if (!same) {
        await updateCategory(db, id, input, now);
        counts.categoriesUpdated += 1;
      }
    } else if (archived !== undefined) {
      id = parsed('category', archived.id); // Archived by an admin: kept so, its products still in it.
    } else {
      id = await createCategory(db, input, now);
      counts.categoriesCreated += 1;
    }
    categoryIds.set(category.key, id);
  }

  const ids = await all(db, z.object({ id: z.string() }), 'SELECT id FROM products');
  const saved = await productsById(
    db,
    ids.map((row) => parsed('product', row.id)),
    config.publicOrigin,
  );
  const productIds = new Map<string, ProductId>();
  for (const [index, product] of PRODUCTS.entries()) {
    const categoryId = categoryIds.get(product.category);
    if (categoryId === undefined) throw new Error(`No category ${product.category}`);
    const found = findProduct(product, saved);
    const { body } = productBody(product, categoryId, found, {
      sortOrder: index,
      mint: (kind) => newId(kind),
      keyFor,
    });
    // Parsed, not cast: the plain ids and cents become the contract's branded ones.
    const input = { ...ProductInput.parse(body), sortOrder: index };
    if (found === undefined) {
      productIds.set(product.key, await saveProduct(db, input, now));
      counts.productsCreated += 1;
      continue;
    }
    productIds.set(product.key, found.id);
    if (found.archived) await setProductArchived(db, found.id, { archived: false }, now);
    if (found.archived || !sameProduct(body, found)) {
      await saveProduct(db, input, now, found.id);
      counts.productsUpdated += 1;
    }
  }
  const kept = new Set<string>(productIds.values());
  const retiredIds = new Set<string>();
  for (const view of saved) {
    if (kept.has(view.id) || !RETIRED_PRODUCTS.includes(view.name)) continue;
    retiredIds.add(view.id);
    if (!view.archived) {
      await setProductArchived(db, view.id, { archived: true }, now);
      counts.productsArchived += 1;
    }
  }
  // Merged categories: their products (archived ones too) move, then nothing is in them and they go.
  for (const retired of RETIRED_CATEGORIES) {
    const into = categoryIds.get(retired.into);
    if (into === undefined) throw new Error(`No category ${retired.into}`);
    for (const row of anyCategory.filter((candidate) => candidate.name === retired.name)) {
      const id = parsed('category', row.id);
      if (id === into) continue;
      await moveCategoryProducts(db, id, into, now);
      if ((await deleteCategory(db, id)) === 'deleted') counts.categoriesDeleted += 1;
    }
  }
  return { categoryIds, iconKeys, productIds, retiredIds, counts };
}

interface MenuCounts {
  added: number;
  updated: number;
  removed: number;
}

/**
 * What an event's room needs to match quina.ts, once the catalog has flowed into it (`catalogToEvents`): the
 * stations it lacks, the entries to add or put again, and the retired products' entries to remove. An entry is put
 * again (same id, availability, VAT, visibility, price label, sold-out options and stock links; prices, structure and
 * place from the catalog) only for what the flow doesn't do: prices and place, and at an open event a variant, option
 * or group taken away or tightened. The card entries are quina's: only moved to «Cartrons».
 */
function menuPlan(
  stations: readonly StationDoc[],
  entries: readonly MenuEntryDoc[],
  products: ReadonlyMap<string, ProductView>,
  retired: ReadonlySet<string>,
  now: string,
) {
  const newStations: StationDoc[] = [];
  const stationIds = new Map<StationKey, StationDoc['id']>();
  for (const [index, station] of STATIONS.entries()) {
    const found = stations.find((candidate) => candidate.name === station.name);
    if (found !== undefined) {
      stationIds.set(station.key, found.id);
      continue;
    }
    const doc: StationDoc = {
      id: newId('station'),
      name: station.name,
      sortOrder: index,
      prepares: station.prepares,
      cashBoxId: newId('cashBox'),
      createdAt: now,
    };
    newStations.push(doc);
    stationIds.set(station.key, doc.id);
  }
  const cards: readonly string[] = CARD_PRODUCTS;
  const put: MenuEntryDoc[] = [];
  const counts: MenuCounts = { added: 0, updated: 0, removed: 0 };
  for (const [index, product] of PRODUCTS.entries()) {
    const view = products.get(product.key);
    const stationId = stationIds.get(stationOf(product));
    if (view === undefined || stationId === undefined) continue;
    const existing = entries.find((entry) => entry.productId === view.id);
    if (existing === undefined) {
      put.push(entryFromProduct(view, { id: newId('menuEntry'), stationId, sortOrder: index, now }));
      counts.added += 1;
      continue;
    }
    if (cards.includes(product.key)) {
      // quina's: its id and price stay. What the catalog owns (its line name, ADR 0011) has flowed already; here
      // only its station.
      if (existing.stationId !== stationId) {
        put.push(MenuEntry.parse({ ...existing, stationId, updatedAt: now }));
        counts.updated += 1;
      }
      continue;
    }
    const change = entryChange(existing, view, { stationId, sortOrder: index, categoryId: view.categoryId });
    if (change.kind === 'none') continue;
    const soldOut = new Set(
      existing.optionGroups.flatMap((group) => group.options.filter((option) => option.soldOut).map((o) => o.id)),
    );
    // Stock links set on the night stay on the variants and options that are still there.
    const links = new Map<string, NonNullable<MenuEntryDoc['variants'][number]['stockLink']>>();
    for (const item of [...existing.variants, ...existing.optionGroups.flatMap((group) => group.options)]) {
      if (item.stockLink !== undefined) links.set(item.id, item.stockLink);
    }
    const linked = <T extends { readonly id: string }>(item: T) => {
      const stockLink = links.get(item.id);
      return stockLink === undefined ? item : { ...item, stockLink };
    };
    const rebuilt = entryFromProduct(view, {
      id: existing.id,
      stationId,
      sortOrder: index,
      vatRate: existing.vatRate,
      customerVisible: existing.customerVisible,
      availability: existing.availability,
      now,
    });
    put.push({
      ...rebuilt,
      // The event's own, which the catalog doesn't have.
      ...(existing.priceLabel === undefined ? {} : { priceLabel: existing.priceLabel }),
      variants: rebuilt.variants.map(linked),
      optionGroups: rebuilt.optionGroups.map((group) => ({
        ...group,
        options: group.options.map((option) => linked(soldOut.has(option.id) ? { ...option, soldOut: true } : option)),
      })),
    });
    counts.updated += 1;
  }
  const removed = entries.filter((entry) => retired.has(entry.productId)).map((entry) => entry.id);
  counts.removed = removed.length;
  return { stations: newStations, entries: put, removed, counts };
}

interface StockCounts {
  readonly event: string;
  /** Stock items added, with quina.ts's count. One already there keeps its count. */
  created: number;
  /** Entries whose variants or options were linked to them. */
  linked: number;
}

/**
 * quina.ts's stock items in an event's room: each one missing is added with its count (one there, found by name,
 * keeps the count the night gave it), then the entries' variants and options are linked to them where they aren't.
 */
async function syncStock(
  env: Env,
  eventId: EventId,
  slug: string,
  productByKey: ReadonlyMap<string, ProductView>,
  requestId: RequestId,
): Promise<StockCounts> {
  const counts: StockCounts = { event: slug, created: 0, linked: 0 };
  const system = { caller: { kind: 'system' as const }, requestId };
  const template = await queryRoom(env, eventId, 'template.export', {}, { kind: 'system' });
  const itemIds = new Map<string, string>();
  for (const item of STOCK_ITEMS) {
    const found = (template.stockItems ?? []).find((candidate) => isNamed(item, candidate.name));
    if (found !== undefined) {
      itemIds.set(item.key, found.id);
      continue;
    }
    const created = await callRoom(
      env,
      eventId,
      'stock.create',
      { name: item.name, remaining: item.count },
      { ...system, idempotencyKey: `seed:${eventId}:stock:${item.key}` },
    );
    itemIds.set(item.key, created.value.id);
    counts.created += 1;
  }
  for (const product of PRODUCTS) {
    const view = productByKey.get(product.key);
    const entry = (template.entries ?? []).find((candidate) => candidate.productId === view?.id);
    if (entry === undefined) continue;
    const stockLinks = stockLinksPatch(product, entry, STOCK_ITEMS, (key) => itemIds.get(key));
    if (stockLinks === undefined) continue;
    await callRoom(env, eventId, 'menu.updateEntry', { entryId: entry.id, patch: { stockLinks } }, system);
    counts.linked += 1;
  }
  return counts;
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

  // Illustrations and icons, into R2: under their hashed keys, and their plain names (legacy keys) too.
  const uploadedKeys = new Map<string, string>();
  for (const [name, body] of Object.entries(input.files)) {
    const fileName = illustrationFileName(name);
    const mediaType = mediaTypeOf(name);
    if (fileName === undefined || mediaType === undefined) continue;
    const bytes = new TextEncoder().encode(body);
    const key = await hashedKeyFor(fileName, bytes);
    if (key === undefined) continue;
    for (const stored of [key, fileName]) {
      await env.FILES.put(`${ILLUSTRATION_PREFIX}${stored}`, bytes, { httpMetadata: { contentType: mediaType } });
    }
    uploadedKeys.set(fileName, key);
  }

  // The catalog.
  const catalog = await syncCatalog(db, config, now, (fileName) => uploadedKeys.get(fileName));
  const { categoryIds, iconKeys, productIds } = catalog;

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
  // Origins it must lose; the rest stay as they are (an admin may have added one).
  const kept = client.allowedOrigins.filter((origin) => !RETIRED_QUINA_ORIGINS.includes(origin));
  if (kept.length !== client.allowedOrigins.length) {
    await updateApiClient(db, client.id, { allowedOrigins: kept }, now);
    forgetCachedClients();
    forgetCachedOrigins();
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

  // The events: the stations, the menu, the tables; opened.
  const seededProducts = await getProducts(db, [...productIds.values()], config.publicOrigin);
  const productByKey = new Map<string, ProductView>();
  for (const product of PRODUCTS) {
    const view = seededProducts.find((candidate) => candidate.id === productIds.get(product.key));
    if (view !== undefined) productByKey.set(product.key, view);
  }
  // What the catalog owns reaches every event's entries as a catalog save does, ids kept, and so do the categories (a
  // renamed one too) to the menus' copies. All of quina.ts's, not only the ones saved now: it costs nothing where they
  // match, and it catches up entries made before the flow.
  const savedCategories = await listCategories(db, config.publicOrigin);
  const seededCategories: CategoryView[] = savedCategories.filter((category) =>
    [...categoryIds.values()].includes(category.id),
  );
  await catalogToEvents(env, { products: [...productByKey.values()], categories: seededCategories }, requestId);
  const roomCategories = CATEGORIES.flatMap((category, index) => {
    const id = categoryIds.get(category.key);
    if (id === undefined) return [];
    const icon = illustrationFor(config.publicOrigin, iconKeys.get(category.key));
    return [
      { id, name: category.name, sortOrder: index, tone: category.tone, ...(icon === undefined ? {} : { icon }) },
    ];
  });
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
  const menus: ({ readonly event: string } & MenuCounts)[] = [];
  const stock: StockCounts[] = [];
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
    const plan = menuPlan(template.stations ?? [], template.entries ?? [], productByKey, catalog.retiredIds, now);
    for (const entryId of plan.removed) {
      await callRoom(env, eventId, 'menu.deleteEntry', { entryId }, { caller: { kind: 'system' }, requestId });
    }
    const fresh = (template.entries ?? []).length === 0;
    if (plan.stations.length > 0 || plan.entries.length > 0 || fresh) {
      await callRoom(
        env,
        eventId,
        'template.import',
        {
          stations: plan.stations,
          categories: roomCategories,
          entries: plan.entries,
          // The map only for a new event: one a manager drew is kept.
          ...(fresh ? { venueMap } : {}),
        },
        { caller: { kind: 'system' }, requestId },
      );
    }
    menus.push({ event: seed.slug, ...plan.counts });
    stock.push(await syncStock(env, eventId, seed.slug, productByKey, requestId));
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
      stationId: exported.stations?.find((station) => station.name === 'Barra')?.id,
      stations: Object.fromEntries(
        STATIONS.flatMap((station) => {
          const found = exported.stations?.find((candidate) => candidate.name === station.name);
          return found === undefined ? [] : [[station.key, found.id]];
        }),
      ),
      cards: { normal: entryOf('cartro-normal'), especial: entryOf('cartro-especial') },
      entries: entries.map((entry) => ({ id: entry.id, name: entry.name, productId: entry.productId })),
      tables: (exported.venueMap?.tables ?? []).map((table) => ({ id: table.id, label: table.label })),
    });
  }

  return {
    environment: config.environment,
    apiBase: `${config.publicOrigin}/v1`,
    uploadedIllustrations: uploadedKeys.size,
    catalog: catalog.counts,
    menus,
    stock,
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
