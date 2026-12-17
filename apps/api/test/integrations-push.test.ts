import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { importJWK, jwtVerify } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { type MemberId, parseId, type TableId } from '@comandes/domain';

import { app } from '../src/app.ts';
import { setPaymentsGatewayForTests } from '../src/features/payments/gateway.ts';
import { OUTBOX_META_KEY } from '../src/integrations/outbox-state.ts';
import { runPush } from '../src/integrations/push/outbox.ts';
import { planPushes, type PushJob } from '../src/integrations/push/planner.ts';
import { stockAudit, stockNotifications } from '../src/integrations/push/stock.ts';
import {
  base64urlDecode,
  base64urlEncode,
  encryptPayload,
  isPushServiceEndpoint,
  sendWebPush,
} from '../src/integrations/push/web-push.ts';
import type { LogEntry } from '../src/room/types.ts';
import { eventIdOf, person } from './event-fixtures.ts';
import {
  call,
  createEvent,
  devLogin,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  ORIGIN,
  text,
  unique,
} from './helpers.ts';
import { apnsKey, appendEntries, type Captured, inRoom, stubFetch } from './integrations-host.ts';
import {
  customerOrder,
  fakeStripe,
  line,
  memberOrder,
  openNight,
  ON_THE_SPOT,
  orderAction,
  PICKUP,
  TO_TABLE,
} from './order-fixtures.ts';

/**
 * Pushes: which entries make which (the planner), Web Push with real VAPID encryption, customers' subscriptions, and
 * the push outbox end to end on W2a's real log entries. APNs and FCM themselves: integrations-push-direct.test.ts.
 */

afterEach(() => {
  vi.restoreAllMocks();
  setPaymentsGatewayForTests(null);
});

const EVENT = eventIdOf('evt_01jfaaaaaaaaaaaaaaaaaaaaaa');
const ORDER = 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa';
const STATION = 'sta_01jfaaaaaaaaaaaaaaaaaaaaaa';
const DEVICE = 'dev_01jfaaaaaaaaaaaaaaaaaaaaaa';
const MEMBER = 'mem_01jfaaaaaaaaaaaaaaaaaaaaaa';
const RUNNER = 'mem_01jfbbbbbbbbbbbbbbbbbbbbbb';
const CUSTOMER = 'cus_01jfaaaaaaaaaaaaaaaaaaaaaa';

function member(id: string): MemberId {
  const parsed = parseId('member', id);
  if (parsed === undefined) throw new Error(id);
  return parsed;
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: ORDER,
    number: 12,
    status: 'placed',
    channel: 'customer',
    customerId: CUSTOMER,
    handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' } },
    tickets: [{ stationId: STATION, status: 'preparing', lineIds: [] }],
    ...overrides,
  };
}

function entry(type: LogEntry['type'], orderOverrides: Record<string, unknown> = {}): LogEntry {
  const doc = order(orderOverrides);
  return {
    seq: 10,
    at: new Date().toISOString(),
    type,
    actor: { kind: 'system' },
    members: { type: 'order.upserted', order: doc, change: { type } },
    customer: {
      customerId:
        parseId('customer', CUSTOMER) ??
        (() => {
          throw new Error('id');
        })(),
      message: { type, order: doc },
    },
  };
}

const context = {
  eventId: EVENT,
  slug: 'quina-2026',
  assignedTo: (tableId: TableId) => (tableId === 'k7m2q' ? [member(RUNNER)] : []),
};

function memberJobs(jobs: readonly PushJob[]) {
  return jobs.filter((job) => job.kind === 'member');
}

function customerJobs(jobs: readonly PushJob[]) {
  return jobs.filter((job) => job.kind === 'customer');
}

