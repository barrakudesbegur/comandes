import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { config } from '../src/env.ts';
import { setPaycometGatewayForTests, setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { type AlarmHost, alarmTasks } from '../src/room/alarms.ts';
import type { EventRoom } from '../src/room/event-room.ts';
import { RoomIdempotency } from '../src/room/idempotency.ts';
import { EventLog } from '../src/room/log.ts';
import { RoomSql } from '../src/room/sql.ts';
import { RoomState } from '../src/room/state.ts';
import { roomFor } from '../src/room/stub.ts';
import { eventIdOf } from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  customerHeaders,
  customerOrder,
  fakeStripe,
  getOrder,
  line,
  memberOrder,
  type Night,
  PICKUP,
  runAlarm,
  TO_TABLE,
  version,
} from './order-fixtures.ts';
import { fakePaycomet, paycometNight, paycometPaid, paycometRefused, redirectOf } from './paycomet-fixtures.ts';

/**
 * PAYCOMET's edge cases (ADR 0015), from the code review of P1: a success after a refusal that only polling can find,
 * refunds that must never go out twice, and a pay QR's page that mustn't outlive its pay token.
 */

beforeEach(() => {
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  setPaycometGatewayForTests(null);
  setPaymentsGatewayForTests(null);
});

async function paidOrder(night: Night): Promise<{ orderId: string; token: string; ref: string }> {
  const placed = await customerOrder(night.eventId, {
    lines: [line(night.cervesa, 2)],
    handover: PICKUP,
    paymentChoice: 'payNow',
    paymentProvider: 'paycomet',
    expectedTotalCents: 600,
  });
  expectStatus(placed, 201);
  return {
    orderId: text(placed.body, 'order', 'id'),
    token: text(placed.body, 'customer', 'token'),
    ref: redirectOf(placed.body, 'redirect').ref,
  };
}

async function refund(night: Night, orderId: string, amountCents: number): Promise<Call> {
  const order = await getOrder(night.owner, night.eventId, orderId);
  const result = await call(`/events/${night.eventId}/orders/${orderId}/refunds`, {
    method: 'POST',
    headers: { ...night.owner.auth, 'if-match': `"${String(version(order))}"`, 'idempotency-key': idempotencyKey() },
    json: { kind: 'amount', amountCents, reason: 'complaint' },
  });
  expectStatus(result, 201);
  return result;
}

function isKind(input: unknown, kind: string): boolean {
  return typeof input === 'object' && input !== null && 'kind' in input && input.kind === kind;
}

/**
 * Runs the payments outbox once, as the alarm does, with `drop` deciding which of its results never land (the room
 * evicted, a write that failed): those commands are left out.
 */
async function runOutbox(eventId: string, drop: (command: string, input: unknown) => boolean): Promise<string[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), async (instance: EventRoom, state) => {
    const sql = new RoomSql(state.storage.sql);
    const room = new RoomState(sql);
    room.load();
    const dropped: string[] = [];
    const host: AlarmHost = {
      room,
      sql,
      log: new EventLog(sql, room),
      idempotency: new RoomIdempotency(sql),
      config: config(env),
      env,
      system: async (command, input) => {
        if (drop(command, input)) {
          dropped.push(command);
          return;
        }
        const reply = await instance.execute({ command, input, caller: { kind: 'system' }, eventId: room.eventId });
        if (!reply.ok) throw new Error(`${command} failed: ${JSON.stringify(reply.problem)}`);
        room.reload();
      },
    };
    await alarmTasks.payments.run(host, Date.now());
    return dropped;
  });
}

