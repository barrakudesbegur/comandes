import { describe, expect, it } from 'vitest';

import { createComandesClient } from '@comandes/client';
import { ApprovalIssued, exampleId } from '@comandes/contract';
import { UNNAMED_MEMBER_ID } from '@comandes/domain';

import { strictClient } from '../src/api/strict.ts';
import {
  createApproval,
  dispatchOrder,
  handOverOrder,
  markTicketReady,
  revokeThisDevice,
  undoTicketReady,
} from '../src/features/bar/commands.ts';
import { createFakeBar } from '../src/features/bar/fake.ts';
import { DEMO_BARRA, DEMO_EVENT_ID, demoOrders } from '../src/features/bar/fixtures.ts';

/**
 * The bar's calls through the real typed client, with a fake fetch: what goes out on the wire. On a shared device
 * each change names its acting member (`Comandes-Acting-Member`, audited as «selected», not verified), and it's the
 * member kept with the change, not whoever is picked when it's finally sent.
 */
const NOW = Date.parse('2026-12-27T22:00:00.000Z');
const [order] = demoOrders(NOW);
if (order === undefined) throw new Error('a demo order');

const laia = exampleId('member', 1);
const pau = exampleId('member', 3);
const julia = exampleId('member', 4);

function harness(answer: unknown) {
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
        answer === undefined
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } }),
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

const ticket = { eventId: DEMO_EVENT_ID, orderId: order.id, stationId: DEMO_BARRA };

describe('Lliurar on the preparation ticket', () => {
  it('marks ready and dispatches, then recalls before undoing readiness', async () => {
    const fake = createFakeBar({ now: () => NOW, delayMs: 0 });
    const delivery = fake.orders().find((item) => item.number === 19);
    if (!delivery) throw new Error('Missing delivery fixture');
    const input = {
      ...ticket,
      orderId: delivery.id,
      version: delivery.version,
      dispatch: true as const,
      actingMember: UNNAMED_MEMBER_ID,
    };
    const sent = await markTicketReady(fake.client, input, { idempotencyKey: 'one-tap-00000000001' });
    expect(sent.taken?.memberId).toBe(UNNAMED_MEMBER_ID);
    expect(sent.payments).toEqual(delivery.payments);
    const recalled = await undoTicketReady(
      fake.client,
      { ...input, version: sent.version },
      { idempotencyKey: 'undo-tap-00000000001' },
    );
    expect(recalled.status).toBe('placed');
    expect(recalled.taken).toBeUndefined();
    expect(fake.calls.map((c) => c.operation)).toEqual(['markTicketReady', 'dispatch', 'dispatch', 'undoTicketReady']);
    expect(fake.calls.every((c) => c.actingMember === UNNAMED_MEMBER_ID)).toBe(true);
  });

  it('uses the confirmed version and stable keys on replay, without issuing a payment request', async () => {
    const example = demoOrders(NOW).find((item) => item.number === 19);
    if (!example) throw new Error('Missing delivery fixture');
    const input = {
      ...ticket,
      orderId: example.id,
      version: 6,
      dispatch: true as const,
      actingMember: UNNAMED_MEMBER_ID,
    };
    const { client, requests } = harness({ ...example, version: 7, status: 'ready' });
    for (let i = 0; i < 2; i += 1) await markTicketReady(client, input, { idempotencyKey: 'one-tap-00000000002' });
    expect(requests.map((r) => r.url.split('/').at(-1))).toEqual(['ready', 'dispatch', 'ready', 'dispatch']);
    expect(requests.map((r) => r.headers.get('if-match'))).toEqual(['"6"', '"7"', '"6"', '"7"']);
    expect(requests.map((r) => r.headers.get('idempotency-key'))).toEqual([
      '"one-tap-00000000002"',
      '"one-tap-00000000002.dispatch"',
      '"one-tap-00000000002"',
      '"one-tap-00000000002.dispatch"',
    ]);
  });

  it('does not send partial orders, pickups or taps queued by an older app', async () => {
    const partial = demoOrders(NOW).find((item) => item.number === 14);
    const pickup = demoOrders(NOW).find((item) => item.number === 11);
    if (!partial || !pickup) throw new Error('Missing fixtures');
    for (const answer of [partial, pickup]) {
      const { client, requests } = harness({ ...answer, version: 3 });
      await markTicketReady(
        client,
        { ...ticket, orderId: answer.id, version: 2, dispatch: true },
        { idempotencyKey: 'one-tap-00000000003' },
      );
      expect(requests).toHaveLength(1);
    }
    const { client, requests } = harness({ ...partial, version: 3, status: 'ready' });
    await markTicketReady(client, { ...ticket, version: 2 }, { idempotencyKey: 'one-tap-00000000004' });
    expect(requests).toHaveLength(1);
  });
});