describe('which pushes an entry makes', () => {
  it('a new order: the devices of its stations, not the one that placed it', () => {
    const jobs = planPushes(
      entry('order.placed', {
        channel: 'member',
        placedBy: { memberId: MEMBER, deviceId: DEVICE },
        customerId: undefined,
      }),
      context,
    );
    expect(memberJobs(jobs)).toEqual([
      {
        kind: 'member',
        target: { kind: 'stations', stationIds: [STATION], exceptDeviceId: DEVICE },
        data: { kind: 'order.placed', eventId: EVENT, orderId: ORDER },
        text: { title: 'Comanda 12', body: 'Per portar a 🌵' },
        collapseId: `order:${ORDER}`,
      },
    ]);
    // An order on the spot that was handed over at the counter: nobody needs telling.
    const handedOver = entry('order.placed', {
      status: 'handedOver',
      handover: { kind: 'onTheSpot' },
      tickets: [{ stationId: STATION, status: 'ready', lineIds: [] }],
    });
    expect(memberJobs(planPushes(handedOver, context))).toEqual([]);
  });

  it('only the stations still preparing it: not one that prepares nothing, nor the placing tablet’s own', () => {
    const kitchen = 'sta_01jfcccccccccccccccccccccc';
    const jobs = planPushes(
      entry('order.placed', {
        number: undefined,
        channel: 'member',
        customerId: undefined,
        handover: { kind: 'onTheSpot' },
        placedBy: { memberId: MEMBER, deviceId: DEVICE },
        tickets: [
          { stationId: STATION, status: 'ready', lineIds: [] },
          { stationId: kitchen, status: 'preparing', lineIds: [] },
        ],
      }),
      context,
    );
    expect(memberJobs(jobs)).toEqual([
      {
        kind: 'member',
        target: { kind: 'stations', stationIds: [kitchen], exceptDeviceId: DEVICE },
        data: { kind: 'order.placed', eventId: EVENT, orderId: ORDER },
        text: { title: 'Comanda nova', body: 'Ara · Ho esperen a la barra' },
        collapseId: `order:${ORDER}`,
      },
    ]);
  });

  it('an order on the spot that waited: «ready» goes to the member who placed it, waiting at the bar', () => {
    const jobs = planPushes(
      entry('order.ready', {
        number: undefined,
        status: 'handedOver',
        channel: 'member',
        customerId: undefined,
        handover: { kind: 'onTheSpot' },
        placedBy: { memberId: MEMBER, deviceId: DEVICE },
      }),
      context,
    );
    expect(memberJobs(jobs)).toEqual([
      {
        kind: 'member',
        target: { kind: 'members', memberIds: [MEMBER] },
        data: { kind: 'order.ready', eventId: EVENT, orderId: ORDER },
        text: { title: 'Ja està llesta', body: 'La comanda que esperes és a punt.' },
        collapseId: `order:${ORDER}`,
      },
    ]);
  });

  it('an order on hold: who’d bring it is told to collect, and its stations nothing until it’s let through', () => {
    const held = {
      hold: { at: '2026-12-27T20:00:00.000Z' },
      money: { balanceCents: 4250 },
      handoverPayment: { method: 'cash', cashCents: 5000 },
    };
    expect(memberJobs(planPushes(entry('order.placed', held), context))).toEqual([
      {
        kind: 'member',
        target: { kind: 'members', memberIds: [RUNNER] },
        data: { kind: 'order.collect', eventId: EVENT, orderId: ORDER },
        text: {
          title: 'Cobra la 12 a la taula 🌵',
          body: '42,50 €, en efectiu: 50,00 €. La barra l’espera per preparar-la.',
        },
        collapseId: `order:${ORDER}`,
      },
    ]);
    expect(memberJobs(planPushes(entry('order.released'), context))).toMatchObject([
      { target: { kind: 'stations', stationIds: [STATION] }, data: { kind: 'order.placed' } },
    ]);
    // Nobody went: the whole floor hears, not only its table's members.
    expect(memberJobs(planPushes(entry('order.hold_reminded', held), context))).toMatchObject([
      { target: { kind: 'floor' }, text: { title: 'Ningú ha cobrat la 12 a la taula 🌵' } },
    ]);
    // A pickup that doesn't say where: its customer comes to the bar.
    const pickup = { ...held, handover: { kind: 'pickup' } };
    expect(memberJobs(planPushes(entry('order.placed', pickup), context))).toEqual([]);
  });

  it('an order a member holds: the others who’d go, and the customer, told what happens next', () => {
    const jobs = planPushes(
      entry('order.held', {
        hold: { at: '2026-12-27T20:00:00.000Z', memberId: MEMBER },
        money: { balanceCents: 600 },
      }),
      context,
    );
    expect(memberJobs(jobs)).toMatchObject([
      { target: { kind: 'members', memberIds: [RUNNER], exceptMemberId: MEMBER }, data: { kind: 'order.collect' } },
    ]);
    expect(customerJobs(jobs)).toMatchObject([
      { payload: { title: 'Ara passem a cobrar-te', body: 'La teva comanda 12: quan estigui pagada, la preparem.' } },
    ]);
  });

  it('a delivery moved while a member carries it: they’re told where it goes now; nothing for a held one', () => {
    const at = '2026-12-27T20:05:00.000Z';
    const carried = {
      status: 'ready',
      lines: [{ quantity: 1, readyAt: at, taken: { memberId: MEMBER } }],
    };
    const moving = { ...entry('order.handover_changed', carried), at };
    expect(memberJobs(planPushes(moving, context))).toMatchObject([
      {
        target: { kind: 'members', memberIds: [MEMBER] },
        text: { title: 'La 12 ara va a la taula 🌵', body: 'Porta-la allà.' },
      },
    ]);
    expect(customerJobs(planPushes(moving, context))).toEqual([]);
    const held = {
      status: 'placed',
      hold: { at },
      lines: [{ quantity: 1, readyAt: at }],
    };
    expect(memberJobs(planPushes(entry('order.handover_changed', held), context))).toEqual([]);
  });

  it('a delivery moved to another table with something ready: its new table’s members', () => {
    const waiting = { status: 'ready', lines: [{ quantity: 1, readyAt: '2026-12-27T20:00:00.000Z' }] };
    expect(memberJobs(planPushes(entry('order.handover_changed', waiting), context))).toMatchObject([
      { target: { kind: 'members', memberIds: [RUNNER] }, data: { kind: 'order.ready' } },
    ]);
    expect(memberJobs(planPushes(entry('order.handover_changed'), context))).toEqual([]);
  });

  it('a ready delivery: its table’s members, or everyone on the floor; the customer hears too', () => {
    const jobs = planPushes(entry('order.ready', { status: 'ready' }), context);
    expect(memberJobs(jobs)).toEqual([
      {
        kind: 'member',
        target: { kind: 'members', memberIds: [RUNNER] },
        data: { kind: 'order.ready', eventId: EVENT, orderId: ORDER },
        text: { title: 'Comanda 12 llesta', body: 'Porta-la a 🌵' },
        collapseId: `order:${ORDER}`,
      },
    ]);
    expect(customerJobs(jobs)).toEqual([
      {
        kind: 'customer',
        customerId: CUSTOMER,
        payload: {
          title: 'La teva comanda 12 està llesta',
          body: 'Te la portem ara mateix.',
          url: `/quina-2026/comanda/${ORDER}`,
          tag: ORDER,
        },
      },
    ]);
    const unassigned = planPushes(
      entry('order.ready', {
        status: 'ready',
        handover: { kind: 'delivery', destination: { kind: 'place', place: 'Al costat de l’escenari' } },
      }),
      context,
    );
    expect(memberJobs(unassigned)[0]).toMatchObject({ target: { kind: 'floor' } });
  });

  it('a ready pickup: only the customer, «passa a recollir-la»', () => {
    const jobs = planPushes(entry('order.ready', { status: 'ready', handover: { kind: 'pickup' } }), context);
    expect(memberJobs(jobs)).toEqual([]);
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { title: 'La teva comanda 12 està llesta', body: 'Passa a recollir-la.' },
    });
  });

  it('a part ready while the rest is prepared (ADR 0010): the table’s members and the customer hear of it', () => {
    const jobs = planPushes(entry('order.ticket_ready', { status: 'placed' }), context);
    expect(memberJobs(jobs)).toEqual([
      {
        kind: 'member',
        target: { kind: 'members', memberIds: [RUNNER] },
        data: { kind: 'order.ready', eventId: EVENT, orderId: ORDER },
        text: { title: 'Part de la 12 llesta', body: 'Porta-la a 🌵' },
        collapseId: `order:${ORDER}`,
      },
    ]);
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { title: 'Part de la teva comanda 12 està llesta', body: 'Te la portem ara. La resta, de seguida.' },
    });
    // When it made the whole order ready, `order.ready` speaks instead; on the spot, the member waits for it all.
    expect(planPushes(entry('order.ticket_ready', { status: 'ready' }), context)).toEqual([]);
    expect(
      planPushes(entry('order.ticket_ready', { status: 'placed', handover: { kind: 'onTheSpot' } }), context),
    ).toEqual([]);
    const pickup = planPushes(entry('order.ticket_ready', { status: 'placed', handover: { kind: 'pickup' } }), context);
    expect(memberJobs(pickup)).toEqual([]);
    expect(customerJobs(pickup)[0]).toMatchObject({
      payload: { body: 'Passa a recollir-la. La resta, de seguida.' },
    });
  });

  it('names the part that got ready by its lines’ line names (ADR 0011)', () => {
    const at = '2026-12-27T21:00:00.000Z';
    const lines = [
      { quantity: 2, lineName: { one: 'Estrella', other: 'Estrelles' }, readyAt: at },
      { quantity: 1, lineName: { one: 'Bikini de pernil', other: 'Bikinis de pernil' }, readyAt: at },
      { quantity: 1, lineName: { one: 'Clara', other: 'Clares' } },
      { quantity: 1, lineName: { one: 'Aigua', other: 'Aigües' }, readyAt: '2026-12-27T20:50:00.000Z' },
    ];
    const jobs = planPushes({ ...entry('order.ticket_ready', { status: 'placed', lines }), at }, context);
    expect(memberJobs(jobs)[0]).toMatchObject({
      text: { title: 'Part de la 12 llesta', body: 'Llest: 2 Estrelles, Bikini de pernil. Porta-ho a 🌵' },
    });
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { body: 'Llest: 2 Estrelles, Bikini de pernil. T’ho portem ara.' },
    });
    const many = Array.from({ length: 5 }, () => ({
      quantity: 1,
      lineName: { one: 'Clara', other: 'Clares' },
      readyAt: at,
    }));
    const pickup = planPushes(
      { ...entry('order.ticket_ready', { status: 'placed', handover: { kind: 'pickup' }, lines: many }), at },
      context,
    );
    expect(customerJobs(pickup)[0]).toMatchObject({
      payload: { body: 'Llest: Clara, Clara, Clara i 2 més. Passa a recollir-ho.' },
    });
  });

  it('taken: «De camí» for the customer, and no push for the members (no silent pushes: ADR 0016)', () => {
    const jobs = planPushes(
      entry('order.taken', { status: 'ready', taken: { memberId: RUNNER, at: '2026-12-27T21:00:00.000Z' } }),
      context,
    );
    expect(memberJobs(jobs)).toEqual([]);
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { title: 'De camí', body: 'La teva comanda 12 ja és de camí.' },
    });
  });

  it('cancelled or rejected: with the reason; and the customer’s subscriptions may go', () => {
    const jobs = planPushes(
      entry('order.cancelled', {
        status: 'cancelled',
        cancellation: { kind: 'rejected', by: 'member', reason: 'Ens hem quedat sense gel' },
      }),
      context,
    );
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { title: 'La teva comanda 12 s’ha cancel·lat', body: 'Ens hem quedat sense gel' },
    });
    expect(jobs.filter((job) => job.kind === 'customerOrderClosed')).toEqual([
      { kind: 'customerOrderClosed', customerId: CUSTOMER },
    ]);
  });

  it('an order that lost every line: «No t’hem pogut servir res»', () => {
    const jobs = planPushes(
      entry('order.cancelled', {
        status: 'cancelled',
        cancellation: { kind: 'allLinesRemoved', by: 'member', memberId: RUNNER },
      }),
      context,
    );
    expect(customerJobs(jobs)[0]).toMatchObject({
      payload: { title: 'La teva comanda 12 s’ha cancel·lat', body: 'No t’hem pogut servir res.' },
    });
  });

  it('stock down to 5, or sold out: the managers', () => {
    expect(stockNotifications({ kind: 'limited', remaining: 7 }, { kind: 'limited', remaining: 4 })).toEqual([
      'lowStock',
    ]);
    expect(stockNotifications({ kind: 'limited', remaining: 5 }, { kind: 'limited', remaining: 4 })).toEqual([]);
    expect(stockNotifications({ kind: 'limited', remaining: 1 }, { kind: 'soldOut', cause: 'stock' })).toEqual([
      'soldOut',
    ]);
    expect(stockNotifications({ kind: 'available' }, { kind: 'soldOut', cause: 'manual' })).toEqual([]);
    const entryId = 'ent_01jfaaaaaaaaaaaaaaaaaaaaaa';
    const menuEntryId =
      parseId('menuEntry', entryId) ??
      (() => {
        throw new Error('id');
      })();
    const jobs = planPushes(
      {
        seq: 3,
        at: new Date().toISOString(),
        type: 'menu.entry_updated',
        actor: { kind: 'system' },
        members: {
          type: 'menu.entry_updated',
          entry: { id: entryId, name: 'Pizza', availability: { kind: 'limited', remaining: 3 } },
        },
        audit: stockAudit(menuEntryId, { kind: 'limited', remaining: 6 }, { kind: 'limited', remaining: 3 }),
      },
      context,
    );
    expect(jobs).toEqual([
      {
        kind: 'member',
        target: { kind: 'managers' },
        data: { kind: 'stock.low', eventId: EVENT, menuEntryId: entryId },
        text: { title: 'Queden poques: Pizza', body: 'En queden 3.' },
        collapseId: `stock:${entryId}`,
      },
    ]);
  });
});

