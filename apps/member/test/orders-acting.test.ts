import { describe, expect, it } from 'vitest';

import { createComandesClient } from '@comandes/client';
import { ApprovalIssued, exampleId } from '@comandes/contract';
import type { MemberId } from '@comandes/domain';

import { strictClient } from '../src/api/strict.ts';
import { DEMO_EVENT_ID, demoOrders } from '../src/features/bar/fixtures.ts';
import { sendAs, type Acted } from '../src/features/orders/acting.ts';

/**
 * The orders feature's changes on a shared device (acting.ts), through the real typed client with a fake fetch: a
 * change keeps the member picked at its tap in its persisted input, and it's that member who goes out as
 * `Comandes-Acting-Member`, even when the tablet went to «Ningú» or someone else picked their name before it was sent.
 */
const NOW = Date.parse('2026-12-27T22:00:00.000Z');
const [order] = demoOrders(NOW);
if (order === undefined) throw new Error('a demo order');

const laia = exampleId('member', 1);
const pau = exampleId('member', 3);
const julia = exampleId('member', 4);

function harness() {
  const requests: Request[] = [];
  let picked: `mem_${string}` | undefined = pau;
  const raw = createComandesClient({
    baseUrl: 'https://comandes.test/v1',
    auth: {
      kind: 'member',
      tokens: {
        get: () => ({ accessToken: `mat_${'a'.repeat(32)}`, refreshToken: `rtk_${'b'.repeat(32)}` }),
        set: () => undefined,
      },
    },
    retry: false,
    actingMember: () => picked,
    fetch: (input, init) => {
      requests.push(new Request(input, init));
      return Promise.resolve(
        new Response(JSON.stringify(order), { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    },
  });
  return {
    client: strictClient(raw),
    requests,
    pick: (member: `mem_${string}` | undefined) => {
      picked = member;
    },
  };
}

/**
 * A paused mutation's variables after a restart: the persister stores them as JSON. Checks nothing is lost on the way
 * (the acting member included), then hands them on.
 */
function persisted<T>(variables: T): T {
  const restored: unknown = JSON.parse(JSON.stringify(variables));
  expect(restored).toStrictEqual(variables);
  return variables;
}

interface HandOverVariables {
  readonly input: { readonly eventId: string; readonly orderId: string; readonly memberId?: MemberId } & Acted;
  readonly idempotencyKey: string;
}

const target = { eventId: DEMO_EVENT_ID, orderId: order.id };

describe('an order change on a shared device', () => {
  it('goes out in the name of whoever was picked at the tap, after a restart and another pick', async () => {
    const { client, requests, pick } = harness();
    // Laia taps «Lliurar» offline: the change is queued with her name.
    const queued = persisted<HandOverVariables>({
      input: { ...target, memberId: laia, actingMember: laia },
      idempotencyKey: 'key-0000000000000011',
    });
    // Meanwhile Pau picks his name, then the tablet goes to «Ningú».
    await client.orders.handOver(
      { params: { eventId: DEMO_EVENT_ID, orderId: order.id } },
      sendAs(queued.idempotencyKey, queued.input, {}),
    );
    pick(undefined);
    await client.orders.handOver(
      { params: { eventId: DEMO_EVENT_ID, orderId: order.id } },
      sendAs(queued.idempotencyKey, queued.input, {}),
    );
    expect(requests.map((request) => request.headers.get('comandes-acting-member'))).toEqual([laia, laia]);
    expect(requests[0]?.headers.get('idempotency-key')).toContain('key-0000000000000011');
  });

  it('keeps If-Match and the approval with the acting member', async () => {
    const { client, requests } = harness();
    const { approval } = ApprovalIssued.parse({
      approval: `apr_${'f'.repeat(32)}`,
      approverId: julia,
      action: 'order.cancelPaidOrReady',
      expiresAt: new Date(NOW + 120_000).toISOString(),
    });
    await client.orders.cancel(
      { params: { eventId: DEMO_EVENT_ID, orderId: order.id } },
      sendAs('key-0000000000000012', { actingMember: laia }, { ifMatch: 4, approval }),
    );
    const [request] = requests;
    expect(request?.headers.get('comandes-acting-member')).toBe(laia);
    expect(request?.headers.get('if-match')).toBe('"4"');
    expect(request?.headers.get('comandes-approval')).toBe(approval);
  });

  it('still runs a change queued before the field existed, as before: in whoever is picked when it goes', async () => {
    const { client, requests, pick } = harness();
    const old = persisted<HandOverVariables>({
      input: { ...target, memberId: laia },
      idempotencyKey: 'key-0000000000000013',
    });
    await client.orders.handOver(
      { params: { eventId: DEMO_EVENT_ID, orderId: order.id } },
      sendAs(old.idempotencyKey, old.input, {}),
    );
    expect(requests[0]?.headers.get('comandes-acting-member')).toBe(pau);
    // A personal device picks nobody and names nobody.
    pick(undefined);
    await client.orders.handOver(
      { params: { eventId: DEMO_EVENT_ID, orderId: order.id } },
      sendAs('key-0000000000000014', {}, {}),
    );
    expect(requests[1]?.headers.has('comandes-acting-member')).toBe(false);
  });

  it('builds the call options without an empty acting member', () => {
    expect(sendAs('key', {}, { ifMatch: 2 })).toEqual({ idempotencyKey: 'key', ifMatch: 2 });
    expect(sendAs('key', { actingMember: undefined }, {})).toEqual({ idempotencyKey: 'key' });
    expect(sendAs('key.0', { actingMember: laia }, {})).toEqual({ idempotencyKey: 'key.0', actingMember: laia });
  });
});