describe('acting-member headers', () => {
  it('sends and undoes dispatch using the version and the station identity, even after someone picks a name', async () => {
    const { client, requests } = harness(order);
    const input = { ...ticket, version: 4, actingMember: UNNAMED_MEMBER_ID };
    await dispatchOrder(client, input, { idempotencyKey: 'key-0000000000000031' });
    await dispatchOrder(client, { ...input, version: 5, undo: true }, { idempotencyKey: 'key-0000000000000032' });
    expect(requests[0]?.url).toContain(`/orders/${order.id}/dispatch`);
    expect(requests[0]?.headers.get('comandes-acting-member')).toBe(UNNAMED_MEMBER_ID);
    expect(requests[0]?.headers.get('if-match')).toBe('"4"');
    expect(requests[1]?.headers.get('if-match')).toBe('"5"');
    expect(await requests[1]?.json()).toEqual({ undo: true });
  });

  it('send the member kept with the change, not whoever is picked now', async () => {
    const { client, requests } = harness(order);
    await markTicketReady(
      client,
      { ...ticket, actingMember: laia, version: 7 },
      { idempotencyKey: 'key-0000000000000001' },
    );
    const [request] = requests;
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('if-match')).toBe('"7"');
    expect(new URL(request?.url ?? '').pathname).toBe(
      `/v1/events/${DEMO_EVENT_ID}/orders/${order.id}/tickets/${DEMO_BARRA}/ready`,
    );
    expect(request?.headers.get('comandes-acting-member')).toBe(laia);
    expect(request?.headers.get('idempotency-key')).toContain('key-0000000000000001');
  });

  it('fall back to the picked member when a change has none (a personal device sends none at all)', async () => {
    const { client, requests, pick } = harness(order);
    await undoTicketReady(client, ticket, { idempotencyKey: 'key-0000000000000002' });
    expect(requests[0]?.headers.get('comandes-acting-member')).toBe(pau);
    pick(undefined);
    await handOverOrder(
      client,
      { eventId: DEMO_EVENT_ID, orderId: order.id },
      { idempotencyKey: 'key-0000000000000003' },
    );
    expect(requests[1]?.headers.has('comandes-acting-member')).toBe(false);
  });

  it('guards a ready undo by the version and the exact lines the tablet made ready', async () => {
    const { client, requests } = harness(order);
    const lineIds = order.lines.slice(0, 1).map((line) => line.id);
    await undoTicketReady(client, { ...ticket, version: 8, lineIds }, { idempotencyKey: 'key-0000000000000090' });
    expect(requests[0]?.headers.get('if-match')).toBe('"8"');
    expect(await requests[0]?.json()).toEqual({ lineIds });
  });

  it('keep the same Idempotency-Key when a queued change is sent again', async () => {
    const { client, requests } = harness(order);
    const options = { idempotencyKey: 'key-0000000000000004' };
    await markTicketReady(client, { ...ticket, actingMember: laia }, options);
    await markTicketReady(client, { ...ticket, actingMember: laia }, options);
    expect(requests.map((request) => request.headers.get('idempotency-key'))).toEqual([
      requests[0]?.headers.get('idempotency-key'),
      requests[0]?.headers.get('idempotency-key'),
    ]);
  });

  it('ask for an approval in the acting member’s name, with the manager’s PIN in the body', async () => {
    const issued = ApprovalIssued.parse({
      approval: `apr_${'c'.repeat(32)}`,
      approverId: julia,
      action: 'customerOrdering.pause',
      expiresAt: new Date(NOW + 120_000).toISOString(),
    });
    const { client, requests } = harness(issued);
    const result = await createApproval(
      client,
      { memberId: julia, pin: '2468', action: 'customerOrdering.pause', eventId: DEMO_EVENT_ID, actingMember: laia },
      { idempotencyKey: 'key-0000000000000005' },
    );
    expect(result.approverId).toBe(julia);
    const [request] = requests;
    expect(request?.headers.get('comandes-acting-member')).toBe(laia);
    expect(await request?.json()).toEqual({
      memberId: julia,
      pin: '2468',
      action: 'customerOrdering.pause',
      eventId: DEMO_EVENT_ID,
    });
  });

  it('take a shared device out of tablet mode in the approving manager’s name, whoever is picked', async () => {
    const { client, requests } = harness(undefined);
    const deviceId = exampleId('device', 7);
    const { approval } = ApprovalIssued.parse({
      approval: `apr_${'e'.repeat(32)}`,
      approverId: julia,
      action: 'device.revoke',
      expiresAt: new Date(NOW + 120_000).toISOString(),
    });
    await revokeThisDevice(
      client,
      { deviceId, approval, actingMember: julia },
      { idempotencyKey: 'key-0000000000000006' },
    );
    const [request] = requests;
    expect(request?.method).toBe('DELETE');
    expect(new URL(request?.url ?? '').pathname).toBe(`/v1/devices/${deviceId}`);
    // Pau is picked on the tablet; Júlia typed her PIN, so it's hers.
    expect(request?.headers.get('comandes-acting-member')).toBe(julia);
    expect(request?.headers.get('comandes-approval')).toBe(approval);
  });
});
