// Loads production's real data through the admin API, signed in as an admin: never SEED_TOKEN, never test data
// (docs/ops/production.md). Run it from the repo root:
//
//   node apps/api/scripts/production-data.ts [--make-first-admin] [--rotate-quina-secrets]
//
// 1. Sign-in: it serves http://localhost:8081/auth (a redirect URL the Access app allows), prints Access's sign-in
//    URL (PKCE), and exchanges the code at POST /v1/auth/session. The bearer session stays in memory and is ended at
//    the end. The member must be an admin. `--make-first-admin` makes the signed-in @barrakudesbegur.org member the
//    first admin, through wrangler on production's D1, and only while there's no admin at all: the API has no way to
//    make the first one (docs/ops/production.md › The first admin).
// 2. The organization, from .secrets/organization-production.json ({ name, taxId, address, email }), which git
//    ignores: the repo is public and the NIF stays out of it. Without the file, the organization is left as it is.
// 3. The illustrations and icons from design/, each under its hashed key (`product-xarrup.3f9a1c0b7d22.svg`: the
//    first 12 hex characters of its SHA-256), which the catalog names, and under its plain name too (`product-xarrup.svg`,
//    a legacy key, served as mutable) for what still names that.
// 4. The catalog: src/seed/quina.ts's categories and products, the organizers' menu and prices. A category saved under
//    a former name is renamed (keeping its id, so its entries stay in it; the menus' copies follow); a retired one's
//    products (archived ones too) move into the one it was merged into, and it's deleted, once the menus moved too.
// 5. The events «Assaig» and «Quina Musical», as drafts: stations «Barra» (prepares) and «Cartrons» (doesn't), the
//    menu, and quina's table link. No venue address and no venue map: the managers set them.
// 6. quina's API client, its proof key and its webhook endpoint, written to .secrets/quina-production.json (0600),
//    the same shape as the seed's handoff. Secrets never go to stdout.
//
// It can run again, after any change to quina.ts. Events, stations, quina's client and its endpoint are found by
// slug, name or URL and kept. The catalog and the menus follow quina.ts (the same rules as the seed, src/seed/sync.ts):
// - products, variants, option groups and options are found by name (or a `formerNames` one) and keep their ids;
//   what differs (names, prices, options, combinations, illustrations) is updated, what's missing added, and the
//   retired products archived and taken off the menus. A changed drawing is a new key, so whatever shows it differs
//   and is saved: that's how a fixed drawing reaches the menus (and phones) during an event;
// - saving a product makes what the catalog owns (names, descriptions, drawings, line names, variants, options,
//   combinations) flow into its entry at every event that isn't closed, keeping the entry's id (domain.md › Menu
//   entry). An entry that still differs from its product in those is caught up by saving the product again, as it
//   is;
// - a menu entry whose prices or place differ is patched (its price history records it). Only what the flow leaves
//   for an open event (a variant, option or group taken away or tightened) is taken off and added again (a new id,
//   the same availability; orders keep their snapshots);
// - the card entries are quina's: their ids and prices stay; they're moved to «Cartrons» and take what flows.
// So a rerun also undoes price changes made in the app to anything but the cards. Each secret (`csk_`, `cpr_`,
// `whsec_`) comes back only when made or rotated: a rerun keeps the file's while they belong to the same client and
// endpoint, and rotates the ones the file lacks.
//
// To try it on a local Worker (`wrangler dev`): `--origin http://localhost:<port> --dev-login <email>` signs in with
// the local dev login instead of Access, and writes .secrets/quina-local-production-data.json instead.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { hashedIllustrationKey } from '@comandes/domain';

import {
  CARD_PRODUCTS,
  CATEGORIES,
  PRODUCTS,
  QUINA_CLIENT,
  QUINA_WEBHOOK,
  RETIRED_CATEGORIES,
  RETIRED_PRODUCTS,
  STATIONS,
  stationOf,
  STOCK_ITEMS,
} from '../src/seed/quina.ts';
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
} from '../src/seed/sync.ts';

const PRODUCTION = 'https://comandes.barrakudesbegur.org';
const REDIRECT_PORT = 8081;
const REDIRECT_URI = `http://localhost:${String(REDIRECT_PORT)}/auth`;
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;

/** quina's link on every table QR of both events. */
const QUINA_TABLE_LINK = 'https://quina.barrakudesbegur.org/26/t/{tableId}';
/** Production's quina client takes requests only from quina's production site. */
const QUINA_ORIGINS = QUINA_CLIENT.allowedOrigins.filter((origin) => origin === 'https://quina.barrakudesbegur.org');

