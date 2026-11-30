import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { verifyCustomerProof } from '@comandes/contract';

import {
  admin,
  call,
  createEvent,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  MEMBER_WEB_ORIGIN,
  ORIGIN,
  text,
  unique,
} from './helpers.ts';

const QUINA = 'https://quina.example.org';

async function quinaClient() {
  const owner = await admin();
  const created = await call('/api-clients', {
    method: 'POST',
    headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
    json: { name: unique('quina'), allowedOrigins: [QUINA], scopes: [{ kind: 'orders' }] },
  });
  expectStatus(created, 201);
  return {
    owner,
    id: text(created.body, 'client', 'id'),
    publishableKey: text(created.body, 'client', 'publishableKey'),
    secretKey: text(created.body, 'secretKey'),
    proofKey: text(created.body, 'proofKey'),
  };
}

describe('API keys', () => {
  it('creates a client with a publishable key and a secret key shown once, stored as a hash', async () => {
    const client = await quinaClient();
    expect(client.publishableKey).toMatch(/^cpk_/u);
    expect(client.secretKey).toMatch(/^csk_/u);
    const stored = await env.DB.prepare('SELECT secret_key_hash, secret_key_hint FROM api_clients WHERE id = ?')
      .bind(client.id)
      .first();
    expect(stored).toMatchObject({ secret_key_hint: client.secretKey.slice(-4) });
    expect(JSON.stringify(stored)).not.toContain(client.secretKey);
    const listed = await call(`/api-clients/${client.id}`, { headers: client.owner.auth });
    expect(listed.body).not.toHaveProperty('secretKey');
  });

  it('lets a publishable key in only from its own origins, and a secret key from anywhere', async () => {
    const client = await quinaClient();
    const event = await createEvent(client.owner);
    const fromQuina = await call(`/events/${event.id}`, {
      headers: { 'comandes-client': client.publishableKey, origin: QUINA },
    });
    expectStatus(fromQuina, 200);
    expect(fromQuina.headers.get('access-control-allow-origin')).toBe(QUINA);
    expect(fromQuina.headers.get('access-control-allow-credentials')).toBeNull();
    const fromElsewhere = await call(`/events/${event.id}`, {
      headers: { 'comandes-client': client.publishableKey, origin: 'https://evil.example' },
    });
    expectStatus(fromElsewhere, 403);
    const fromServer = await call(`/events/${event.id}`, { headers: { authorization: `Bearer ${client.secretKey}` } });
    expectStatus(fromServer, 200);
    // Unknown keys are refused, and nothing gets in with no credentials at all.
    expectStatus(
      await call(`/events/${event.id}`, { headers: { authorization: `Bearer csk_${'0'.repeat(32)}` } }),
      401,
    );
    expectStatus(await call(`/events/${event.id}`), 401);
    // comandes' own customer app, on the same origin, needs no key.
    expectStatus(await call(`/events/${event.id}`, { headers: { origin: ORIGIN } }), 200);
  });

  it('rotates keys: the old ones stop working at once', async () => {
    const client = await quinaClient();
    const event = await createEvent(client.owner);
    const rotated = await call(`/api-clients/${client.id}/rotate-keys`, {
      method: 'POST',
      headers: client.owner.auth,
      json: { keys: ['publishable', 'secret'] },
    });
    expectStatus(rotated, 200);
    const secretKey = text(rotated.body, 'secretKey');
    expectStatus(await call(`/events/${event.id}`, { headers: { authorization: `Bearer ${client.secretKey}` } }), 401);
    expect((await call(`/events/${event.id}`, { headers: { authorization: `Bearer ${secretKey}` } })).status).toBe(200);
  });

  it('issues customer tokens per event, hashed, only while the event is open', async () => {
    const client = await quinaClient();
    await fillOrganization(client.owner);
    const event = await createEvent(client.owner);
    const headers = { 'comandes-client': client.publishableKey, origin: QUINA, 'idempotency-key': idempotencyKey() };
    const closed = await call(`/events/${event.id}/customers`, { method: 'POST', headers });
    expect(field(closed.body, 'code')).toBe('eventNotOpen');
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: client.owner.auth }), 200);
    const created = await call(`/events/${event.id}/customers`, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': idempotencyKey() },
    });
    expectStatus(created, 201);
    const token = text(created.body, 'token');
    expect(token).toMatch(/^ct_/u);
    // The customer token, with the client key, reaches the customer's own stream.
    const stream = await call(`/events/${event.id}/customers/me/stream`, {
      headers: { 'comandes-client': client.publishableKey, authorization: `Bearer ${token}` },
    });
    expectStatus(stream, 200);
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    await stream.response.body?.cancel();
    // Another event's room doesn't know it.
    const other = await createEvent(client.owner);
    const elsewhere = await call(`/events/${other.id}/customers/me/stream`, {
      headers: { authorization: `Bearer ${token}`, 'comandes-client': client.publishableKey },
    });
    expectStatus(elsewhere, 401);
  });
});

