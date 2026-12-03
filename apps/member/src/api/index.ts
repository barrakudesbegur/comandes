/**
 * The data layer (ARCHITECTURE.md › Data). Screens import from here, never from @comandes/client or a deeper file:
 * - `api`: the typed client, shaped like the contract (`api.orders.list({ params: { eventId } })`);
 * - the query options (`menuQuery(eventId)`…) and key factories (`keys`);
 * - `defineMutation` and `useOptimisticMutation` for every change;
 * - the live socket's hooks, the online state, and the session helpers;
 * - orders this version can't read (`useUnreadableOrders`), shown read-only with «Actualitza l'app» (strict.ts).
 */
export {
  adoptSession,
  api,
  noticeSessionError,
  devSignIn,
  deviceInput,
  getActingMember,
  setActingMember,
  signOutLocally,
  toApiError,
  type Api,
} from './client.ts';
export { apiBase, apiOrigin, devLoginEnabled, transport } from './config.ts';
export {
  ApiError,
  errorFamily,
  errorMessage,
  isApiError,
  isRetryable,
  logApiError,
  logFailure,
  type ApiProblem,
  type ApiProblemOf,
  type ErrorFamily,
} from './errors.ts';
export { keys, type LiveResource, type OrderListFilters } from './keys.ts';
export {
  isOpenOrder,
  mergeCollaborator,
  mergeStockItem,
  removeOrder,
  upsertCollaborator,
  placeInOrderLists,
  upsertOrder,
  upsertStockItem,
} from './live-apply.ts';
export { isUnreadableOrder, useUnreadableOrders, type UnreadableOrder } from './outdated.ts';
export { reconnectLive, useLiveConnection, useLiveMessages, useLiveStatus, type LiveStatus } from './live.ts';
export {
  defineMutation,
  newIdempotencyKey,
  optimisticUpdate,
  restoreSnapshot,
  takeSnapshot,
  useOptimisticMutation,
  type MutationDefinition,
} from './mutations.ts';
export { ApiProvider, useOnline, usePendingChanges } from './provider.tsx';
export {
  authConfigQuery,
  eventQuery,
  meQuery,
  menuQuery,
  openOrdersQuery,
  orderListQuery,
  orderQuery,
  tablesQuery,
} from './queries.ts';
export { clearCache, queryClient } from './query-client.ts';
export type * from './types.ts';