const EVENTS = [
  { key: 'assaig', slug: 'assaig-2026', name: 'Assaig', startsAt: '2026-12-22T19:00:00.000Z' },
  { key: 'quina', slug: 'quina-2026', name: 'Quina Musical', startsAt: '2026-12-27T19:00:00.000Z' },
] as const;

const { values } = parseArgs({
  options: {
    'make-first-admin': { type: 'boolean', default: false },
    'rotate-quina-secrets': { type: 'boolean', default: false },
    origin: { type: 'string', default: PRODUCTION },
    'dev-login': { type: 'string' },
  },
});
const rotateQuinaSecrets = values['rotate-quina-secrets'];
const ORIGIN = values.origin;
const local = /^http:\/\/localhost:\d{1,5}$/u.test(ORIGIN);
if (ORIGIN !== PRODUCTION && !local) {
  throw new Error(`--origin is production or http://localhost:<port>, not ${ORIGIN}`);
}
if (values['dev-login'] !== undefined && !local) throw new Error('--dev-login only signs in to a local Worker.');

const root = join(import.meta.dirname, '..', '..', '..');
const secrets = join(root, '.secrets');
const handoffPath = join(secrets, local ? 'quina-local-production-data.json' : 'quina-production.json');
const organizationPath = join(secrets, 'organization-production.json');

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

// Responses, as far as this script reads them ----------------------------------------------------------------------

const AuthConfig = z.object({ issuer: z.url(), clientId: z.string() });
const BearerSession = z.looseObject({
  transport: z.literal('bearer'),
  accessToken: z.string(),
  member: z.looseObject({ id: z.string().regex(/^mem_[0-9a-z]+$/u), kind: z.string(), admin: z.boolean() }),
});
const Illustration = z.looseObject({ url: z.string() });
const Tone = z.enum(['drink', 'beer', 'mix', 'food', 'card']);
const Category = z.looseObject({
  id: z.string(),
  name: z.string(),
  sortOrder: z.number(),
  tone: z.string().exactOptional(),
  icon: Illustration.exactOptional(),
});
const Combination = z.looseObject({
  variantId: z.string().exactOptional(),
  optionIds: z.array(z.string()),
  illustration: Illustration,
  name: z.string().exactOptional(),
});
const Product = z.looseObject({
  id: z.string(),
  name: z.string(),
  description: z.string().exactOptional(),
  categoryId: z.string(),
  alcohol: z.boolean(),
  archived: z.boolean(),
  // Members only (ADR 0019): `false` on the product, a variant or an option.
  customerVisible: z.boolean().exactOptional(),
  illustration: Illustration.exactOptional(),
  tone: Tone.exactOptional(),
  variants: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      defaultPriceCents: z.number(),
      illustration: Illustration.exactOptional(),
      customerVisible: z.boolean().exactOptional(),
    }),
  ),
  optionGroups: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      min: z.number(),
      max: z.number().exactOptional(),
      options: z.array(
        z.looseObject({
          id: z.string(),
          name: z.string(),
          defaultPriceDeltaCents: z.number(),
          illustration: Illustration.exactOptional(),
          customerVisible: z.boolean().exactOptional(),
        }),
      ),
    }),
  ),
  combinations: z.array(Combination),
});
const Page = <T extends z.ZodType>(item: T) =>
  z.looseObject({ items: z.array(item), nextCursor: z.string().optional() });
const Event = z.looseObject({ id: z.string(), slug: z.string(), name: z.string(), status: z.string() });
const Station = z.looseObject({ id: z.string(), name: z.string() });
const StockLink = z.looseObject({ stockItemId: z.string(), quantity: z.number() });
const StockItem = z.looseObject({ id: z.string(), name: z.string(), remaining: z.number().exactOptional() });
const MenuEntry = z.looseObject({
  id: z.string(),
  name: z.string(),
  productId: z.string(),
  description: z.string().exactOptional(),
  alcohol: z.boolean(),
  categoryId: z.string(),
  stationId: z.string(),
  sortOrder: z.number(),
  illustration: Illustration.exactOptional(),
  tone: Tone.exactOptional(),
  availability: z.looseObject({
    kind: z.enum(['available', 'soldOut', 'limited', 'unavailable']),
    remaining: z.number().exactOptional(),
    reason: z.string().exactOptional(),
    audience: z.literal('customers').exactOptional(),
  }),
  variants: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      priceCents: z.number(),
      illustration: Illustration.exactOptional(),
      stockLink: StockLink.exactOptional(),
      customerVisible: z.boolean().exactOptional(),
    }),
  ),
  optionGroups: z.array(
    z.looseObject({
      id: z.string(),
      name: z.string(),
      min: z.number(),
      max: z.number().exactOptional(),
      options: z.array(
        z.looseObject({
          id: z.string(),
          name: z.string(),
          priceDeltaCents: z.number(),
          illustration: Illustration.exactOptional(),
          stockLink: StockLink.exactOptional(),
          customerVisible: z.boolean().exactOptional(),
        }),
      ),
    }),
  ),
  combinations: z.array(Combination),
});
const ApiClient = z.looseObject({
  id: z.string(),
  name: z.string(),
  publishableKey: z.string(),
  scopes: z.array(z.unknown()),
});
const ApiClientWithSecret = z.looseObject({
  client: ApiClient,
  secretKey: z.string().optional(),
  proofKey: z.string().optional(),
});
const WebhookEndpoint = z.looseObject({ id: z.string(), url: z.string(), eventTypes: z.array(z.string()) });
const WebhookEndpointWithSecret = z.looseObject({ endpoint: WebhookEndpoint, signingSecret: z.string().optional() });
const Organization = z.object({ name: z.string(), taxId: z.string(), address: z.string(), email: z.string() });