describe('CORS', () => {
  async function preflight(origin: string) {
    return call('/events', {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization, comandes-client',
      },
    });
  }

  it('answers preflights from clients’ origins for a day, without credentials', async () => {
    await quinaClient();
    const result = await preflight(QUINA);
    expect(result.status).toBe(204);
    expect(result.headers.get('access-control-allow-origin')).toBe(QUINA);
    expect(result.headers.get('access-control-max-age')).toBe('86400');
    expect(result.headers.get('access-control-allow-credentials')).toBeNull();
    expect(result.headers.get('access-control-allow-headers')).toContain('comandes-client');
  });

  it('gives credentials only to the member web origins, and nothing to unknown origins', async () => {
    const member = await preflight(MEMBER_WEB_ORIGIN);
    expect(member.headers.get('access-control-allow-credentials')).toBe('true');
    const unknown = await preflight('https://unknown.example');
    expect(unknown.status).toBe(403);
    expect(unknown.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('customer proofs', () => {
  it('sign each customer with the calling app’s proof key, which D1 keeps sealed', async () => {
    const client = await quinaClient();
    expect(client.proofKey).toMatch(/^cpr_/u);
    const event = await createEvent(client.owner);
    await fillOrganization(client.owner);
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: client.owner.auth }), 200);
    const fromQuina = { 'comandes-client': client.publishableKey, origin: QUINA };
    const issued = await call(`/events/${event.id}/customers`, {
      method: 'POST',
      headers: { ...fromQuina, 'idempotency-key': idempotencyKey() },
    });
    expectStatus(issued, 201);
    const customerId = text(issued.body, 'customerId');
    const proof = text(issued.body, 'customerProof');
    expect(await verifyCustomerProof(client.proofKey, event.id, customerId, proof)).toBe(true);
    expect(await verifyCustomerProof(client.proofKey, event.id, 'cus_01jfaaaaaaaaaaaaaaaaaaaaaa', proof)).toBe(false);
    // The phone can ask again, with its token.
    const me = await call(`/events/${event.id}/customers/me`, {
      headers: { ...fromQuina, authorization: `Bearer ${text(issued.body, 'token')}` },
    });
    expectStatus(me, 200);
    expect(me.body).toEqual({ customerId, customerProof: proof });
    // Our own app signs with its own key (made on first use): another proof for the same customer.
    const ours = await call(`/events/${event.id}/customers/me`, {
      headers: { origin: ORIGIN, authorization: `Bearer ${text(issued.body, 'token')}` },
    });
    expect(field(ours.body, 'customerProof')).not.toBe(proof);
    const stored = await env.DB.prepare('SELECT proof_key FROM api_clients WHERE id = ?').bind(client.id).first();
    expect(String(field(stored, 'proof_key'))).toMatch(/^v1\./u);
    expect(JSON.stringify(stored)).not.toContain(client.proofKey);

    // Rotating `proof` makes a new key, and every proof changes.
    const rotated = await call(`/api-clients/${client.id}/rotate-keys`, {
      method: 'POST',
      headers: { ...client.owner.auth, 'idempotency-key': idempotencyKey() },
      json: { keys: ['proof'] },
    });
    expectStatus(rotated, 200);
    const newKey = text(rotated.body, 'proofKey');
    expect(newKey).not.toBe(client.proofKey);
    expect(rotated.body).not.toHaveProperty('secretKey');
    const after = await call(`/events/${event.id}/customers/me`, {
      headers: { ...fromQuina, authorization: `Bearer ${text(issued.body, 'token')}` },
    });
    const newProof = text(after.body, 'customerProof');
    expect(newProof).not.toBe(proof);
    expect(await verifyCustomerProof(newKey, event.id, customerId, newProof)).toBe(true);
  });
});