async function keyPair(algorithm: SubtleCryptoGenerateKeyAlgorithm, usages: string[]): Promise<CryptoKeyPair> {
  const pair = await crypto.subtle.generateKey(algorithm, true, usages);
  if (!('privateKey' in pair)) throw new Error('Expected a key pair');
  return pair;
}

async function rawOf(key: CryptoKey): Promise<Uint8Array<ArrayBuffer>> {
  const exported = await crypto.subtle.exportKey('raw', key);
  if (!(exported instanceof ArrayBuffer)) throw new Error('Expected raw bytes');
  return new Uint8Array(exported);
}

async function jwkOf(key: CryptoKey): Promise<JsonWebKey> {
  const exported = await crypto.subtle.exportKey('jwk', key);
  if (exported instanceof ArrayBuffer) throw new Error('Expected a JWK');
  return exported;
}

async function vapidConfig() {
  const pair = await keyPair({ name: 'ECDSA', namedCurve: 'P-256' }, ['sign', 'verify']);
  const privateJwk = await jwkOf(pair.privateKey);
  const publicJwk = await jwkOf(pair.publicKey);
  const raw = await rawOf(pair.publicKey);
  return {
    config: {
      publicKey: base64urlEncode(raw),
      privateKey: JSON.stringify(privateJwk),
      subject: 'https://comandes.test',
    },
    publicJwk,
  };
}

