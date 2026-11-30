import { exports, env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { hashToken } from '../src/auth/crypto.ts';
import { config } from '../src/env.ts';
import { callRoom } from '../src/room/stub.ts';
import { CUSTOMER_APP, eventIdOf, person, secretKey, setPin, sharedDevice } from './event-fixtures.ts';
import { call, devLogin, expectStatus, field, idempotencyKey, ORIGIN, text, unique } from './helpers.ts';
import { customerHeaders, customerOrder, fakeStripe, line, openNight, PICKUP } from './order-fixtures.ts';

/**
 * Proofs for docs/security-review.md. Each test states the secure behaviour, and is marked `it.fails` while the
 * finding is open, so `npm run check` stays green and the proof stays in the tree. When a finding is fixed, its test
 * starts failing as `it.fails`: flip it to `it`.
 */

describe('security review', () => {
  // S1 · docs/security-review.md: the PIN lockout can be raced past.
  it('S1: counts every wrong PIN when they arrive at once, and locks at five', async () => {
    const manager = await devLogin(`${unique('race')}@barrakudesbegur.org`);
    await setPin(manager, '4826');
    const insider = await devLogin(`${unique('insider')}@barrakudesbegur.org`);
    const approve = (pin: string) =>
      call('/approvals', {
        method: 'POST',
        headers: { ...insider.auth, 'idempotency-key': idempotencyKey() },
        json: { memberId: manager.id, pin, action: 'menu.edit' },
      });
    const guesses = Array.from({ length: 20 }, (_, index) => String(1000 + index).padStart(4, '0'));
    const results = await Promise.all(guesses.map(approve));
    const checked = results.filter((result) => field(result.body, 'code') === 'pinIncorrect').length;
    // Five wrong PINs lock it: at most four can come back as merely incorrect. (The fix claims each attempt in D1
    // first, so only one of a burst is checked at all; the rest wait, unchecked.)
    expect(checked).toBeLessThanOrEqual(4);
    expect(results.filter((result) => result.status === 429)).toHaveLength(guesses.length - checked);
    const clearWait = () =>
      env.DB.prepare('UPDATE members SET pin_retry_at = NULL WHERE id = ?').bind(manager.id).run();
    // However the rest arrive, the fifth wrong PIN in a row locks it.
    for (let tried = checked; tried < 5; tried += 1) {
      await clearWait();
      await approve(String(2000 + tried));
    }
    await clearWait();
    expect(field((await approve('4826')).body, 'code')).toBe('pinLocked');
  });

  // S2: one approval, used twice by sending both requests at once.
  it('S2: a one-use approval approves only one of two simultaneous manager actions', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    await setPin(owner, '4826');
    const tablet = await person();
    const device = await sharedDevice(owner, eventId, stationId);
    const approval = await call('/approvals', {
      method: 'POST',
      headers: { ...device, 'idempotency-key': idempotencyKey() },
      json: { memberId: owner.id, pin: '4826', action: 'customer.block', eventId },
    });
    expectStatus(approval, 201);
    const customers = await Promise.all(
      [1, 2].map(async () => {
        const created = await call(`/events/${eventId}/customers`, { method: 'POST', headers: CUSTOMER_APP });
        expectStatus(created, 201);
        return text(created.body, 'customerId');
      }),
    );
    const headers = {
      ...device,
      'comandes-acting-member': tablet.id,
      'comandes-approval': text(approval.body, 'approval'),
    };
    const blocked = await Promise.all(
      customers.map((customerId) =>
        call(`/events/${eventId}/customers/${customerId}/block`, { method: 'POST', headers }),
      ),
    );
    expect(blocked.filter((result) => result.status === 200)).toHaveLength(1);
  });

  // S3: the member WebSocket (and its ticket) skip «can this member work at this event?».
  it('S3: a member who can’t work at an event can’t open its live channel', async () => {
    const night = await openNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
      customerName: 'Laia',
    });
    expectStatus(placed, 201);
    // An external member with no invitation to this event (dev login: no Access in the tests).
    const outsider = await devLogin(`${unique('outsider')}@example.org`);
    // REST says no…
    expectStatus(await call(`/events/${night.eventId}/orders`, { headers: outsider.auth }), 403);
    // …and so must the live channel.
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/events/${night.eventId}/live`, { headers: { upgrade: 'websocket', ...outsider.auth } }),
    );
    const ws = response.webSocket;
    if (ws !== null) {
      ws.accept();
      ws.close(1000, 'done');
    }
    expect(response.status).toBe(403);
  });

  // S4: anonymous callers of one app share one Idempotency-Key scope, so a replayed key hands out another's token.
  it('S4: two anonymous phones sending the same Idempotency-Key get their own customer tokens', async () => {
    const night = await openNight();
    const key = idempotencyKey();
    const create = (ip: string) =>
      call(`/events/${night.eventId}/customers`, {
        method: 'POST',
        headers: { ...CUSTOMER_APP, 'cf-connecting-ip': ip, 'idempotency-key': key },
      });
    const victim = await create('198.51.100.7');
    expectStatus(victim, 201);
    const attacker = await create('203.0.113.9');
    expect(attacker.status === 201 ? text(attacker.body, 'token') : undefined).not.toBe(text(victim.body, 'token'));
  });

  // S5: a PaymentIntent is matched to an order by the metadata it carries, not by the intent id comandes recorded.
  it('S5: only the PaymentIntent comandes created can settle its pending payment', async () => {
    fakeStripe();
    const night = await openNight();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.cervesa)],
      handover: PICKUP,
      paymentChoice: 'payNow',
      expectedTotalCents: 300,
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const paymentId = text(placed.body, 'payment', 'paymentId');
    const token = text(placed.body, 'customer', 'token');
    // What the webhook dispatches for an intent created with another key on the same Stripe account (quina's), whose
    // metadata names this order and payment.
    await callRoom(
      env,
      eventIdOf(night.eventId),
      'payments.stripeIntentUpdated',
      { paymentIntentId: 'pi_not_ours', orderId, paymentId, status: 'succeeded', amountCents: 300 },
      { caller: { kind: 'system' } },
    ).catch(() => undefined);
    const read = await call(`/events/${night.eventId}/orders/${orderId}`, { headers: customerHeaders(token) });
    expect(field(read.body, 'status')).toBe('awaitingPayment');
  });

  // S6: Web Push subscriptions accept any https endpoint, which the Worker then POSTs to (blind SSRF).
  it('S6: a push subscription must point at a known push service', async () => {
    const night = await openNight();
    const created = await call(`/events/${night.eventId}/customers`, { method: 'POST', headers: CUSTOMER_APP });
    expectStatus(created, 201);
    const tokenHash = await hashToken(config(env).sessionPepper, text(created.body, 'token'));
    const saved = await callRoom(
      env,
      eventIdOf(night.eventId),
      'push.subscribe',
      {
        subscription: {
          endpoint: 'https://internal.attacker.example/collect',
          keys: { p256dh: 'BExample', auth: 'example' },
        },
      },
      { caller: { kind: 'customer', tokenHash, ip: '198.51.100.7' } },
    ).then(
      () => 'saved',
      () => 'refused',
    );
    expect(saved).toBe('refused');
  });

  // S7: the idempotency cache keeps a new secret key in clear for 24 h, although D1 otherwise keeps only its hash.
  it('S7: D1 never holds a secret key in clear', async () => {
    const owner = await person({ admin: true });
    await secretKey(owner, []);
    // `instr`, not LIKE: LIKE ignores case and reads `_` as any character, so it matches sealed (random) text too.
    const rows = await env.DB.prepare(
      "SELECT count(*) AS n FROM idempotency_keys WHERE instr(response, 'csk_') > 0",
    ).first<{
      n: number;
    }>();
    expect(rows?.n ?? 0).toBe(0);
  });
});
