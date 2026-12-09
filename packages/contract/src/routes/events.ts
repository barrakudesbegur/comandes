import { z } from 'zod';

import { operation } from '../base.ts';
import { idempotencyHeaders, memberHeaders, page, pageQuery } from '../http.ts';
import { EventId, text } from '../primitives.ts';
import { Customer } from '../resources/customer.ts';
import { Event, EventInput, EventPatch, EventStatus } from '../resources/event.ts';
import { KnownMember, RosterMember } from '../resources/member.ts';
import { customerParams, eventParams, managerParams } from './params.ts';

/** Events, as members and admins manage them. Open, close, settings and managers also by the event’s managers. */

const headers = z.object(memberHeaders);

export const listEvents = operation({
  method: 'GET',
  path: '/events',
  operationId: 'listEvents',
  summary: 'List events',
  description: 'Admins see every event; other members the events they can work at. Newest first.',
  tag: 'Events',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ query: z.object({ status: EventStatus.exactOptional(), ...pageQuery }) }))
  .output(page(Event));

export const createEvent = operation({
  method: 'POST',
  path: '/events',
  operationId: 'createEvent',
  summary: 'Create an event',
  description:
    'A new event starts as a `draft`. Copy an earlier event’s menu, stations and venue map with `copy-from`.',
  tag: 'Events',
  auth: ['member'],
  access: 'admin',
  successStatus: 201,
  problems: ['approvalRequired', 'conflict', 'idempotencyKeyMissing', 'idempotencyKeyReused', 'idempotencyKeyInUse'],
})
  .input(z.object({ headers: z.object({ ...idempotencyHeaders, ...memberHeaders }), body: EventInput }))
  .output(Event);

export const getEventSettings = operation({
  method: 'GET',
  path: '/events/{eventId}/settings',
  operationId: 'getEventSettings',
  summary: 'Get an event, with its settings',
  description: 'Everything `GET /events/{eventId}` has, plus the settings members edit and the managers.',
  tag: 'Events',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(Event);

export const updateEvent = operation({
  method: 'PATCH',
  path: '/events/{eventId}',
  operationId: 'updateEvent',
  summary: 'Change an event’s settings',
  description:
    'Name, dates, the venue address (for Stripe Terminal), VAT, the unpaid-order limits, rate limits, notices. ' +
    'Changing the venue address or the name also updates the event’s Stripe Terminal Location, once it has one: an ' +
    'address Stripe can’t take gets `validation` on `venueAddress`, and nothing is saved while Stripe can’t be reached. ' +
    '`onlinePaymentProvider` switches who customers pay with on their phone, at once (ADR 0015, 0017).',
  tag: 'Events',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'conflict', 'paymentProviderUnavailable', 'featureDisabled'],
})
  .input(z.object({ params: eventParams, headers, body: EventPatch }))
  .output(Event);

export const COPY_PARTS = ['menu', 'stations', 'venueMap', 'collaborators'] as const;

export const copyEventFrom = operation({
  method: 'POST',
  path: '/events/{eventId}/copy-from',
  operationId: 'copyEventFrom',
  summary: 'Copy from another event',
  description:
    'Copies the menu, stations, venue map and collaborators (or the parts named) from another event into this draft. ' +
    'Table ids are kept, and the venue map brings the `tableLinkTemplate` with it, so printed QR codes keep working. ' +
    'Collaborators come with their allowances and nothing given yet, since what they were given is counted from orders.',
  tag: 'Events',
  auth: ['member'],
  access: 'admin',
  problems: ['approvalRequired', 'eventNotOpen', 'conflict'],
})
  .input(
    z.object({
      params: eventParams,
      headers,
      body: z.object({
        sourceEventId: EventId,
        parts: z.array(z.enum(COPY_PARTS)).min(1).exactOptional().meta({ description: 'Default: all.' }),
      }),
    }),
  )
  .output(Event);

function lifecycle(command: 'open' | 'close' | 'reopen', summary: string, description: string) {
  // Opening needs the organization (the seller customers see): without it, `conflict`.
  return operation({
    method: 'POST',
    path: `/events/{eventId}/${command}`,
    operationId: `${command}Event`,
    summary,
    description,
    tag: 'Events',
    auth: ['member'],
    access: 'manager',
    problems: ['approvalRequired', 'eventNotOpen', 'conflict'],
  })
    .input(z.object({ params: eventParams, headers }))
    .output(Event);
}

export const openEvent = lifecycle(
  'open',
  'Open the event',
  'From `draft`. Everyday work and customer orders happen only while it’s open. Refused (`conflict`) until the ' +
    'organization is filled in.',
);

export const closeEvent = lifecycle(
  'close',
  'Close the event',
  'From `open`. Leftover placed and ready orders close as handed over (`autoClosed`), orders paid now still waiting ' +
    'expire, shared devices expire and invitations for this event alone end. Managers then count the cash boxes, and ' +
    'the final report goes out.',
);

export const reopenEvent = lifecycle('reopen', 'Reopen the event', 'From `closed`, to fix a mistake. Audited.');

export const setCustomerOrdering = operation({
  method: 'PUT',
  path: '/events/{eventId}/customer-ordering',
  operationId: 'setCustomerOrdering',
  summary: 'Pause or resume customer orders',
  description: 'While paused, new customer orders get `orderingPaused`. Member orders still work.',
  tag: 'Events',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired', 'eventNotOpen'],
})
  .input(
    z.object({
      params: eventParams,
      headers,
      body: z.object({ paused: z.boolean(), message: text(120).exactOptional() }),
    }),
  )
  .output(Event);

export const putManager = operation({
  method: 'PUT',
  path: '/events/{eventId}/managers/{memberId}',
  operationId: 'putManager',
  summary: 'Name a manager',
  description: 'By an admin or another manager of the event. Harmless if they already are.',
  tag: 'Events',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: managerParams, headers }))
  .output(Event);

