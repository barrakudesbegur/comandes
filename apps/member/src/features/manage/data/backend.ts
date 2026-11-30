import { api, type Api } from '@/api';

import type { fakeBackend } from './fake.ts';

/** Some of a group's operations, as `@/api`'s strict client types them (outputs are the contract's `z.output`). */
type Operations<G, K extends keyof G> = Pick<G, K>;

/**
 * The part of the API the manager tools, admin and metrics use (W9). Screens never call it directly: they go through
 * the queries (./queries.ts) and the mutations (each feature's `mutations.ts`), which call `backend`.
 *
 * `backend` is the typed client, `api`. While the API's features are still being built (W2a cash, W2b menu, venue and
 * metrics, W1 admin), a dev build can run these screens on an in-memory fake of the same operations, typed by the
 * contract, with the Quina's data from the mockups: start Expo with `EXPO_PUBLIC_FAKE_MANAGE=1`. Release builds
 * always use the API.
 */
export interface Backend {
  readonly events: Operations<
    Api['events'],
    | 'list'
    | 'getSettings'
    | 'create'
    | 'update'
    | 'copyFrom'
    | 'open'
    | 'close'
    | 'reopen'
    | 'putManager'
    | 'deleteManager'
    | 'getRoster'
    | 'listKnownMembers'
    | 'setCustomerOrdering'
  >;
  readonly menu: Operations<
    Api['menu'],
    'listEntries' | 'createEntry' | 'updateEntry' | 'deleteEntry' | 'listPriceHistory'
  >;
  readonly stock: Operations<Api['stock'], 'list' | 'create' | 'update' | 'adjust'>;
  readonly collaborators: Operations<Api['collaborators'], 'list' | 'create' | 'update' | 'delete'>;
  readonly stations: Operations<Api['stations'], 'list' | 'create' | 'update' | 'delete'>;
  readonly venue: Operations<Api['venue'], 'getMap' | 'putMap' | 'getAssignments' | 'putAssignment'>;
  readonly customers: Operations<Api['customers'], 'list' | 'block' | 'unblock'>;
  readonly orders: Operations<Api['orders'], 'list'>;
  readonly payments: Operations<Api['payments'], 'listUnmatched' | 'attachUnmatched'>;
  readonly cash: Operations<Api['cash'], 'listBoxes' | 'setFloat' | 'count'>;
  readonly reports: Operations<Api['reports'], 'getMetrics' | 'getReport' | 'getReportCsv' | 'syncSheet'>;
  readonly members: Operations<Api['members'], 'list' | 'create' | 'get' | 'update'>;
  readonly invitations: Operations<Api['invitations'], 'list' | 'create' | 'revoke'>;
  readonly catalog: Operations<
    Api['catalog'],
    | 'listCategories'
    | 'createCategory'
    | 'updateCategory'
    | 'deleteCategory'
    | 'listProducts'
    | 'createProduct'
    | 'getProduct'
    | 'replaceProduct'
    | 'updateProduct'
    | 'listPurchasePrices'
    | 'addPurchasePrice'
  >;
  readonly apiClients: Operations<
    Api['apiClients'],
    | 'list'
    | 'create'
    | 'get'
    | 'update'
    | 'rotateKeys'
    | 'listWebhookEndpoints'
    | 'createWebhookEndpoint'
    | 'updateWebhookEndpoint'
    | 'deleteWebhookEndpoint'
    | 'rotateWebhookSecret'
    | 'testWebhookEndpoint'
    | 'listWebhookDeliveries'
  >;
  readonly audit: Operations<Api['audit'], 'list'>;
  readonly devices: Operations<Api['devices'], 'list' | 'revoke'>;
  readonly organization: Operations<Api['organization'], 'get' | 'update'>;
  readonly approvals: Operations<Api['approvals'], 'create'>;
}

/** Whether this build runs the W9 screens on the fake (dev builds with `EXPO_PUBLIC_FAKE_MANAGE=1` only). */
export const usingFake = __DEV__ && process.env.EXPO_PUBLIC_FAKE_MANAGE === '1';

/**
 * The fake is `require`d inside the check, not imported: Expo inlines `__DEV__` and the variable, so in a release
 * build the branch is dead and Metro leaves the fake and its fixtures out of the bundle.
 */
function pick(): Backend {
  if (__DEV__ && process.env.EXPO_PUBLIC_FAKE_MANAGE === '1') {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the fake in release bundles (see above); the type comes from the type-only import.
    const fake: { readonly fakeBackend: typeof fakeBackend } = require('./fake.ts');
    return fake.fakeBackend;
  }
  return api;
}

export const backend: Backend = pick();
