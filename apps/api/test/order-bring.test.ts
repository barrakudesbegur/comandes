import { describe, expect, it } from 'vitest';

import { type MemberId, parseId, type TableId } from '@comandes/domain';

import { planPushes } from '../src/integrations/push/planner.ts';
import type { LogEntry } from '../src/room/types.ts';
import { eventIdOf, lastLogEntries, person } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  entryOfType,
  expectProblem,
  line,
  memberOrder,
  type Night,
  openNight,
  orderAction,
  TABLE_ID,
  TO_TABLE,
  version,
} from './order-fixtures.ts';

/**
 * A pickup can be brought (ADR 0014): a pickup may say where the customer will be, and a member can turn it into a
 * delivery there (`POST …/bring`), before it's ready or after it waited, taking what's ready in the same step.
 */

const PICKUP_AT_TABLE = { kind: 'pickup', destination: { kind: 'table', tableId: TABLE_ID } } as const;

function bring(night: Night, orderId: string, json?: Record<string, unknown>, member = night.owner) {
  return orderAction(member, night.eventId, orderId, 'bring', json === undefined ? {} : { json });
}

function ready(night: Night, orderId: string) {
  return orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`);
}

async function pickupOrder(night: Night, handover: Record<string, unknown> = PICKUP_AT_TABLE) {
  const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.cervesa)], handover });
  expectStatus(placed, 201);
  return field(placed.body, 'order');
}

/** The last command's entries: type, the webhook's type and change, and whether the ready board moved. */
async function lastChanges(eventId: string) {
  return (await lastLogEntries(eventId)).map((entry) => {
    const webhook = field(entry, 'webhook');
    const board = field(entry, 'public');
    return {
      type: text(entry, 'type'),
      ...(webhook === undefined ? {} : { webhook: text(webhook, 'type'), change: field(webhook, 'data', 'change') }),
      ...(board === undefined ? {} : { board: field(board, 'change') }),
    };
  });
}

describe('a pickup with a location', () => {
  it('keeps the table and its label from a customer’s order, and refuses a table not on the map', async () => {
    const night = await openNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP_AT_TABLE,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    expectStatus(placed, 201);
    expect(field(placed.body, 'order')).toMatchObject({
      handover: { kind: 'pickup', destination: { kind: 'table', tableId: TABLE_ID, tableLabel: '12' } },
      number: 1,
    });

    const unknown = await memberOrder(night.owner, night.eventId, {
      lines: [line(night.aigua)],
      handover: { kind: 'pickup', destination: { kind: 'table', tableId: 'zzzzz' } },
    });
    expectProblem(unknown, 422, 'unknownTable');
  });

  it('takes a place in words too, and none at all as before', async () => {
    const night = await openNight();
    const atPlace = await pickupOrder(night, { kind: 'pickup', destination: { kind: 'place', place: 'Escenari' } });
    expect(field(atPlace, 'handover')).toEqual({ kind: 'pickup', destination: { kind: 'place', place: 'Escenari' } });
    const plain = await pickupOrder(night, { kind: 'pickup' });
    expect(field(plain, 'handover')).toEqual({ kind: 'pickup' });
  });
});

describe('bringing a pickup', () => {
  it('after it waited ready: a delivery to its table, taken in one step, off the ready board', async () => {
    const night = await openNight();
    const order = await pickupOrder(night);
    const orderId = text(order, 'id');
    expect(field((await ready(night, orderId)).body, 'status')).toBe('ready');

    const brought = await bring(night, orderId, { take: true });
    expectStatus(brought, 200);
    expect(brought.body).toMatchObject({
      number: 1,
      status: 'ready',
      handover: {
        kind: 'delivery',
        destination: { kind: 'table', tableId: TABLE_ID, tableLabel: '12' },
        fromPickup: { memberId: night.owner.id },
      },
      taken: { memberId: night.owner.id },
      lines: [{ taken: { memberId: night.owner.id } }],
    });
    const lineId = text(brought.body, 'lines', 0, 'id');
    expect(await lastChanges(night.eventId)).toEqual([
      {
        type: 'order.handover_changed',
        webhook: 'order.updated',
        change: { type: 'order.handover_changed', lineIds: [lineId] },
        board: { kind: 'gone', number: 1 },
      },
      { type: 'order.taken', webhook: 'order.taken', change: { type: 'order.taken', lineIds: [lineId] } },
    ]);
    const [switched] = await lastLogEntries(night.eventId);
    expect(field(switched, 'public', 'readyBoard')).toEqual({ ready: [], preparing: [] });

    // Asking again changes nothing.
    const again = await bring(night, orderId, { take: true });
    expectStatus(again, 200);
    expect(version(again.body)).toBe(version(brought.body));

    // It's handed over at the table like any delivery.
    const handed = await orderAction(night.owner, night.eventId, orderId, 'hand-over');
    expect(handed.body).toMatchObject({ status: 'handedOver' });
  });

  it('straight away, before it’s ready: switched with nothing to take, and the board lets go of the number', async () => {
    const night = await openNight();
    const orderId = text(await pickupOrder(night), 'id');
    const brought = await bring(night, orderId, { take: true });
    expectStatus(brought, 200);
    expect(brought.body).toMatchObject({ status: 'placed', handover: { kind: 'delivery' } });
    expect(field(brought.body, 'taken')).toBeUndefined();
    expect(await lastChanges(night.eventId)).toEqual([
      {
        type: 'order.handover_changed',
        webhook: 'order.updated',
        change: { type: 'order.handover_changed', lineIds: [] },
        board: { kind: 'gone', number: 1 },
      },
    ]);
    // Ready later: a delivery's ready, for the members who bring it, and no board.
    await ready(night, orderId);
    const readyEntry = entryOfType(await lastLogEntries(night.eventId), 'order.ready');
    expect(field(readyEntry, 'public')).toBeUndefined();
  });

  it('goes where the member says when the pickup didn’t say, and refuses nowhere, both, or an unknown table', async () => {
    const night = await openNight();
    const orderId = text(await pickupOrder(night, { kind: 'pickup' }), 'id');

    expectProblem(await bring(night, orderId), 400, 'validation');
    expectProblem(await bring(night, orderId, { tableId: TABLE_ID, place: 'Escenari' }), 400, 'validation');
    expectProblem(await bring(night, orderId, { tableId: 'zzzzz' }), 422, 'unknownTable');

    const brought = await bring(night, orderId, { place: 'Al costat de l’escenari' });
    expectStatus(brought, 200);
    expect(field(brought.body, 'handover')).toMatchObject({
      kind: 'delivery',
      destination: { kind: 'place', place: 'Al costat de l’escenari' },
    });
  });

  it('refuses a delivery placed as one, and a stale If-Match', async () => {
    const night = await openNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua)], handover: TO_TABLE });
    expectProblem(await bring(night, text(placed.body, 'order', 'id')), 409, 'invalidTransition');

    const order = await pickupOrder(night);
    const stale = await orderAction(night.owner, night.eventId, text(order, 'id'), 'bring', {
      version: version(order) + 1,
    });
    expectProblem(stale, 412, 'versionConflict');
    expect(field(stale.body, 'currentVersion')).toBe(version(order));
  });

  it('is any member’s, never the customer’s, and the customer reads it on their own order', async () => {
    const night = await openNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP_AT_TABLE,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    const orderId = text(placed.body, 'order', 'id');
    const token = text(placed.body, 'customer', 'token');

    const byCustomer = await call(`/events/${night.eventId}/orders/${orderId}/bring`, {
      method: 'POST',
      headers: customerHeaders(token),
      json: {},
    });
    expect([401, 403]).toContain(byCustomer.status);

    const jo = await person();
    expectStatus(await bring(night, orderId, {}, jo), 200);
    const mine = await call(`/events/${night.eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(field(mine.body, 'handover')).toMatchObject({ kind: 'delivery', fromPickup: { memberId: jo.id } });
    expect(field(entryOfType(await lastLogEntries(night.eventId), 'order.handover_changed'), 'customer')).toMatchObject(
      {
        message: { type: 'order.updated' },
      },
    );
  });
});