export const deleteManager = operation({
  method: 'DELETE',
  path: '/events/{eventId}/managers/{memberId}',
  operationId: 'deleteManager',
  summary: 'Remove a manager',
  tag: 'Events',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: managerParams, headers }))
  .output(Event);

export const getRoster = operation({
  method: 'GET',
  path: '/events/{eventId}/roster',
  operationId: 'getRoster',
  summary: 'List who can work at the event',
  description: 'For a shared device’s name picker: every member who can work at the event, by short name.',
  tag: 'Events',
  auth: ['member'],
  access: 'everyday',
  problems: [],
})
  .input(z.object({ params: eventParams }))
  .output(z.object({ members: z.array(RosterMember) }));

export const listKnownMembers = operation({
  method: 'GET',
  path: '/events/{eventId}/known-members',
  operationId: 'listKnownMembers',
  summary: 'List the members comandes knows',
  description:
    'Every active member, with whether each can already work at this event and manages it: what the member ' +
    'picker searches when a manager names a manager, invites someone or assigns tables. Disabled members are left out.',
  tag: 'Members',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: eventParams, headers }))
  .output(z.object({ members: z.array(KnownMember) }));

export const listCustomers = operation({
  method: 'GET',
  path: '/events/{eventId}/customers',
  operationId: 'listCustomers',
  summary: 'List customers',
  tag: 'Customers',
  auth: ['member'],
  access: 'manager',
  problems: [],
})
  .input(z.object({ params: eventParams, query: z.object({ blocked: z.boolean().exactOptional(), ...pageQuery }) }))
  .output(page(Customer));

export const blockCustomer = operation({
  method: 'POST',
  path: '/events/{eventId}/customers/{customerId}/block',
  operationId: 'blockCustomer',
  summary: 'Block a customer',
  description: 'A blocked customer’s new orders are refused (`customerBlocked`). Their open orders stay.',
  tag: 'Customers',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: customerParams, headers }))
  .output(Customer);

export const unblockCustomer = operation({
  method: 'POST',
  path: '/events/{eventId}/customers/{customerId}/unblock',
  operationId: 'unblockCustomer',
  summary: 'Unblock a customer',
  tag: 'Customers',
  auth: ['member'],
  access: 'manager',
  problems: ['approvalRequired'],
})
  .input(z.object({ params: customerParams, headers }))
  .output(Customer);
