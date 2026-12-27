import { MutationObserver, type QueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { OrderId as OrderIdSchema } from '@comandes/contract';
import type { OrderId } from '@comandes/domain';

import type { ApiError, MutationDefinition, Order } from '@/api';
import type { MutationVariables } from '@/api/mutation-core';

// Existing order edits and sales use the default queue. Join it if the same order is still being
// paid or released, including actions restored from the previous tablet build.
const PendingOrder = z.object({
  input: z.object({
    orderId: OrderIdSchema.optional(),
    orderIds: z.array(OrderIdSchema).optional(),
    target: z.object({ orderId: OrderIdSchema.optional() }).optional(),
  }),
});

function deliveryScope(client: QueryClient, orderId: OrderId): string {
  const waiting = client
    .getMutationCache()
    .findAll({ status: 'pending' })
    .some((mutation) => {
      if (mutation.options.scope?.id !== 'comandes') return false;
      const pending = PendingOrder.safeParse(mutation.state.variables).data?.input;
      return (
        pending?.orderId === orderId ||
        pending?.target?.orderId === orderId ||
        pending?.orderIds?.includes(orderId) === true
      );
    });
  return waiting ? 'comandes' : `bar:${orderId}`;
}

/**
 * One queue per delivery. A slow response to «Llest» must not hold up the next table, but «Enviar» and undo
 * for that same order must wait their turn. The registered defaults still handle retries, persistence and errors.
 * TanStack persists the scope with the mutation, including when a tablet restarts offline.
 */
export async function submitDelivery<T extends { readonly orderId: OrderId }>(
  client: QueryClient,
  change: MutationDefinition<T, Order>,
  input: T,
  idempotencyKey: string,
): Promise<Order> {
  const observer = new MutationObserver<Order, ApiError, MutationVariables<T>>(client, {
    mutationKey: change.key,
    scope: { id: deliveryScope(client, input.orderId) },
  });
  try {
    return await observer.mutate({ input, idempotencyKey });
  } finally {
    observer.reset();
  }
}