// Pushes ---------------------------------------------------------------------------------------------------------

const EVENT = eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa');
const ORDER = 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa';
const CUSTOMER = 'cus_01jfaaaaaaaaaaaaaaaaaaaaaa';
const MEMBER = 'mem_01jfaaaaaaaaaaaaaaaaaaaaaa';
const RUNNER = 'mem_01jfbbbbbbbbbbbbbbbbbbbbbb';
const READY_AT = '2026-12-27T21:00:00.000Z';

function member(raw: string): MemberId {
  const parsed = parseId('member', raw);
  if (parsed === undefined) throw new Error(raw);
  return parsed;
}

const context = {
  eventId: EVENT,
  slug: 'quina-2026',
  assignedTo: (tableId: TableId) => (tableId === 'b3b3b' ? [member(RUNNER), member(MEMBER)] : []),
};

/** A pickup brought to B3 at `at`, its beer ready since `READY_AT`, carried by `taken` if anyone. */
function broughtEntry(type: LogEntry['type'], at: string, taken?: { memberId: string; at: string }): LogEntry {
  const order = {
    id: ORDER,
    number: 23,
    status: 'ready',
    channel: 'customer',
    customerId: CUSTOMER,
    handover: {
      kind: 'delivery',
      destination: { kind: 'table', tableId: 'b3b3b', tableLabel: 'B3' },
      fromPickup: { memberId: MEMBER, at },
    },
    tickets: [],
    ...(taken === undefined ? {} : { taken }),
    lines: [
      {
        quantity: 1,
        lineName: { one: 'Estrella', other: 'Estrelles' },
        readyAt: READY_AT,
        ...(taken === undefined ? {} : { taken }),
      },
    ],
  };
  const customerId = parseId('customer', CUSTOMER);
  if (customerId === undefined) throw new Error('id');
  return {
    seq: 10,
    at,
    type,
    actor: { kind: 'system' },
    members: { type: 'order.upserted', order, change: { type } },
    customer: { customerId, message: { type: 'order.updated', order } },
  };
}

