/**
 * The bar feature's mutations (ARCHITECTURE.md › Data), registered at startup by src/features/mutations.ts.
 *
 * The ticket changes («Llest», «Desfer», «Recollida») show at once through the queue's intents (model.ts ›
 * applyIntents): while a change is pending, paused offline or replaying after a restart, the queue lays it over the
 * server's data. They don't patch the shared open-orders cache, so a failure has nothing to restore over newer tickets
 * the socket delivered meanwhile: the intent simply goes, the ticket shows as the server has it, and a toast says why.
 * Every change carries its acting member (commands.ts).
 */
import { defineMutation, keys, optimisticUpdate, upsertOrder, type Event, type Order } from '@/api';

import * as commands from './commands.ts';
import { barClient } from './source.ts';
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

export const markTicketReady = defineMutation<TicketInput, Order>({
  key: [...TICKET_READY_KEY],
  run: (input, request) => commands.markTicketReady(barClient(), input, request),
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

export const undoTicketReady = defineMutation<TicketInput, Order>({
  key: [...TICKET_UNREADY_KEY],
  run: (input, request) => commands.undoTicketReady(barClient(), input, request),
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
});

export const dispatchOrder = defineMutation<DispatchInput, Order>({
  key: [...DISPATCH_KEY],
  run: (input, request) => commands.dispatchOrder(barClient(), input, request),
  onSuccess: (client, order) => {
    // An idempotent retry may replay the original take after the live stream already closed it.
    const current = client.getQueryData<Order>(keys.orders.detail(order.eventId, order.id));
    if (current === undefined || order.seq >= current.seq) upsertOrder(client, order);
  },
});

export const handOverOrder = defineMutation<HandOverInput, Order>({
  key: [...HAND_OVER_KEY],
  run: (input, request) => commands.handOverOrder(barClient(), input, request),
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