/** The handoff file a previous run wrote. */
const Handoff = z.looseObject({
  apiClient: z.looseObject({ id: z.string(), secretKey: z.string().optional(), proofKey: z.string().optional() }),
  webhook: z.looseObject({ id: z.string(), secret: z.string().optional() }).optional(),
});

// HTTP ---------------------------------------------------------------------------------------------------------------

let accessToken: string | undefined;

const Problem = z.looseObject({ title: z.string().optional(), detail: z.string().optional() });

async function request(method: string, path: string, body?: unknown, raw?: { type: string; data: Uint8Array }) {
  const headers = new Headers();
  if (accessToken !== undefined) headers.set('authorization', `Bearer ${accessToken}`);
  if (method !== 'GET') headers.set('idempotency-key', randomUUID());
  let payload: string | Uint8Array | undefined;
  if (raw !== undefined) {
    headers.set('content-type', raw.type);
    payload = raw.data;
  } else if (body !== undefined) {
    headers.set('content-type', 'application/json');
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${ORIGIN}/v1${path}`, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: payload }),
  });
  if (!response.ok) {
    // Problem details carry no secrets; the request body (which may) is never echoed.
    const json: unknown = await response.json().catch(() => undefined);
    const problem = Problem.safeParse(json);
    const why = problem.success ? [problem.data.title, problem.data.detail].filter(Boolean).join(': ') : '';
    throw new Error(`${method} ${path} answered ${String(response.status)} ${why}`);
  }
  return response;
}

async function call<T extends z.ZodType>(
  schema: T,
  method: string,
  path: string,
  body?: unknown,
): Promise<z.output<T>> {
  const response = await request(method, path, body);
  return schema.parse(await response.json());
}

async function all<T extends z.ZodType>(item: T, path: string): Promise<z.output<T>[]> {
  const items: z.output<T>[] = [];
  let cursor: string | undefined;
  do {
    const separator = path.includes('?') ? '&' : '?';
    const page = await call(
      Page(item),
      'GET',
      `${path}${separator}limit=100${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
    );
    items.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor !== undefined);
  return items;
}

// Sign-in ------------------------------------------------------------------------------------------------------------

function listen(server: Server, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(REDIRECT_PORT, host, () => {
      resolve();
    });
  });
}

/** Waits for Access to send the browser back to http://localhost:8081/auth, and answers the authorization code. */
async function waitForCode(state: string): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const handler = (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const url = new URL(incoming.url ?? '/', REDIRECT_URI);
    const received = url.searchParams.get('code');
    if (url.pathname !== '/auth' || url.searchParams.get('state') !== state || received === null) {
      outgoing.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('No és la resposta esperada.');
      if (url.pathname === '/auth' && url.searchParams.has('error')) reject(new Error('Access refused the sign-in.'));
      return;
    }
    outgoing
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end('<p>Fet. Ja pots tancar la pestanya.</p>');
    resolve(received);
  };
  const ipv4 = createServer(handler);
  const ipv6 = createServer(handler);
  await listen(ipv4, '127.0.0.1');
  // localhost may resolve to ::1 first; without IPv6 the IPv4 listener is enough.
  await listen(ipv6, '::1').catch(() => undefined);
  const timer = setTimeout(() => {
    reject(new Error('No sign-in within 10 minutes.'));
  }, SIGN_IN_TIMEOUT_MS);
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    for (const server of [ipv4, ipv6]) if (server.listening) server.close();
  }
}

