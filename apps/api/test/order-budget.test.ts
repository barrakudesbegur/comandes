import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import { CUSTOMER_WEB_CLIENT_ID } from '../src/db/api-clients.ts';
import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { callRoom, queryRoom } from '../src/room/stub.ts';
import type { RoomCaller } from '../src/room/types.ts';
import { eventIdOf, managerCaller, person } from './event-fixtures.ts';
import { field, idempotencyKey, text } from './helpers.ts';
import {
  fakeStripe,
  line,
  ON_THE_SPOT,
  openNight,
  PICKUP,
  runAlarm,
  stripeSucceeded,
  TO_TABLE,
} from './order-fixtures.ts';

/**
 * W2a's rows-written budget (apps/api/ROWS.md › W2a): each order and payment command, called on the room the way the
 * Worker calls it (with an Idempotency-Key where the app sends one). A change that adds rows fails here.
 */

afterEach(() => {
  setPaymentsGatewayForTests(null);
});

const customerWeb = parseId('apiClient', CUSTOMER_WEB_CLIENT_ID);
if (customerWeb === undefined) throw new Error('The customer-web client id is malformed');
const CLIENT: RoomCaller = { kind: 'client', apiClientId: customerWeb, ip: '192.0.2.1' };

describe('rows written by orders and payments', () => {
  it('stays at a handful of rows from an order to its handover', async () => {
    const stripe = fakeStripe();
    const night = await openNight();
    const room = eventIdOf(night.eventId);
    const member = await person();
    const caller = managerCaller(member);
    const asMember = (key = true) => ({ caller, ...(key ? { idempotencyKey: idempotencyKey() } : {}) });
    const rows: Record<string, number> = {};

    // A bar sale on the spot, paid cash: the order, then the payment (plus the member's box, once).
    const spot = await callRoom(
      env,
      room,
      'orders.create',
      { lines: [line(night.aigua)], handover: ON_THE_SPOT },
      asMember(),
    );
    rows['create on the spot'] = spot.rowsWritten;
    const spotId = text(spot.value, 'order', 'id');
    const firstCash = await callRoom(
      env,
      room,
      'payments.create',
      { orderId: spotId, payment: { method: 'cash', amountCents: 150, tenderedCents: 200 } },
      asMember(),
    );
    rows['first cash payment (new member box)'] = firstCash.rowsWritten;

    // A delivery: placed, ready, taken, paid at the table (which hands it over).
    const placed = await callRoom(
      env,
      room,
      'orders.create',
      { lines: [line(night.cervesa, 2)], handover: TO_TABLE },
      asMember(),
    );
    rows['create a delivery'] = placed.rowsWritten;
    const orderId = text(placed.value, 'order', 'id');
    const ready = await callRoom(
      env,
      room,
      'orders.markTicketReady',
      { orderId, stationId: night.stationId },
      asMember(),
    );
    rows['ticket ready (order ready)'] = ready.rowsWritten;
    const take = await callRoom(env, room, 'orders.take', { orderIds: [orderId] }, asMember());
    rows['take'] = take.rowsWritten;
    const cash = await callRoom(
      env,
      room,
      'payments.create',
      { orderId, payment: { method: 'cash', amountCents: 600 } },
      asMember(),
    );
    rows['cash payment that hands it over'] = cash.rowsWritten;
    expect(field(cash.value, 'payment', 'status')).toBe('succeeded');

    // A pickup with limited stock, handed over after ready.
    const pizza = await callRoom(
      env,
      room,
      'orders.create',
      { lines: [line(night.pizza)], handover: PICKUP },
      asMember(),
    );
    rows['create with a limited entry'] = pizza.rowsWritten;
    const pizzaId = text(pizza.value, 'order', 'id');
    await callRoom(
      env,
      room,
      'orders.markTicketReady',
      { orderId: pizzaId, stationId: night.stationId },
      asMember(false),
    );
    const again = await callRoom(
      env,
      room,
      'orders.markTicketReady',
      { orderId: pizzaId, stationId: night.stationId },
      asMember(false),
    );
    rows['a ready ticket marked again'] = again.rowsWritten;
    const handOver = await callRoom(env, room, 'orders.handOver', { orderId: pizzaId }, asMember());
    rows['hand over'] = handOver.rowsWritten;

    // A customer's first order, paid now, then Stripe's webhook.
    const customer = await callRoom(
      env,
      room,
      'orders.create',
      { lines: [line(night.aigua, 2)], handover: PICKUP, paymentChoice: 'payNow', expectedTotalCents: 300 },
      { caller: CLIENT, idempotencyKey: idempotencyKey() },
    );
    rows['customer order paid now (new customer)'] = customer.rowsWritten;
    const succeeded = await stripeSucceeded(night.eventId, 'pi_test_1', 300);
    rows['Stripe: payment succeeded (placed, numbered)'] = succeeded.rowsWritten;

    // A manager's refund through Stripe, carried out by the outbox.
    const refundOrder = text(customer.value, 'order', 'id');
    const refund = await callRoom(
      env,
      room,
      'payments.refund',
      { orderId: refundOrder, ifMatch: 2, refund: { kind: 'amount', amountCents: 100, reason: 'complaint' } },
      { caller: managerCaller(night.owner), idempotencyKey: idempotencyKey() },
    );
    rows['refund (pending, Stripe)'] = refund.rowsWritten;
    await runAlarm(night.eventId);
    expect(stripe.refunds).toHaveLength(1);

    expect(rows).toEqual({
      'create on the spot': 3,
      'first cash payment (new member box)': 4,
      'create a delivery': 3,
      'ticket ready (order ready)': 3,
      take: 3,
      'cash payment that hands it over': 3,
      'create with a limited entry': 4,
      'hand over': 3,
      'a ready ticket marked again': 0,
      'customer order paid now (new customer)': 4,
      'Stripe: payment succeeded (placed, numbered)': 2,
      'refund (pending, Stripe)': 3,
    });
  });

  it('writes the outbox’s Stripe result as one order row and one log row', async () => {
    fakeStripe();
    const night = await openNight();
    const room = eventIdOf(night.eventId);
    const caller = managerCaller(night.owner);
    const placed = await callRoom(
      env,
      room,
      'orders.create',
      { lines: [line(night.aigua, 2)], handover: PICKUP, paymentChoice: 'payNow', expectedTotalCents: 300 },
      { caller: CLIENT, idempotencyKey: idempotencyKey() },
    );
    const orderId = text(placed.value, 'order', 'id');
    await stripeSucceeded(night.eventId, 'pi_test_1', 300);
    await callRoom(
      env,
      room,
      'payments.refund',
      { orderId, ifMatch: 2, refund: { kind: 'amount', amountCents: 100, reason: 'complaint' } },
      { caller, idempotencyKey: idempotencyKey() },
    );
    const refundId = text(await queryRoom(env, room, 'orders.get', { orderId }, caller), 'refunds', 0, 'id');
    const result = await callRoom(
      env,
      room,
      'payments.outboxResult',
      { kind: 'refund', orderId, refundId, stripeRefundId: 're_x', status: 'succeeded' },
      { caller: { kind: 'system' } },
    );
    expect(result.rowsWritten).toBe(2);
  });
});
