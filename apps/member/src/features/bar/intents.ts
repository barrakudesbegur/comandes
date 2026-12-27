import { useMutationState, type MutationKey } from '@tanstack/react-query';
import { z } from 'zod';

import { LineId, OrderId, StationId } from '@comandes/contract';

import type { TicketIntent } from './model.ts';
import { BAR_MUTATION_PREFIX, DISPATCH_KEY, HAND_OVER_KEY, TICKET_READY_KEY, TICKET_UNREADY_KEY } from './mutations.ts';

/**
 * The bar's changes still on their way to the API (pending, paused offline, or restored after a restart), oldest
 * first, as intents for the queue to lay over the server's data (model.ts › applyIntents). Their variables come from
 * storage after a restart, so they're checked with Zod like any other storage read.
 */
const LineIds = z.array(LineId).optional();
const TicketVariables = z.object({
  input: z.object({
    orderId: OrderId,
    stationId: StationId,
    lineIds: LineIds,
    version: z.int().positive().optional(),
    dispatch: z.literal(true).optional(),
  }),
});
const OrderVariables = z.object({ input: z.object({ orderId: OrderId, lineIds: LineIds }) });

function sameKey(a: readonly unknown[] | undefined, b: readonly string[]): boolean {
  return a?.length === b.length && a.every((part, index) => part === b[index]);
}

interface MutationLike {
  readonly options: { readonly mutationKey?: MutationKey };
  readonly state: { readonly variables: unknown };
}

function intentOf(mutation: MutationLike): TicketIntent | undefined {
  const key = mutation.options.mutationKey;
  const variables = mutation.state.variables;
  if (sameKey(key, TICKET_READY_KEY) || sameKey(key, TICKET_UNREADY_KEY)) {
    const parsed = TicketVariables.safeParse(variables);
    if (!parsed.success) return undefined;
    const { orderId, stationId, lineIds, version } = parsed.data.input;
    if (sameKey(key, TICKET_UNREADY_KEY)) {
      if (version === undefined) return undefined;
      return {
        kind: 'unready',
        orderId,
        stationId,
        ...(lineIds === undefined ? {} : { lineIds }),
        version,
      };
    }
    return {
      kind: 'ready',
      orderId,
      stationId,
      ...(lineIds === undefined ? {} : { lineIds }),
      ...(parsed.data.input.dispatch === true ? { dispatch: true } : {}),
    };
  }
  if (sameKey(key, DISPATCH_KEY)) {
    const parsed = OrderVariables.safeParse(variables);
    return parsed.success ? { kind: 'dispatch', orderId: parsed.data.input.orderId } : undefined;
  }
  if (sameKey(key, HAND_OVER_KEY)) {
    const parsed = OrderVariables.safeParse(variables);
    if (!parsed.success) return undefined;
    const { orderId, lineIds } = parsed.data.input;
    return { kind: 'handOver', orderId, ...(lineIds === undefined ? {} : { lineIds }) };
  }
  return undefined;
}

interface PendingIntent {
  readonly intent: TicketIntent | undefined;
  readonly submittedAt: number;
}

export function usePendingIntents(): readonly TicketIntent[] {
  const pending = useMutationState<PendingIntent>({
    filters: { mutationKey: [BAR_MUTATION_PREFIX], status: 'pending' },
    select: (mutation) => ({ intent: intentOf(mutation), submittedAt: mutation.state.submittedAt }),
  });
  return [...pending]
    .sort((a, b) => a.submittedAt - b.submittedAt)
    .flatMap((entry) => (entry.intent === undefined ? [] : [entry.intent]));
}
