import { useMutation, type MutateOptions } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';

import { haptics } from '@/platform/haptics';
import { toast } from '@/ui/toast-store';

import { toApiError } from './client.ts';
import { isConflict, type ApiError } from './errors.ts';
import {
  registerMutation,
  type MutationDefinition,
  type MutationVariables,
  type QuerySnapshot,
} from './mutation-core.ts';
import { queryClient } from './query-client.ts';

export { optimisticUpdate, restoreSnapshot, takeSnapshot, type MutationDefinition } from './mutation-core.ts';

/**
 * Defines a mutation and registers it with the app's QueryClient. Call it at a module's top level (each feature's
 * `mutations.ts`), and list that module in src/features/mutations.ts, so every definition is registered before the
 * persisted cache is restored and paused mutations resume.
 *
 *     export const markReady = defineMutation({
 *       key: ['orders', 'ready'],
 *       run: (input: ReadyInput, { idempotencyKey }) => api.orders.ready({ params: input }, { idempotencyKey }),
 *       optimistic: (client, input) => optimisticUpdate(client, keys.orders.open(input.eventId), (orders) => …),
 *       onSuccess: (client, order) => upsertOrder(client, order),
 *     });
 *
 *     const ready = useOptimisticMutation(markReady);
 *     ready.mutate({ eventId, orderId, stationId });
 */
export function defineMutation<TInput, TResult>(
  definition: MutationDefinition<TInput, TResult>,
): MutationDefinition<TInput, TResult> {
  registerMutation(queryClient, definition, {
    normalizeError: toApiError,
    notifyError: (message, error) => {
      // A race lost to another member (the order moved on, a version changed) warns; anything else is a failure.
      if (isConflict(error)) haptics.warning();
      else haptics.error();
      toast.error(message);
    },
  });
  return definition;
}

export function newIdempotencyKey(): string {
  return randomUUID();
}

type CallOptions<TInput, TResult> = MutateOptions<
  TResult,
  ApiError,
  MutationVariables<TInput>,
  QuerySnapshot | undefined
>;

/**
 * Runs a defined mutation from a component. Each `mutate` is one attempt with its own Idempotency-Key; the retries
 * and a resume after a restart reuse it. Per-call callbacks run after the definition's (the toast, the rollback).
 */
export function useOptimisticMutation<TInput, TResult>(definition: MutationDefinition<TInput, TResult>) {
  const mutation = useMutation<TResult, ApiError, MutationVariables<TInput>, QuerySnapshot | undefined>({
    mutationKey: definition.key,
  });
  return {
    status: mutation.status,
    isPending: mutation.isPending,
    isPaused: mutation.isPaused,
    isError: mutation.isError,
    error: mutation.error,
    data: mutation.data,
    reset: mutation.reset,
    mutate: (input: TInput, options?: CallOptions<TInput, TResult>): void => {
      mutation.mutate({ input, idempotencyKey: newIdempotencyKey() }, options);
    },
    mutateAsync: (input: TInput, options?: CallOptions<TInput, TResult>): Promise<TResult> =>
      mutation.mutateAsync({ input, idempotencyKey: newIdempotencyKey() }, options),
  };
}