/** The first admin: production's D1 through wrangler, in one statement that does nothing once anyone is an admin. */
function makeFirstAdmin(memberId: string): void {
  const sql =
    `UPDATE members SET admin = 1, updated_at = '${new Date().toISOString()}' ` +
    `WHERE id = '${memberId}' AND kind = 'barrakudes' AND NOT EXISTS (SELECT 1 FROM members WHERE admin = 1)`;
  const wrangler = join(root, 'node_modules', '.bin', 'wrangler');
  const args = ['d1', 'execute', 'DB', '--remote', '--env', 'production', '--json', '--command', sql];
  const result = spawnSync(wrangler, args, { cwd: join(root, 'apps', 'api'), encoding: 'utf8' });
  const Rows = z.array(z.looseObject({ success: z.literal(true), meta: z.looseObject({ changes: z.number() }) }));
  const parsed = Rows.safeParse(JSON.parse(result.stdout.slice(Math.max(0, result.stdout.indexOf('[')))));
  if (result.status !== 0 || !parsed.success) throw new Error(`wrangler d1 execute failed:\n${result.stderr}`);
  if (parsed.data[0]?.meta.changes !== 1) {
    throw new Error(
      'Not made an admin: there is an admin already (ask them), or this isn’t an @barrakudesbegur.org member.',
    );
  }
}

/** The local dev login (a local Worker only), as an admin. */
async function devSignIn(email: string): Promise<z.output<typeof BearerSession>> {
  return call(BearerSession, 'POST', '/auth/dev-session', { email, admin: true });
}

