/**
 * The bar feature's mutations (ARCHITECTURE.md › Data), registered at startup by src/features/mutations.ts.
 *
 * The ticket changes («Llest», «Desfer», «Recollida») show at once through the queue's intents (model.ts ›
 * applyIntents): while a change is pending, paused offline or replaying after a restart, the queue lays it over the
 * server's data. They don't patch the shared open-orders cache, so a failure has nothing to restore over newer tickets
 * the socket delivered meanwhile: the intent simply goes, the ticket shows as the server has it, and a toast says why.
 * Every change carries its acting member (commands.ts).
 */
import {
  api,
  defineMutation,
  errorMessage,
  keys,
  optimisticUpdate,
  queryClient,
  upsertOrder,
  type ApiError,
  type Event,
  type Order,
} from '@/api';
import { toast } from '@/ui/toast-store';

import * as commands from './commands.ts';
import { barClient } from './source.ts';
import { tb } from './strings.ts';
import type {
  CustomerOrderingInput,
  DispatchInput,
  EnrolInput,
  HandOverInput,
  SharedDeviceEnrolled,
  TicketInput,
} from './types.ts';

/** Every bar mutation's key starts with this, so the queue can find the pending ones. */
export const BAR_MUTATION_PREFIX = 'bar';

export const TICKET_READY_KEY = [BAR_MUTATION_PREFIX, 'ticketReady'] as const;
export const TICKET_UNREADY_KEY = [BAR_MUTATION_PREFIX, 'ticketUnready'] as const;
export const DISPATCH_KEY = [BAR_MUTATION_PREFIX, 'dispatch'] as const;
export const HAND_OVER_KEY = [BAR_MUTATION_PREFIX, 'handOver'] as const;

// A stale button from a second tablet is normal. Fetch just that order, even when the live update was missed.
// Never repeat the write against a newer balance or give the second tablet an undo for someone else's dispatch.
function barError(error: ApiError, input: TicketInput | DispatchInput | HandOverInput): string | null {
  const conflict = error.is('versionConflict') || error.is('invalidTransition');
  // If only the first write of a delivery succeeded, recover the ready tray on the shelf.
  if (!conflict && !('dispatch' in input)) return errorMessage(error);
  const { eventId, orderId } = input;
  const detail = keys.orders.detail(eventId, orderId);
  const current = queryClient.getQueryData<Order>(detail);
  if (conflict) {
    if (current?.taken !== undefined || current?.status === 'handedOver') {
      toast.info(tb.ticket.alreadyMoved(current.number, current.status === 'handedOver'));
    } else {
      toast.info(tb.ticket.updatedElsewhere);
    }
  }
  void api.orders.get({ params: { eventId, orderId } }).then(
    (order) => {
      upsertOrder(queryClient, order);
    },
    () => {
      void queryClient.invalidateQueries({ queryKey: keys.orders.open(eventId) });
    },
  );
  return conflict ? null : errorMessage(error);
}

export const markTicketReady = defineMutation<TicketInput, Order>({
  key: [...TICKET_READY_KEY],
  run: (input, request) => commands.markTicketReady(barClient(), input, request),
  errorMessage: barError,
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

export const undoTicketReady = defineMutation<TicketInput, Order>({
  key: [...TICKET_UNREADY_KEY],
  // A pre-upgrade queued undo has no revision. Refresh instead of undoing another tablet's work.
  run: (input, request) =>
    input.version === undefined
      ? api.orders.get({ params: { eventId: input.eventId, orderId: input.orderId } })
      : commands.undoTicketReady(barClient(), input, request),
  errorMessage: barError,
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

export const dispatchOrder = defineMutation<DispatchInput, Order>({
  key: [...DISPATCH_KEY],
  run: (input, request) => commands.dispatchOrder(barClient(), input, request),
  errorMessage: barError,
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

export const handOverOrder = defineMutation<HandOverInput, Order>({
  key: [...HAND_OVER_KEY],
  run: (input, request) => commands.handOverOrder(barClient(), input, request),
  errorMessage: barError,
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

/** The «Comandes de clients» switch. The event is one small object, so it's patched in the cache directly. */
export const setCustomerOrdering = defineMutation<CustomerOrderingInput, Event>({
  key: [BAR_MUTATION_PREFIX, 'customerOrdering'],
  run: (input, request) => commands.setCustomerOrdering(barClient(), input, request),
  optimistic: (client, input) =>
    optimisticUpdate<Event>(client, keys.event.detail(input.eventId), (event) =>
      event === undefined ? undefined : { ...event, customerOrdering: { paused: input.paused } },
    ),
  onSuccess: (client, event, input) => {
    client.setQueryData(keys.event.detail(input.eventId), event);
  },
  // An approval lasts two minutes: retrying later than that only fails again.
  retries: 1,
});

/**
 * Enrolling this device as the station's shared device. Not optimistic: it's a setup step that needs the API's
 * answer (the device's own session) before anything else can happen.
 */
export const enrolSharedDevice = defineMutation<EnrolInput, SharedDeviceEnrolled>({
  key: [BAR_MUTATION_PREFIX, 'enrol'],
  run: (input, request) => commands.enrolSharedDevice(barClient(), input, request),
  scope: null,
  retries: 1,
});