describe('pushes for a pickup brought', () => {
  it('after it waited: «No t’hem vist» to the customer, and the table’s other members bring it', () => {
    const at = '2026-12-27T21:06:00.000Z';
    const jobs = planPushes(broughtEntry('order.handover_changed', at), context);
    expect(jobs).toEqual([
      {
        kind: 'member',
        target: { kind: 'members', memberIds: [member(RUNNER), member(MEMBER)], exceptMemberId: member(MEMBER) },
        data: { kind: 'order.ready', eventId: EVENT, orderId: ORDER },
        text: { title: 'La 23 va a la taula B3', body: 'Ningú l’ha vinguda a buscar. Porta-la.' },
        collapseId: `order:${ORDER}`,
      },
      {
        kind: 'customer',
        customerId: CUSTOMER,
        payload: {
          title: 'No t’hem vist',
          body: 'Te la portem a la taula B3.',
          url: `/quina-2026/comanda/${ORDER}`,
          tag: ORDER,
        },
      },
    ]);
  });

  it('straight away: «Te la portem», and members hear nothing more when the one who switched it carries it', () => {
    const at = '2026-12-27T21:00:20.000Z';
    const taken = { memberId: MEMBER, at };
    const switched = planPushes(broughtEntry('order.handover_changed', at, taken), context);
    expect(switched).toEqual([
      {
        kind: 'customer',
        customerId: CUSTOMER,
        payload: {
          title: 'La teva comanda 23',
          body: 'Te la portem a la taula B3.',
          url: `/quina-2026/comanda/${ORDER}`,
          tag: ORDER,
        },
      },
    ]);
    // The take in the same step: no «De camí» to replace «Te la portem», and nothing for members (no silent pushes).
    const took = planPushes(broughtEntry('order.taken', at, taken), context);
    expect(took).toEqual([]);
  });
});