/** A browser's subscription: its ECDH key pair and a 16-byte auth secret. */
async function browser() {
  const pair = await keyPair({ name: 'ECDH', namedCurve: 'P-256' }, ['deriveBits']);
  const raw = await rawOf(pair.publicKey);
  return {
    privateKey: pair.privateKey,
    keys: { p256dh: base64urlEncode(raw), auth: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))) },
  };
}

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, data));
}

function join(...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** What the browser does with a push (RFC 8291 § 3), written out here on its own. */
async function decrypt(body: Uint8Array<ArrayBuffer>, uaPrivate: CryptoKey, keys: { p256dh: string; auth: string }) {
  const salt = body.slice(0, 16);
  const idlen = body[20] ?? 0;
  const asPublic = body.slice(21, 21 + idlen);
  const ciphertext = body.slice(21 + idlen);
  const uaPublic = base64urlDecode(keys.p256dh);
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const algorithm = { name: 'ECDH', public: asKey };
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits(algorithm, uaPrivate, 256));
  const text = new TextEncoder();
  const prkKey = await hmac(base64urlDecode(keys.auth), ecdh);
  const ikm = (await hmac(prkKey, join(text.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])))).slice(
    0,
    32,
  );
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, join(text.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, join(text.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const record = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext));
  expect(record.at(-1)).toBe(2);
  return new TextDecoder().decode(record.slice(0, -1));
}