describe('polling a refused attempt', () => {
  it('keeps asking after a KO: a later OK on the same page (its notification lost) still pays the order', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { orderId, token, ref } = await paidOrder(night);
    await paycometRefused(ref, 600);
    // Another card went through on the same page, but that notification never came, nor did the customer.
    paycomet.statuses.set(ref, {
      state: 'succeeded',
      amountCents: 600,
      currency: 'EUR',
      authCode: '9',
      refundedCents: [],
    });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31_000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    expect(paycomet.infos).toEqual([ref]);
    const order = await call(`/events/${night.eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(order.body).toMatchObject({ status: 'placed', payments: [{ status: 'succeeded' }] });
  });
});

describe('PAYCOMET refunds, never twice', () => {
  it('counts what PAYCOMET did against the order as it is now, not as it was when the run began', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { orderId, ref } = await paidOrder(night);
    await paycometPaid(ref, 600);
    await refund(night, orderId, 200);
    await refund(night, orderId, 200);
    // The first goes through without an answer; PAYCOMET is down for the second.
    paycomet.refundOutcomes.push('unclear', 'down');
    await runAlarm(night.eventId);
    expect(paycomet.statuses.get(ref)?.refundedCents).toEqual([200]);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 10_000);
    await runAlarm(night.eventId);
    vi.useRealTimers();
    // The first is found done at PAYCOMET; the second is made now, not taken for the first.
    expect(paycomet.refunds).toEqual([{ ref, amountCents: 200, authCode: '492541' }]);
    expect(paycomet.statuses.get(ref)?.refundedCents).toEqual([200, 200]);
    const after = await getOrder(night.owner, night.eventId, orderId);
    expect(after).toMatchObject({
      refunds: [{ status: 'succeeded' }, { status: 'succeeded' }],
      money: { refundedCents: 400 },
    });
  });

  it('asks PAYCOMET before trying again even when the first try’s result never landed', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { orderId, ref } = await paidOrder(night);
    await paycometPaid(ref, 600);
    await refund(night, orderId, 200);
    // The refund goes through, but the room never records it (evicted, or the write failed).
    const dropped = await runOutbox(
      night.eventId,
      (command, input) => command === 'payments.outboxResult' && isKind(input, 'paycometRefund'),
    );
    expect(dropped).toEqual(['payments.outboxResult']);
    expect(paycomet.refunds).toHaveLength(1);
    await runOutbox(night.eventId, () => false);
    expect(paycomet.refunds).toHaveLength(1);
    expect(paycomet.statuses.get(ref)?.refundedCents).toEqual([200]);
    expect(await getOrder(night.owner, night.eventId, orderId)).toMatchObject({
      refunds: [{ status: 'succeeded', amountCents: 200 }],
    });
  });

  it('never calls PAYCOMET when it couldn’t first record that it’s about to', async () => {
    fakeStripe();
    const paycomet = fakePaycomet();
    const night = await paycometNight();
    const { orderId, ref } = await paidOrder(night);
    await paycometPaid(ref, 600);
    await refund(night, orderId, 200);
    await runOutbox(night.eventId, (command, input) => isKind(input, 'paycometRefundTried'));
    expect(paycomet.refunds).toEqual([]);
    await runOutbox(night.eventId, () => false);
    expect(paycomet.refunds).toHaveLength(1);
  });
});

describe('a pay QR’s page and its pay token', () => {
  it('keeps the pay token at least as long as the page, so the customer can come back to the pay page', async () => {
    fakeStripe();
    fakePaycomet();
    const night = await paycometNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    const start = Date.now();
    const link = await call(`/events/${night.eventId}/orders/${orderId}/pay-link`, {
      method: 'POST',
      headers: night.owner.auth,
    });
    expectStatus(link, 201);
    const payToken = text(link.body, 'payToken');
    vi.useFakeTimers({ toFake: ['Date'] });
    // The customer opens PAYCOMET's page with a minute of the pay token left.
    vi.setSystemTime(start + 14 * 60_000);
    const redirect = await call(`/events/${night.eventId}/pay/${payToken}/payment-redirect`, {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey() },
    });
    expectStatus(redirect, 200);
    const pageExpires = Date.parse(text(redirect.body, 'expiresAt'));
    const shown = await call(`/events/${night.eventId}/pay/${payToken}`);
    expectStatus(shown, 200);
    expect(Date.parse(text(shown.body, 'expiresAt'))).toBeGreaterThan(pageExpires);
    // Paid, and back well after the pay token's first 15 minutes: the pay page still opens.
    vi.setSystemTime(start + 25 * 60_000);
    const back = await call(`/events/${night.eventId}/pay/${payToken}`);
    vi.useRealTimers();
    expectStatus(back, 200);
    expect(field(back.body, 'orderId')).toBe(orderId);
  });
});
