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
// 3. The illustrations and icons from design/.
// 4. The catalog: src/seed/quina.ts's categories and products, at the mockups' prices.
// 5. The events «Assaig» and «Quina Musical», as drafts: stations «Barra» (prepares) and «Cartrons» (doesn't), the
//    menu, and quina's table link. No venue address and no venue map: the managers set them.
// 6. quina's API client, its proof key and its webhook endpoint, written to .secrets/quina-production.json (0600),
//    the same shape as the seed's handoff. Secrets never go to stdout.
//
// Everything is found by name, slug or URL first, so a rerun keeps what exists (and any edits made since) and only
// adds what's missing. Each secret (`csk_`, `cpr_`, `whsec_`) comes back only when made or rotated: a rerun keeps the
// file's while they belong to the same client and endpoint, and rotates the ones the file lacks.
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

import {
  CARD_PRODUCTS,
  CATEGORIES,
  PRODUCTS,
  QUINA_CLIENT,
  QUINA_WEBHOOK,
  type SeedProduct,
} from '../src/seed/quina.ts';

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

const STATIONS = [
  { key: 'barra', name: 'Barra', prepares: true },
  { key: 'cartrons', name: 'Cartrons', prepares: false },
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
const Category = z.looseObject({ id: z.string(), name: z.string() });
const IdName = z.looseObject({ id: z.string(), name: z.string() });
const Product = z.looseObject({
  id: z.string(),
  name: z.string(),
  variants: z.array(IdName),
  optionGroups: z.array(z.looseObject({ id: z.string(), name: z.string(), options: z.array(IdName) })),
});
const Page = <T extends z.ZodType>(item: T) =>
  z.looseObject({ items: z.array(item), nextCursor: z.string().optional() });
const Event = z.looseObject({ id: z.string(), slug: z.string(), name: z.string(), status: z.string() });
const Station = z.looseObject({ id: z.string(), name: z.string() });
const MenuEntry = z.looseObject({
  id: z.string(),
  name: z.string(),
  productId: z.string(),
  variants: z.array(z.looseObject({ id: z.string(), priceCents: z.number() })),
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

async function request(method: string, path: string, body?: unknown, raw?: { type: string; data: string }) {
  const headers = new Headers();
  if (accessToken !== undefined) headers.set('authorization', `Bearer ${accessToken}`);
  if (method !== 'GET') headers.set('idempotency-key', randomUUID());
  let payload: string | undefined;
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

async function illustrations(): Promise<number> {
  let uploaded = 0;
  for (const folder of ['illustrations', 'icons']) {
    const dir = join(root, 'design', folder);
    for (const name of readdirSync(dir).filter((file) => file.endsWith('.svg'))) {
      await request('PUT', `/illustrations/${name}`, undefined, {
        type: 'image/svg+xml',
        data: readFileSync(join(dir, name), 'utf8'),
      });
      uploaded += 1;
    }
  }
  return uploaded;
}

async function categories(): Promise<Map<string, string>> {
  const existing = await call(z.looseObject({ categories: z.array(Category) }), 'GET', '/categories');
  const ids = new Map<string, string>();
  for (const [index, category] of CATEGORIES.entries()) {
    const found = existing.categories.find((candidate) => candidate.name === category.name);
    const id =
      found?.id ??
      (
        await call(Category, 'POST', '/categories', {
          name: category.name,
          sortOrder: index,
          tone: category.tone,
          ...(category.icon === undefined ? {} : { iconKey: category.icon }),
        })
      ).id;
    ids.set(category.key, id);
  }
  return ids;
}

/** The whole ProductInput, keeping the ids `saved` already has (by name), with the combinations once they exist. */
function productInput(product: SeedProduct, categoryId: string, saved?: z.output<typeof Product>) {
  // A product with one form gets one variant named like the product.
  const forms: NonNullable<SeedProduct['variants']> = product.variants ?? [{ name: product.name }];
  const variants = forms.map((variant) => {
    const id = saved?.variants.find((candidate) => candidate.name === variant.name)?.id;
    return {
      ...(id === undefined ? {} : { id }),
      name: variant.name,
      defaultPriceCents: product.priceCents,
      ...(variant.illustration === undefined ? {} : { illustrationKey: variant.illustration }),
    };
  });
  const group = product.group;
  const savedGroup = saved?.optionGroups.find((candidate) => candidate.name === group?.name);
  const optionGroups =
    group === undefined
      ? []
      : [
          {
            ...(savedGroup === undefined ? {} : { id: savedGroup.id }),
            name: group.name,
            min: group.min,
            ...(group.max === undefined ? {} : { max: group.max }),
            options: group.options.map((option) => {
              const id = savedGroup?.options.find((candidate) => candidate.name === option.name)?.id;
              return {
                ...(id === undefined ? {} : { id }),
                name: option.name,
                defaultPriceDeltaCents: option.deltaCents,
                ...(option.illustration === undefined ? {} : { illustrationKey: option.illustration }),
              };
            }),
          },
        ];
  const combinations =
    saved === undefined
      ? []
      : (product.combinations ?? []).flatMap((combination) => {
          const variantId = saved.variants.find((candidate) => candidate.name === combination.variant)?.id;
          const optionId = savedGroup?.options.find((candidate) => candidate.name === combination.option)?.id;
          return variantId === undefined || optionId === undefined
            ? []
            : [{ variantId, optionIds: [optionId], illustrationKey: combination.illustration }];
        });
  return {
    name: product.name,
    categoryId,
    alcohol: product.alcohol ?? false,
    ...(product.illustration === undefined ? {} : { illustrationKey: product.illustration }),
    variants,
    optionGroups,
    combinations,
  };
}

async function products(categoryIds: Map<string, string>): Promise<Map<string, string>> {
  const existing = await all(Product, '/products');
  const ids = new Map<string, string>();
  for (const product of PRODUCTS) {
    const found = existing.find((candidate) => candidate.name === product.name);
    if (found !== undefined) {
      ids.set(product.key, found.id);
      continue;
    }
    const categoryId = categoryIds.get(product.category);
    if (categoryId === undefined) throw new Error(`No category ${product.category}`);
    const created = await call(Product, 'POST', '/products', productInput(product, categoryId));
    // Combinations name variant and option ids, which exist only once the product is saved.
    if ((product.combinations ?? []).length > 0) {
      await call(Product, 'PUT', `/products/${created.id}`, productInput(product, categoryId, created));
    }
    ids.set(product.key, created.id);
  }
  return ids;
}

async function event(seed: (typeof EVENTS)[number], productIds: Map<string, string>) {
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
  const stationIds = new Map<string, string>();
  for (const [index, station] of STATIONS.entries()) {
    const found = stations.find((candidate) => candidate.name === station.name);
    const id =
      found?.id ??
      (await call(Station, 'POST', stationsPath, { name: station.name, sortOrder: index, prepares: station.prepares }))
        .id;
    stationIds.set(station.key, id);
  }
  const entriesPath = `/events/${created.id}/menu/entries`;
  const entries = (await call(Page(MenuEntry), 'GET', entriesPath)).items;
  const cards: readonly string[] = CARD_PRODUCTS;
  for (const [index, product] of PRODUCTS.filter((candidate) => candidate.onMenu).entries()) {
    const productId = productIds.get(product.key);
    if (productId === undefined) throw new Error(`No product ${product.key}`);
    if (entries.some((entry) => entry.productId === productId)) continue;
    const stationId = stationIds.get(cards.includes(product.key) ? 'cartrons' : 'barra');
    if (stationId === undefined) throw new Error('No station');
    entries.push(await call(MenuEntry, 'POST', entriesPath, { productId, stationId, sortOrder: index }));
  }
  const entryOf = (key: string) => {
    const productId = productIds.get(key);
    const entry = entries.find((candidate) => candidate.productId === productId);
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
    entries: entries.map((entry) => ({ id: entry.id, name: entry.name, productId: entry.productId })),
    tables: [],
  };
}

function readHandoff(): z.output<typeof Handoff> | undefined {
  if (!existsSync(handoffPath)) return undefined;
  const previous = Handoff.safeParse(JSON.parse(readFileSync(handoffPath, 'utf8')));
  return previous.success ? previous.data : undefined;
}

async function quina(productIds: Map<string, string>, previous: z.output<typeof Handoff> | undefined) {
  const cardProductIds = CARD_PRODUCTS.map((key) => {
    const id = productIds.get(key);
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
  const uploaded = await illustrations();
  say(`Illustrations and icons: ${String(uploaded)} uploaded.`);
  const categoryIds = await categories();
  const productIds = await products(categoryIds);
  say(`Catalog: ${String(categoryIds.size)} categories, ${String(productIds.size)} products.`);
  const events = [];
  for (const seed of EVENTS) {
    const done = await event(seed, productIds);
    events.push(done);
    say(`Event ${done.name} (${done.slug}, ${done.id}): ${done.status}, ${String(done.entries.length)} menu entries.`);
  }
  const previous = readHandoff();
  const { fresh, ...keys } = await quina(productIds, previous);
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