describe('Web Push', () => {
  it('encrypts exactly as RFC 8291’s own example', async () => {
    const asPublic = base64urlDecode(
      'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    );
    const point = { x: base64urlEncode(asPublic.slice(1, 33)), y: base64urlEncode(asPublic.slice(33, 65)) };
    const localKeys = {
      privateKey: await crypto.subtle.importKey(
        'jwk',
        { kty: 'EC', crv: 'P-256', ...point, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' },
        { name: 'ECDH', namedCurve: 'P-256' },
        true,
        ['deriveBits'],
      ),
      publicKey: await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
    };
    const body = await encryptPayload(
      {
        endpoint: 'https://push.example.net/push/JzLQ3raZJfFBR0aqvOMsLrt54w4rJUsV',
        keys: {
          p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
          auth: 'BTBZMqHH6r4Tts7J_aSIgg',
        },
      },
      new TextEncoder().encode('When I grow up, I want to be a watermelon'),
      { localKeys, salt: base64urlDecode('DGv6ra1nlYgDCS1FRnbzlw') },
    );
    expect(base64urlEncode(body)).toBe(
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3' +
        'jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    );
  });

  it('sends an aes128gcm notice the browser can read, signed with VAPID, the order as topic', async () => {
    const vapid = await vapidConfig();
    const ua = await browser();
    let status = 201;
    const captured = stubFetch('https://push.test/', () => new Response(null, { status }));
    const payload = {
      title: 'De camí',
      body: 'La teva comanda 12 ja és de camí.',
      url: `/q/comanda/${ORDER}`,
      tag: ORDER,
    };
    expect(await sendWebPush(vapid.config, { endpoint: 'https://push.test/abc', keys: ua.keys }, payload)).toBe('sent');
    const request = captured[0];
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('content-encoding')).toBe('aes128gcm');
    expect(request?.headers.get('ttl')).toBe('3600');
    expect(request?.headers.get('urgency')).toBe('high');
    expect(request?.headers.get('topic')).toBe(ORDER);
    const raw = request?.raw ?? new Uint8Array();
    expect(JSON.parse(await decrypt(raw, ua.privateKey, ua.keys))).toEqual(payload);
    const authorization = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/u.exec(
      request?.headers.get('authorization') ?? '',
    );
    expect(authorization?.[2]).toBe(vapid.config.publicKey);
    const verified = await jwtVerify(authorization?.[1] ?? '', await importJWK({ ...vapid.publicJwk }, 'ES256'), {
      audience: 'https://push.test',
    });
    expect(verified.payload.sub).toBe('https://comandes.test');
    status = 410;
    expect(await sendWebPush(vapid.config, { endpoint: 'https://push.test/abc', keys: ua.keys }, payload)).toBe('gone');
  });

  it('knows the browsers’ push services, and nothing else', () => {
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://web.push.apple.com/QGz',
      'https://api.push.apple.com/3/device/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ]) {
      expect(isPushServiceEndpoint(endpoint, 'production')).toBe(true);
    }
    for (const endpoint of [
      'https://internal.attacker.example/collect',
      'http://fcm.googleapis.com/fcm/send/abc',
      'https://fcm.googleapis.com.attacker.example/x',
      'https://fcm.googleapis.com:8443/x',
      'https://user@fcm.googleapis.com/x',
      'https://push.test/abc',
      'not a url',
    ]) {
      expect(isPushServiceEndpoint(endpoint, 'production')).toBe(false);
    }
    expect(isPushServiceEndpoint('https://push.test/abc', 'local')).toBe(true);
  });

  it('hands the VAPID key only to our own customer app, not to other apps or members', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const vapid = (await vapidConfig()).config;
    const vapidEnv = {
      ...env,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: vapid.subject,
    };
    const quina = await call('/api-clients', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { name: unique('quina'), allowedOrigins: ['https://quina.example.org'], scopes: [{ kind: 'orders' }] },
    });
    expectStatus(quina, 201);
    const read = async (path: string, headers: Record<string, string>) => {
      const ctx = createExecutionContext();
      const response = await app.fetch(new Request(`${ORIGIN}/v1${path}`, { headers }), vapidEnv, ctx);
      await waitOnExecutionContext(ctx);
      expect(response.status).toBe(200);
      return response.json();
    };
    const ours = await read(`/events/${event.id}`, { origin: ORIGIN });
    expect(ours).toMatchObject({ webPush: { vapidPublicKey: vapid.publicKey } });
    expect(await read(`/events/by-slug/${event.slug}`, { origin: ORIGIN })).toHaveProperty('webPush');
    const theirs = await read(`/events/${event.id}`, {
      origin: 'https://quina.example.org',
      'comandes-client': text(quina.body, 'client', 'publishableKey'),
    });
    expect(theirs).not.toHaveProperty('webPush');
    expect(theirs).toHaveProperty('name');
    expect(await read(`/events/${event.id}`, owner.auth)).not.toHaveProperty('webPush');
  });

  it('saves a customer’s subscription once per endpoint, and is off without VAPID or for apps without comandes’ push', async () => {
    const owner = await person({ admin: true });
    await fillOrganization(owner);
    const event = await createEvent(owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const customer = await call(`/events/${event.id}/customers`, { method: 'POST', headers: { origin: ORIGIN } });
    expectStatus(customer, 201);
    const token = text(customer.body, 'token');
    const vapid = (await vapidConfig()).config;
    const vapidEnv = {
      ...env,
      VAPID_PUBLIC_KEY: vapid.publicKey,
      VAPID_PRIVATE_KEY: vapid.privateKey,
      VAPID_SUBJECT: vapid.subject,
    };
    const subscription = { endpoint: 'https://push.test/customer-1', keys: (await browser()).keys };
    const save = async (environment: Env) => {
      const ctx = createExecutionContext();
      const response = await app.fetch(
        new Request(`${ORIGIN}/v1/events/${event.id}/customers/me/push-subscriptions`, {
          method: 'POST',
          headers: { origin: ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(subscription),
        }),
        environment,
        ctx,
      );
      await waitOnExecutionContext(ctx);
      return { status: response.status, body: await response.json() };
    };
    const off = await save(env);
    expect(off.status).toBe(503);
    expect(field(off.body, 'feature')).toBe('webPush');
    const first = await save(vapidEnv);
    expect(first.status).toBe(201);
    const again = await save(vapidEnv);
    expect(field(again.body, 'id')).toBe(field(first.body, 'id'));

    const ctx = createExecutionContext();
    const removed = await app.fetch(
      new Request(`${ORIGIN}/v1/events/${event.id}/customers/me/push-subscriptions/${text(first.body, 'id')}`, {
        method: 'DELETE',
        headers: { origin: ORIGIN, authorization: `Bearer ${token}` },
      }),
      vapidEnv,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(removed.status).toBe(204);
  });
});

describe('the push outbox', () => {
  const APPLE = 'https://api.push.apple.com/3/device/';
  const ApnsBody = z.object({
    aps: z.object({ alert: z.object({ title: z.string(), body: z.string() }) }),
    body: z.record(z.string(), z.unknown()),
  });

  async function registerToken(who: { readonly auth: Record<string, string> }, token: string) {
    const result = await call('/me/push-token', {
      method: 'PUT',
      headers: who.auth,
      json: { platform: 'ios', device: { provider: 'apns', token, appId: 'org.barrakudesbegur.comandes' } },
    });
    expect(result.status).toBeLessThan(300);
  }

  /** The pushes Apple got for one token. */
  function toPhone(captured: readonly Captured[], token: string) {
    return captured
      .filter((request) => request.url === APPLE + token)
      .map((request) => ApnsBody.parse(JSON.parse(request.body)));
  }

  /**
   * Runs the push outbox twice from just before `seq`, with APNs set up: the tests' env has no push credentials, so
   * the room's own alarm, which already ran, sent nothing.
   */
  async function pushFrom(eventId: string, seq: number) {
    const { apns } = await apnsKey();
    await inRoom(
      eventId,
      async (host) => {
        host.sql.exec(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          OUTBOX_META_KEY,
          JSON.stringify({ endpoints: {}, push: { seq } }),
        );
        await runPush(host, Date.now());
        await runPush(host, Date.now());
      },
      { push: { apns } },
    );
  }

  it('tells the runner a delivery for their table is ready, once, from W2a’s real entries', async () => {
    const night = await openNight();
    const runner = await devLogin(`${unique('runner')}@barrakudesbegur.org`);
    const phone = 'a7'.repeat(32);
    await registerToken(runner, phone);
    const assigned = await call(`/events/${night.eventId}/assignments`, {
      method: 'PUT',
      headers: night.owner.auth,
      json: { memberId: runner.id, tableIds: [night.tableId] },
    });
    expectStatus(assigned, 200);
    const before = await inRoom(night.eventId, (host) => Promise.resolve(host.room.lastSeq));
    const captured = stubFetch(APPLE, () => new Response(null, { status: 200 }));
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua)], handover: TO_TABLE });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    const ready = await orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`);
    expectStatus(ready, 200);

    await pushFrom(night.eventId, before);
    // Exactly once, though the outbox ran twice.
    const readies = toPhone(captured, phone).filter((message) => message.body['kind'] === 'order.ready');
    expect(readies).toHaveLength(1);
    expect(readies[0]).toMatchObject({
      aps: { alert: { title: `Comanda ${String(field(ready.body, 'number'))} llesta` } },
      body: { orderId },
    });
  });

  it('tells the member waiting at the bar that their order on the spot is ready, from W2a’s real entries', async () => {
    const night = await openNight();
    const pau = await devLogin(`${unique('pau')}@barrakudesbegur.org`);
    const phone = 'b8'.repeat(32);
    await registerToken(pau, phone);
    const before = await inRoom(night.eventId, (host) => Promise.resolve(host.room.lastSeq));
    const captured = stubFetch(APPLE, () => new Response(null, { status: 200 }));
    const placed = await memberOrder(pau, night.eventId, { lines: [line(night.aigua)], handover: ON_THE_SPOT });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    expectStatus(await orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`), 200);

    await pushFrom(night.eventId, before);
    expect(toPhone(captured, phone).find((message) => message.body['kind'] === 'order.ready')).toMatchObject({
      aps: { alert: { title: 'Ja està llesta' } },
      body: { orderId },
    });
  });

  it('pushes stock news to the event’s managers, and never history or stale news', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner);
    const manager = await devLogin(`${unique('manager')}@barrakudesbegur.org`);
    const named = await call(`/events/${event.id}/managers/${manager.id}`, { method: 'PUT', headers: owner.auth });
    expect(named.status).toBeLessThan(300);
    const phone = 'c9'.repeat(32);
    await registerToken(manager, phone);
    const { apns } = await apnsKey();
    const captured = stubFetch(APPLE, () => new Response(null, { status: 200 }));
    const entryId = 'ent_01jfcccccccccccccccccccccc';
    const menuEntryId =
      parseId('menuEntry', entryId) ??
      (() => {
        throw new Error('id');
      })();
    const soldOut = {
      type: 'menu.entry_updated' as const,
      members: {
        type: 'menu.entry_updated',
        entry: { id: entryId, name: 'Pizza', availability: { kind: 'soldOut', cause: 'stock' } },
      },
      audit: stockAudit(menuEntryId, { kind: 'limited', remaining: 1 }, { kind: 'soldOut', cause: 'stock' }),
    };
    await inRoom(
      event.id,
      async (host) => {
        // A room that never pushed starts at its end: nothing old goes out.
        await runPush(host, Date.now());
        expect(captured).toHaveLength(0);
        appendEntries(host, [soldOut], new Date(Date.now() - 10 * 60_000).toISOString());
        await runPush(host, Date.now());
        expect(captured).toHaveLength(0);
        appendEntries(host, [soldOut], new Date().toISOString());
        host.sql.resetCounters();
        await runPush(host, Date.now());
        expect(captured.map((request) => request.url)).toEqual([APPLE + phone]);
        expect(JSON.parse(captured[0]?.body ?? '{}')).toEqual({
          aps: { alert: { title: 'Esgotat: Pizza', body: 'S’ha acabat l’estoc.' }, sound: 'default' },
          body: { kind: 'stock.soldOut', eventId: event.id, menuEntryId: entryId },
        });
        expect(captured[0]?.headers.get('apns-collapse-id')).toBe(`stock:${entryId}`);
        await runPush(host, Date.now());
        expect(captured).toHaveLength(1);
      },
      { push: { apns } },
    );
  });

  it('tells the customer their pickup is ready by Web Push, and forgets their subscription once it’s collected', async () => {
    const night = await openNight();
    fakeStripe();
    const placed = await customerOrder(night.eventId, {
      lines: [line(night.aigua)],
      handover: PICKUP,
      paymentChoice: 'atHandover',
      expectedTotalCents: 150,
    });
    expectStatus(placed, 201);
    const token = text(placed.body, 'customer', 'token');
    const orderId = text(placed.body, 'order', 'id');
    const vapid = (await vapidConfig()).config;
    const subscription = { endpoint: 'https://push.test/laia', keys: (await browser()).keys };
    const ctx = createExecutionContext();
    const saved = await app.fetch(
      new Request(`${ORIGIN}/v1/events/${night.eventId}/customers/me/push-subscriptions`, {
        method: 'POST',
        headers: { origin: ORIGIN, authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(subscription),
      }),
      { ...env, VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: vapid.subject },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(saved.status).toBe(201);
    const before = await inRoom(night.eventId, (host) => Promise.resolve(host.room.lastSeq));
    const captured: Captured[] = stubFetch('https://', () => new Response(null, { status: 201 }));
    expectStatus(await orderAction(night.owner, night.eventId, orderId, `tickets/${night.stationId}/ready`), 200);
    expectStatus(await orderAction(night.owner, night.eventId, orderId, 'hand-over'), 200);

    await inRoom(
      night.eventId,
      async (host) => {
        // From just before the change, whatever the room's own alarm already did (it runs without VAPID).
        host.sql.exec(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
          OUTBOX_META_KEY,
          JSON.stringify({ endpoints: {}, push: { seq: before } }),
        );
        await runPush(host, Date.now());
        const left = host.sql.all(z.object({ id: z.string() }), 'SELECT id FROM push_subscriptions');
        expect(left).toEqual([]);
      },
      { webPush: vapid },
    );
    const pushes = captured.filter((request) => request.url === 'https://push.test/laia');
    expect(pushes.map((request) => request.headers.get('topic'))).toEqual([orderId]);
  });
});
