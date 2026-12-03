import type { MutationKey, MutationOptions, QueryClient, QueryKey } from '@tanstack/react-query';

import { errorMessage, isRetryable, type ApiError } from './errors.ts';

/**
 * Optimistic, idempotent, persisted mutations (CLAUDE.md › UI, ADR 0007). Each mutation the app makes is a
 * `MutationDefinition`, registered once with the QueryClient as mutation defaults (so a mutation paused offline, then
 * persisted and restored after a restart, still knows how to run). A call:
 *
 * 1. gets a fresh Idempotency-Key, kept in its variables: every retry, and the resume after a restart, sends the same
 *    key, so the server records it once;
 * 2. applies its optimistic change to the cache at once, keeping a snapshot;
 * 3. runs while online; offline it pauses, and resumes when the connection comes back;
 * 4. retries what can succeed on retry (no answer, 5xx, 429), with backoff;
 * 5. on a final failure, puts the snapshot back and shows a short toast.
 *
 * This file is free of React Native, so its behaviour is unit tested (test/mutations.test.ts).
 */

/** What a mutation's variables are, and what gets persisted while it's paused. */
export interface MutationVariables<TInput> {
  readonly input: TInput;
  readonly idempotencyKey: string;
}

/** The cache entries an optimistic change touched, as they were before it. JSON, so it persists with the mutation. */
export interface QuerySnapshot {
  readonly entries: readonly (readonly [QueryKey, unknown])[];
}

export interface MutationDefinition<TInput, TResult> {
  /** Unique, e.g. `['orders', 'ready']`. */
  readonly key: readonly [string, ...string[]];
  /** The API call. Pass `idempotencyKey` as the call's option (`api.x.y(input, { idempotencyKey })`). */
  readonly run: (input: TInput, request: { readonly idempotencyKey: string }) => Promise<TResult>;
  /** Applies the change to the cache before the server answers, and returns what to restore if it fails. */
  readonly optimistic?: (client: QueryClient, input: TInput) => Promise<QuerySnapshot | undefined>;
  /** Writes the server's answer into the cache (usually the whole updated resource). */
  readonly onSuccess?: (client: QueryClient, result: TResult, input: TInput) => void;
  /** Queries to refetch once it's settled either way. */
  readonly invalidate?: (input: TInput) => readonly QueryKey[];
  /**
   * The toast on failure. Return `null` to show none, when the screen handles that error itself (an approval
   * request opening the PIN pad, a sold-out entry greying out).
   */
  readonly errorMessage?: (error: ApiError, input: TInput) => string | null;
  /**
   * Mutations in one scope run one after another, in order, also when they replay after a drop (an order, then
   * its payment). Default `comandes`: everything in sequence. `null`: runs alone, in parallel.
   */
  readonly scope?: string | null;
  /**
   * How many times to retry a retryable failure. By default, a failure with no answer at all is retried for about
   * ten minutes (`NETWORK_RETRIES`), and any other retryable one 3 times. Set it for a change that's useless later
   * (an approval that expires, a card payment the member is waiting on); those also aren't persisted while in flight.
   */
  readonly retries?: number;
}

export interface MutationDependencies {
  readonly normalizeError: (error: unknown) => ApiError;
  readonly notifyError: (message: string, error: ApiError) => void;
}

/** Snapshots every cached query under these keys (prefixes), for `restoreSnapshot` to put back. */
export function takeSnapshot(client: QueryClient, ...queryKeys: readonly QueryKey[]): QuerySnapshot {
  return {
    entries: queryKeys.flatMap((queryKey) => client.getQueriesData({ queryKey })),
  };
}

export function restoreSnapshot(client: QueryClient, snapshot: QuerySnapshot): void {
  for (const [queryKey, data] of snapshot.entries) client.setQueryData(queryKey, data);
}

/**
 * The usual optimistic step: stop in-flight fetches that would overwrite it, snapshot, then update one query.
 *
 *     optimistic: (client, input) => optimisticUpdate(client, keys.orders.open(input.eventId), (orders) => …),
 */
export async function optimisticUpdate<T>(
  client: QueryClient,
  queryKey: QueryKey,
  update: (current: T | undefined) => T | undefined,
): Promise<QuerySnapshot> {
  await client.cancelQueries({ queryKey });
  const snapshot = takeSnapshot(client, queryKey);
  client.setQueryData<T>(queryKey, (current) => update(current));
  return snapshot;
}

export type DefinedMutationOptions<TInput, TResult> = MutationOptions<
  TResult,
  ApiError,
  MutationVariables<TInput>,
  QuerySnapshot | undefined
>;

const MAX_RETRY_DELAY = 15_000;

/**
 * Retries of a failure with no answer (`kind: 'network'`): with the waits capped at 15 s, about ten minutes. A crowded
 * network often fails requests while NetInfo still says online, so the mutation never pauses; without this, three
 * quick retries (7 s) and the change was rolled back, losing a sale whose cash was already taken. The Idempotency-Key
 * makes every retry safe.
 */
export const NETWORK_RETRIES = 40;

/** The mutation's meta: whether it's persisted while in flight (`query-client.ts`), not only while paused. */
export const PERSIST_IN_FLIGHT = 'persistInFlight';

export function mutationOptionsFor<TInput, TResult>(
  client: QueryClient,
  definition: MutationDefinition<TInput, TResult>,
  dependencies: MutationDependencies,
): DefinedMutationOptions<TInput, TResult> {
  const scope = definition.scope === undefined ? 'comandes' : definition.scope;
  return {
    mutationKey: definition.key,
    mutationFn: async (variables) => {
      try {
        return await definition.run(variables.input, { idempotencyKey: variables.idempotencyKey });
      } catch (error) {
        throw dependencies.normalizeError(error);
      }
    },
    onMutate: async (variables) =>
      definition.optimistic === undefined ? undefined : definition.optimistic(client, variables.input),
    onError: (error, variables, snapshot) => {
      if (snapshot !== undefined) {
        restoreSnapshot(client, snapshot);
        // The snapshot is what the screen showed before the change. Another member's change may have reached the
        // cache meanwhile (the socket), and putting the snapshot back hid it: fetch the server's truth again.
        for (const [queryKey] of snapshot.entries) void client.invalidateQueries({ queryKey, exact: true });
      }
      const message =
        definition.errorMessage === undefined ? errorMessage(error) : definition.errorMessage(error, variables.input);
      if (message !== null) dependencies.notifyError(message, error);
    },
    onSuccess: (result, variables) => {
      definition.onSuccess?.(client, result, variables.input);
    },
    onSettled: async (_result, _error, variables) => {
      const stale = definition.invalidate?.(variables.input) ?? [];
      await Promise.all(stale.map((queryKey) => client.invalidateQueries({ queryKey })));
    },
    retry: (failureCount, error) => {
      if (!isRetryable(error)) return false;
      if (definition.retries !== undefined) return failureCount < definition.retries;
      return failureCount < (error.kind === 'network' ? NETWORK_RETRIES : 3);
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY),
    networkMode: 'online',
    meta: { [PERSIST_IN_FLIGHT]: definition.retries === undefined },
    ...(scope === null ? {} : { scope: { id: scope } }),
  };
}

/** Registers a definition's options as the QueryClient's defaults for its key. */
export function registerMutation<TInput, TResult>(
  client: QueryClient,
  definition: MutationDefinition<TInput, TResult>,
  dependencies: MutationDependencies,
): void {
  const key: MutationKey = definition.key;
  client.setMutationDefaults(key, mutationOptionsFor(client, definition, dependencies));
}