async function accessSignIn(): Promise<z.output<typeof BearerSession>> {
  const config = await call(AuthConfig, 'GET', '/auth/config');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  const authorize = new URL(`${config.issuer}/authorization`);
  for (const [name, value] of Object.entries({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: REDIRECT_URI,
    scope: 'openid email profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })) {
    authorize.searchParams.set(name, value);
  }
  const waiting = waitForCode(state);
  say(`Sign in as an admin: ${authorize.href}`);
  const code = await waiting;
  return call(BearerSession, 'POST', '/auth/session', {
    code,
    codeVerifier: verifier,
    redirectUri: REDIRECT_URI,
    device: { platform: 'web', name: 'production-data script' },
  });
}

async function signIn(): Promise<void> {
  const devLogin = values['dev-login'];
  const session = devLogin === undefined ? await accessSignIn() : await devSignIn(devLogin);
  accessToken = session.accessToken;
  if (!session.member.admin && values['make-first-admin'] && !local) {
    makeFirstAdmin(session.member.id);
    say('Made the first admin.');
  } else if (!session.member.admin) {
    await signOut();
    throw new Error('Signed in, but not as an admin. For the very first one, add --make-first-admin.');
  }
  say('Signed in as an admin.');
}

async function signOut(): Promise<void> {
  if (accessToken === undefined) return;
  await request('POST', '/auth/logout', {}).catch(() => undefined);
  accessToken = undefined;
}

// The data -----------------------------------------------------------------------------------------------------------

async function organization(): Promise<'set' | 'unchanged' | 'missing'> {
  if (!existsSync(organizationPath)) return 'missing';
  const wanted = Organization.parse(JSON.parse(readFileSync(organizationPath, 'utf8')));
  const current = await request('GET', '/organization')
    .then(async (response) => Organization.safeParse(await response.json()))
    .catch(() => undefined);
  const same =
    current?.success === true &&
    current.data.name === wanted.name &&
    current.data.taxId === wanted.taxId &&
    current.data.address === wanted.address &&
    current.data.email === wanted.email;
  if (same) return 'unchanged';
  await request('PUT', '/organization', wanted);
  return 'set';
}

/**
 * Every drawing and icon in design/, under its hashed key and its plain name. Answers the hashed key of each file
 * name, which the catalog then names (src/seed/sync.ts › drawingKey).
 */
async function illustrations(): Promise<Map<string, string>> {
  const keys = new Map<string, string>();
  for (const folder of ['illustrations', 'icons']) {
    const dir = join(root, 'design', folder);
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.svg'))) {
      const data = readFileSync(join(dir, name));
      const key = hashedIllustrationKey(name, await crypto.subtle.digest('SHA-256', data));
      if (key === undefined) throw new Error(`design/${folder}/${name}: not a name a key can have`);
      for (const stored of [key, name]) {
        await request('PUT', `/illustrations/${stored}`, undefined, { type: 'image/svg+xml', data });
      }
      keys.set(name, key);
    }
  }
  return keys;
}

interface Counts {
  created: number;
  updated: number;
  archived: number;
}

/**
 * The categories by name, or a former one: missing ones added, their name, order, tone and icon brought in line (the
 * API sends a change to the menus' copies at every event that isn't closed).
 */
async function categories(counts: Counts, keyFor: KeyFor): Promise<Map<string, string>> {
  const existing = await call(z.looseObject({ categories: z.array(Category) }), 'GET', '/categories');
  const ids = new Map<string, string>();
  for (const [index, category] of CATEGORIES.entries()) {
    const found = findCategory(category, existing.categories);
    const iconKey = category.icon === undefined ? undefined : drawingKey(category.icon, found?.icon, keyFor);
    const input = {
      name: category.name,
      sortOrder: index,
      tone: category.tone,
      ...(iconKey === undefined ? {} : { iconKey }),
    };
    if (found === undefined) {
      ids.set(category.key, (await call(Category, 'POST', '/categories', input)).id);
      counts.created += 1;
      continue;
    }
    const same =
      found.name === category.name &&
      found.sortOrder === index &&
      found.tone === category.tone &&
      keyOf(found.icon) === iconKey;
    if (!same) {
      await call(Category, 'PUT', `/categories/${found.id}`, input);
      counts.updated += 1;
    }
    ids.set(category.key, found.id);
  }
  return ids;
}

type SavedProduct = z.output<typeof Product>;

/**
 * The products by name (or a former one, see src/seed/sync.ts): missing ones added, the rest brought in line with
 * quina.ts (variants, options, prices, combinations, illustrations), archived ones brought back, and the retired ones
 * archived. Returns the products as saved, by key, and the retired products' ids.
 */
async function products(categoryIds: Map<string, string>, counts: Counts, keyFor: KeyFor) {
  const existing = [...(await all(Product, '/products')), ...(await all(Product, '/products?archived=true'))];
  const saved = new Map<string, SavedProduct>();
  /** The products saved over an existing one: what they own has flowed into the menus already. */
  const flowed = new Set<string>();
  for (const product of PRODUCTS) {
    const categoryId = categoryIds.get(product.category);
    if (categoryId === undefined) throw new Error(`No category ${product.category}`);
    const found = findProduct(product, existing);
    let current: SavedProduct;
    if (found === undefined) {
      current = await call(Product, 'POST', '/products', productBody(product, categoryId, undefined, { keyFor }).body);
      counts.created += 1;
    } else {
      current = found.archived ? await call(Product, 'PATCH', `/products/${found.id}`, { archived: false }) : found;
      const { body } = productBody(product, categoryId, current, { keyFor });
      if (found.archived || !sameProduct(body, current)) {
        current = await call(Product, 'PUT', `/products/${current.id}`, body);
        flowed.add(current.id);
        counts.updated += 1;
      }
    }
    // Combinations name variants and options, which have ids only once saved: a second save adds them.
    const second = productBody(product, categoryId, current, { keyFor });
    if (!second.ready) throw new Error(`${product.name}: a combination names something the product lacks`);
    if (!sameProduct(second.body, current)) {
      current = await call(Product, 'PUT', `/products/${current.id}`, second.body);
      flowed.add(current.id);
    }
    saved.set(product.key, current);
  }
  const kept = new Set([...saved.values()].map((product) => product.id));
  const retired = new Set<string>();
  for (const product of existing) {
    if (kept.has(product.id) || !RETIRED_PRODUCTS.includes(product.name)) continue;
    retired.add(product.id);
    if (!product.archived) {
      await call(Product, 'PATCH', `/products/${product.id}`, { archived: true });
      counts.archived += 1;
    }
  }
  return { saved, retired, flowed };
}

/**
 * The retired categories (merged into another): each one's products, archived ones too, move into the one it was
 * merged into, then it's deleted. Run once the menus moved their entries, so no open menu still needs it.
 */
async function retireCategories(categoryIds: Map<string, string>): Promise<number> {
  const existing = await call(z.looseObject({ categories: z.array(Category) }), 'GET', '/categories');
  const products = [...(await all(Product, '/products')), ...(await all(Product, '/products?archived=true'))];
  let deleted = 0;
  for (const retired of RETIRED_CATEGORIES) {
    const into = categoryIds.get(retired.into);
    if (into === undefined) throw new Error(`No category ${retired.into}`);
    for (const category of existing.categories.filter((candidate) => candidate.name === retired.name)) {
      if (category.id === into) continue;
      for (const product of products.filter((candidate) => candidate.categoryId === category.id)) {
        await call(Product, 'PATCH', `/products/${product.id}`, { categoryId: into });
      }
      await request('DELETE', `/categories/${category.id}`);
      deleted += 1;
    }
  }
  return deleted;
}

/** An entry's availability, as the API takes it back. */
function availabilityInput(availability: z.output<typeof MenuEntry>['availability']) {
  switch (availability.kind) {
    case 'limited':
      return { kind: 'limited', remaining: availability.remaining ?? 0 };
    case 'unavailable':
      return {
        kind: 'unavailable',
        ...(availability.reason === undefined ? {} : { reason: availability.reason }),
        ...(availability.audience === undefined ? {} : { audience: availability.audience }),
      };
    case 'available':
    case 'soldOut':
      return { kind: availability.kind };
  }
}

/**
 * An event: made if missing, its stations, and its menu in line with quina.ts. An entry that differs from its product
 * in what the catalog owns gets it by the product being saved again (once a run, for every event; ids kept). Then an
 * entry whose prices or place differ is patched, and one the flow left behind (at an open event, a variant, option or
 * group taken away or tightened) is taken off and added again from the catalog, keeping its availability (a new id;
 * orders keep their snapshots). The retired products' entries are taken off. The card entries are quina's: only moved
 * to «Cartrons», never repriced nor added again. A closed event is left as it is.
 */
async function event(
  seed: (typeof EVENTS)[number],
  catalog: {
    readonly saved: Map<string, SavedProduct>;
    readonly retired: Set<string>;
    readonly flowed: Set<string>;
  },
  categoryIds: Map<string, string>,
  keyFor: KeyFor,
) {
  const existing = (await all(Event, '/events')).find((candidate) => candidate.slug === seed.slug);
  const created =
    existing ??
    (await call(Event, 'POST', '/events', {
      slug: seed.slug,
      name: seed.name,
      startsAt: seed.startsAt,
      tableLinkTemplate: QUINA_TABLE_LINK,
    }));
  const stationsPath = `/events/${created.id}/stations`;
  const stations = (await call(Page(Station), 'GET', stationsPath)).items;
  // A closed event is history: its stations, menu and stock stay as the night left them (on 3 Dec a run remade
  // 12 entries of the closed «Assaig» before this check).
  const closed = created.status === 'closed';
  const stationIds = new Map<string, string>();
  for (const [index, station] of STATIONS.entries()) {
    const found = stations.find((candidate) => candidate.name === station.name);
    const id = closed
      ? found?.id
      : (found?.id ??
        (
          await call(Station, 'POST', stationsPath, {
            name: station.name,
            sortOrder: index,
            prepares: station.prepares,
          })
        ).id);
    if (id !== undefined) stationIds.set(station.key, id);
  }
  const entriesPath = `/events/${created.id}/menu/entries`;
  let entries = (await call(Page(MenuEntry), 'GET', entriesPath)).items;
  const counts = { added: 0, updated: 0, replaced: 0, removed: 0, stockItemsAdded: 0, linked: 0, resaved: 0 };
  if (closed) return eventResult(seed, created, stationIds, catalog.saved, entries, counts);
  // Entries behind their product in what the catalog owns (made before the flow, or when a room missed a save):
  // saving the product again, as it is, catches them up at every event.
  for (const [index, product] of PRODUCTS.entries()) {
    const saved = catalog.saved.get(product.key);
    const stationId = stationIds.get(stationOf(product));
    const categoryId = categoryIds.get(product.category);
    const entry = entries.find((candidate) => candidate.productId === saved?.id);
    if (saved === undefined || stationId === undefined || categoryId === undefined || entry === undefined) continue;
    if (catalog.flowed.has(saved.id)) continue;
    if (entryChange(entry, saved, { stationId, sortOrder: index, categoryId: saved.categoryId }).kind !== 'replace') {
      continue;
    }
    const { body } = productBody(product, categoryId, saved, { keyFor });
    catalog.saved.set(product.key, await call(Product, 'PUT', `/products/${saved.id}`, body));
    catalog.flowed.add(saved.id);
    counts.resaved += 1;
  }
  if (counts.resaved > 0) entries = (await call(Page(MenuEntry), 'GET', entriesPath)).items;
  const cards: readonly string[] = CARD_PRODUCTS;
  const kept: z.output<typeof MenuEntry>[] = [];
  for (const [index, product] of PRODUCTS.entries()) {
    const saved = catalog.saved.get(product.key);
    const stationId = stationIds.get(stationOf(product));
    if (saved === undefined || stationId === undefined) throw new Error(`No product or station for ${product.key}`);
    const entry = entries.find((candidate) => candidate.productId === saved.id);
    const add = (availability?: z.output<typeof MenuEntry>['availability']) =>
      call(MenuEntry, 'POST', entriesPath, {
        productId: saved.id,
        stationId,
        sortOrder: index,
        ...(availability === undefined ? {} : { availability: availabilityInput(availability) }),
      });
    if (entry === undefined) {
      kept.push(await add());
      counts.added += 1;
      continue;
    }
    if (cards.includes(product.key)) {
      // Only moved: quina keeps their ids and prices. Their line names (ADR 0011) came with the catalog's flow.
      kept.push(
        entry.stationId === stationId
          ? entry
          : await call(MenuEntry, 'PATCH', `${entriesPath}/${entry.id}`, { stationId }),
      );
      if (entry.stationId !== stationId) counts.updated += 1;
      continue;
    }
    const change = entryChange(entry, saved, { stationId, sortOrder: index, categoryId: saved.categoryId });
    switch (change.kind) {
      case 'none':
        kept.push(entry);
        break;
      case 'patch':
        kept.push(await call(MenuEntry, 'PATCH', `${entriesPath}/${entry.id}`, change.patch));
        counts.updated += 1;
        break;
      case 'replace':
        await request('DELETE', `${entriesPath}/${entry.id}`);
        kept.push(await add(entry.availability));
        counts.replaced += 1;
        break;
    }
  }
  for (const entry of entries.filter((candidate) => catalog.retired.has(candidate.productId))) {
    await request('DELETE', `${entriesPath}/${entry.id}`);
    counts.removed += 1;
  }
  // Stock items: a missing one is added with quina.ts's count (one there keeps the count the night gave it), then the
  // entries' variants and options are linked to them where they aren't.
  const stockPath = `/events/${created.id}/stock-items`;
  const stockItems = (await call(Page(StockItem), 'GET', stockPath)).items;
  const stockItemIds = new Map<string, string>();
  for (const item of STOCK_ITEMS) {
    const found = stockItems.find((candidate) => isNamed(item, candidate.name));
    stockItemIds.set(
      item.key,
      found?.id ?? (await call(StockItem, 'POST', stockPath, { name: item.name, remaining: item.count })).id,
    );
    if (found === undefined) counts.stockItemsAdded += 1;
  }
  for (const product of PRODUCTS) {
    const productId = catalog.saved.get(product.key)?.id;
    const index = kept.findIndex((candidate) => candidate.productId === productId);
    const entry = kept[index];
    if (entry === undefined) continue;
    const stockLinks = stockLinksPatch(product, entry, STOCK_ITEMS, (key) => stockItemIds.get(key));
    if (stockLinks === undefined) continue;
    kept[index] = await call(MenuEntry, 'PATCH', `${entriesPath}/${entry.id}`, { stockLinks });
    counts.linked += 1;
  }
  return eventResult(seed, created, stationIds, catalog.saved, kept, counts);
}

/** What the handoff file keeps about an event: its ids, its stations, quina's card entries and the run's counts. */
function eventResult<C>(
  seed: (typeof EVENTS)[number],
  created: z.output<typeof Event>,
  stationIds: ReadonlyMap<string, string>,
  saved: ReadonlyMap<string, SavedProduct>,
  kept: readonly z.output<typeof MenuEntry>[],
  counts: C,
) {
  const entryOf = (key: string) => {
    const productId = saved.get(key)?.id;
    const entry = kept.find((candidate) => candidate.productId === productId);
    const variant = entry?.variants[0];
    return entry === undefined || variant === undefined
      ? undefined
      : { entryId: entry.id, productId: entry.productId, variantId: variant.id, priceCents: variant.priceCents };
  };
  return {
    key: seed.key,
    id: created.id,
    slug: created.slug,
    name: created.name,
    status: created.status,
    stationId: stationIds.get('barra'),
    stations: Object.fromEntries(stationIds),
    cards: { normal: entryOf('cartro-normal'), especial: entryOf('cartro-especial') },
    entries: kept.map((entry) => ({ id: entry.id, name: entry.name, productId: entry.productId })),
    tables: [],
    counts,
  };
}

function readHandoff(): z.output<typeof Handoff> | undefined {
  if (!existsSync(handoffPath)) return undefined;
  const previous = Handoff.safeParse(JSON.parse(readFileSync(handoffPath, 'utf8')));
  return previous.success ? previous.data : undefined;
}

async function quina(saved: Map<string, SavedProduct>, previous: z.output<typeof Handoff> | undefined) {
  const cardProductIds = CARD_PRODUCTS.map((key) => {
    const id = saved.get(key)?.id;
    if (id === undefined) throw new Error(`No product ${key}`);
    return id;
  });
  const found = (await call(Page(ApiClient), 'GET', '/api-clients')).items.find(
    (candidate) => candidate.name === QUINA_CLIENT.name,
  );
  const kept = found !== undefined && previous?.apiClient.id === found.id ? previous.apiClient : undefined;
  let made: z.output<typeof ApiClientWithSecret>;
  if (found === undefined) {
    made = await call(ApiClientWithSecret, 'POST', '/api-clients', {
      name: QUINA_CLIENT.name,
      allowedOrigins: QUINA_ORIGINS,
      scopes: [
        { kind: 'menuEntries', productIds: cardProductIds, fields: ['prices', 'availability'] },
        { kind: 'orders' },
      ],
    });
  } else {
    const keys = [
      ...(kept?.secretKey === undefined ? ['secret'] : []),
      ...(rotateQuinaSecrets || kept?.proofKey === undefined ? ['proof'] : []),
    ];
    made =
      keys.length === 0
        ? { client: found }
        : await call(ApiClientWithSecret, 'POST', `/api-clients/${found.id}/rotate-keys`, { keys });
  }
  const client = made.client;
  const endpointsPath = `/api-clients/${client.id}/webhook-endpoints`;
  const endpoint = (await call(Page(WebhookEndpoint), 'GET', endpointsPath)).items.find(
    (candidate) => candidate.url === QUINA_WEBHOOK.url,
  );
  const keptSecret =
    kept !== undefined && previous?.webhook?.id === endpoint?.id ? previous?.webhook?.secret : undefined;
  let hook: z.output<typeof WebhookEndpointWithSecret>;
  if (endpoint === undefined) {
    hook = await call(WebhookEndpointWithSecret, 'POST', endpointsPath, {
      url: QUINA_WEBHOOK.url,
      eventTypes: QUINA_WEBHOOK.eventTypes,
    });
  } else if (rotateQuinaSecrets || keptSecret === undefined) {
    hook = await call(WebhookEndpointWithSecret, 'POST', `${endpointsPath}/${endpoint.id}/rotate-secret`);
  } else {
    hook = { endpoint };
  }
  const secretKey = made.secretKey ?? kept?.secretKey;
  const proofKey = made.proofKey ?? kept?.proofKey;
  const signingSecret = hook.signingSecret ?? keptSecret;
  return {
    fresh: [
      ...(made.secretKey === undefined ? [] : ['secret key']),
      ...(made.proofKey === undefined ? [] : ['proof key']),
      ...(hook.signingSecret === undefined ? [] : ['webhook signing secret']),
    ],
    apiClient: {
      id: client.id,
      name: client.name,
      publishableKey: client.publishableKey,
      ...(secretKey === undefined ? {} : { secretKey }),
      ...(proofKey === undefined ? {} : { proofKey }),
      scopes: client.scopes,
    },
    webhook: {
      id: hook.endpoint.id,
      url: hook.endpoint.url,
      types: hook.endpoint.eventTypes,
      ...(signingSecret === undefined ? {} : { secret: signingSecret }),
    },
  };
}

// Main ---------------------------------------------------------------------------------------------------------------

await signIn();
try {
  const seller = await organization();
  say(
    seller === 'missing'
      ? `Organization: not set (no ${organizationPath}).`
      : `Organization: ${seller === 'set' ? 'saved' : 'already up to date'}.`,
  );
  const drawings = await illustrations();
  const uploaded = drawings.size;
  const keyFor: KeyFor = (fileName) => drawings.get(fileName);
  say(`Illustrations and icons: ${String(uploaded)} uploaded.`);
  const categoryCounts: Counts = { created: 0, updated: 0, archived: 0 };
  const categoryIds = await categories(categoryCounts, keyFor);
  const productCounts: Counts = { created: 0, updated: 0, archived: 0 };
  const catalog = await products(categoryIds, productCounts, keyFor);
  say(
    `Catalog: ${String(categoryIds.size)} categories (${String(categoryCounts.created)} added, ` +
      `${String(categoryCounts.updated)} updated), ${String(catalog.saved.size)} products ` +
      `(${String(productCounts.created)} added, ${String(productCounts.updated)} updated, ` +
      `${String(productCounts.archived)} archived).`,
  );
  const events = [];
  for (const seed of EVENTS) {
    const { counts, ...done } = await event(seed, catalog, categoryIds, keyFor);
    events.push(done);
    say(
      `Event ${done.name} (${done.slug}, ${done.id}): ${done.status}, ${String(done.entries.length)} menu entries ` +
        `(${String(counts.added)} added, ${String(counts.updated)} updated, ${String(counts.replaced)} made again, ` +
        `${String(counts.removed)} removed; ${String(counts.resaved)} products saved again to catch up); stock items: ${String(counts.stockItemsAdded)} added, ` +
        `${String(counts.linked)} entries linked.`,
    );
  }
  const retiredCategories = await retireCategories(categoryIds);
  say(`Categories merged away: ${String(retiredCategories)} deleted.`);
  const previous = readHandoff();
  const { fresh, ...keys } = await quina(catalog.saved, previous);
  const handoff = {
    environment: local ? 'local' : 'production',
    apiBase: `${ORIGIN}/v1`,
    uploadedIllustrations: uploaded,
    organization: seller === 'missing' ? 'missing' : 'real',
    ...keys,
    events,
  };
  mkdirSync(secrets, { recursive: true });
  writeFileSync(handoffPath, `${JSON.stringify(handoff, null, 2)}\n`, { mode: 0o600 });
  chmodSync(handoffPath, 0o600);
  if (fresh.length > 0) say(`New: ${fresh.join(', ')}.`);
  say(`quina's ids and keys: ${handoffPath}`);
} finally {
  await signOut();
}
