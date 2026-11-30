import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { verifyCustomerProof } from '@comandes/contract';

import { newId } from '../src/auth/crypto.ts';
import { config } from '../src/env.ts';
import { QUINA_WEBHOOK } from '../src/seed/quina.ts';
import { runSeed, SeedInput } from '../src/seed/run.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import { stubFetch } from './integrations-host.ts';

const TOKEN = 'test-seed-token-0123456789abcdef0123';
const QUINA_ORIGIN = 'https://quina.barrakudesbegur.org';

afterEach(() => {
  vi.restoreAllMocks();
});

/** The seed as the tests' environment runs it: local. */
function seed(json: Record<string, unknown>) {
  return call('/internal/seed', { method: 'POST', headers: { 'comandes-seed-token': TOKEN }, json });
}

/** The seed as staging runs it: the same code and storage, with a staging config. */
function seedStaging(input: z.input<typeof SeedInput>) {
  return runSeed(env, { ...config(env), environment: 'staging' }, SeedInput.parse(input), newId('request'));
}

/** What D1 keeps for quina's client and its endpoints. */
async function stored(clientId: string) {
  const client = await env.DB.prepare('SELECT proof_key FROM api_clients WHERE id = ?').bind(clientId).first();
  const endpoints = await env.DB.prepare('SELECT * FROM webhook_endpoints WHERE api_client_id = ?')
    .bind(clientId)
    .all();
  return { proofKey: String(field(client, 'proof_key')), endpoints: endpoints.results };
}

describe('the seed', () => {
  it('needs its token', async () => {
    expectStatus(await call('/internal/seed', { method: 'POST', json: {} }), 404);
    const wrong = await call('/internal/seed', {
      method: 'POST',
      headers: { 'comandes-seed-token': 'wrong' },
      json: {},
    });
    expect(wrong.status).toBe(404);
  });

  it('loads the Quina test events with the card entries and quina’s keys, and can run again', async () => {
    const files = { 'product-cervesa.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' };
    const first = await call('/internal/seed', {
      method: 'POST',
      headers: { 'comandes-seed-token': TOKEN },
      json: { files },
    });
    expectStatus(first, 200);
    expect(field(first.body, 'uploadedIllustrations')).toBe(1);
    expect(text(first.body, 'apiClient', 'publishableKey')).toMatch(/^cpk_/u);
    expect(text(first.body, 'apiClient', 'secretKey')).toMatch(/^csk_/u);
    expect(text(first.body, 'apiClient', 'proofKey')).toMatch(/^cpr_/u);
    expect(first.body).not.toHaveProperty('webhook');
    const quina = field(first.body, 'events', 0);
    expect(quina).toMatchObject({ slug: 'quina-prova', name: 'Quina Musical (prova)', status: 'open' });
    expect(field(quina, 'cards', 'normal')).toMatchObject({ priceCents: 1200 });
    expect(field(quina, 'tables')).toHaveLength(13);
    expect(field(first.body, 'events', 1)).toMatchObject({ slug: 'assaig', name: 'Assaig', status: 'open' });

    // quina reads the card entries' variant ids from the public menu, with its key, from its origin.
    const eventId = text(quina, 'id');
    const menu = await call(`/events/${eventId}/menu`, {
      headers: {
        'comandes-client': text(first.body, 'apiClient', 'publishableKey'),
        origin: QUINA_ORIGIN,
      },
    });
    expectStatus(menu, 200);
    const entries = field(menu.body, 'entries') as { name: string; variants: unknown[] }[]; // The contract's Menu.
    const cards = entries.filter((entry) => entry.name.startsWith('Cartró'));
    expect(cards.map((entry) => entry.variants.length)).toEqual([1, 1]);
    expect(entries.find((entry) => entry.name === 'Combinat')).toMatchObject({
      alcohol: true,
      optionGroups: [{ name: 'Amb què?', min: 1, max: 1 }],
      combinations: [{ illustration: { mediaType: 'image/svg+xml' } }],
    });
    const illustration = await call('/illustrations/product-cervesa.svg');
    expectStatus(illustration, 200);
    expect(illustration.headers.get('content-type')).toBe('image/svg+xml');

    const again = await call('/internal/seed', { method: 'POST', headers: { 'comandes-seed-token': TOKEN }, json: {} });
    expectStatus(again, 200);
    expect(field(again.body, 'events', 0, 'id')).toBe(eventId);
    expect(field(again.body, 'apiClient', 'id')).toBe(field(first.body, 'apiClient', 'id'));
    expect(again.body).not.toHaveProperty('apiClient.secretKey');
  });

  it('locally gives quina its proof key, sealed, rotated only when asked, and no webhook endpoint', async () => {
    // quina's webhook URL is its production cloud: never subscribed from a local run, and an old one is removed.
    stubFetch(`${QUINA_ORIGIN}/`, () => new Response(null, { status: 204 }));
    const first = await seed({});
    expectStatus(first, 200);
    const clientId = text(first.body, 'apiClient', 'id');
    // A database seeded before (or copied from staging) still has quina's endpoint.
    await seedStaging({});
    expect((await stored(clientId)).endpoints).toHaveLength(1);
    // A run before this test (same storage) may have made the proof key: rotating gives a fresh one either way.
    const made = await seed({ rotateQuinaSecrets: true });
    expectStatus(made, 200);
    expect(made.body).not.toHaveProperty('webhook');
    const proofKey = text(made.body, 'apiClient', 'proofKey');
    expect(proofKey).toMatch(/^cpr_/u);
    const kept = await stored(clientId);
    expect(kept.endpoints).toEqual([]);
    expect(kept.proofKey).toMatch(/^v1\./u);
    expect(kept.proofKey).not.toContain(proofKey);

    // Again: no proof key shown, and still no endpoint.
    const again = await seed({});
    expectStatus(again, 200);
    expect(again.body).not.toHaveProperty('apiClient.proofKey');
    expect(again.body).not.toHaveProperty('webhook');
    expect((await stored(clientId)).endpoints).toEqual([]);

    // Rotated: a new proof key.
    const rotated = await seed({ rotateQuinaSecrets: true });
    expectStatus(rotated, 200);
    const newProofKey = text(rotated.body, 'apiClient', 'proofKey');
    expect(newProofKey).not.toBe(proofKey);
    expect(rotated.body).not.toHaveProperty('apiClient.secretKey');
    expect(rotated.body).not.toHaveProperty('webhook');

    // quina's customers come with proofs made with the key the seed answered.
    const eventId = text(rotated.body, 'events', 0, 'id');
    const issued = await call(`/events/${eventId}/customers`, {
      method: 'POST',
      headers: {
        'comandes-client': text(rotated.body, 'apiClient', 'publishableKey'),
        origin: QUINA_ORIGIN,
        'idempotency-key': idempotencyKey(),
      },
    });
    expectStatus(issued, 201);
    expect(
      await verifyCustomerProof(
        newProofKey,
        eventId,
        text(issued.body, 'customerId'),
        text(issued.body, 'customerProof'),
      ),
    ).toBe(true);
  });

  it('elsewhere gives quina its proof key and one webhook endpoint, both sealed, rotated only when asked', async () => {
    stubFetch(`${QUINA_ORIGIN}/`, () => new Response(null, { status: 204 }));
    const first = await seedStaging({});
    const clientId = first.apiClient.id;
    // A run before this test (same storage) may have made them: rotating gives fresh ones either way.
    const fresh = first.webhook?.secret !== undefined && first.apiClient.proofKey !== undefined;
    const made = fresh ? first : await seedStaging({ rotateQuinaSecrets: true });
    const proofKey = made.apiClient.proofKey ?? '';
    const secret = made.webhook?.secret ?? '';
    expect(proofKey).toMatch(/^cpr_/u);
    expect(secret).toMatch(/^whsec_/u);
    expect(made.webhook).toMatchObject({ url: QUINA_WEBHOOK.url, types: QUINA_WEBHOOK.eventTypes });
    const webhookId = made.webhook?.id;
    let kept = await stored(clientId);
    expect(kept.proofKey).toMatch(/^v1\./u);
    expect(kept.proofKey).not.toContain(proofKey);
    expect(kept.endpoints).toHaveLength(1);
    expect(field(kept.endpoints[0], 'id')).toBe(webhookId);
    expect(String(field(kept.endpoints[0], 'secret'))).toMatch(/^v1\./u);
    expect(JSON.stringify(kept.endpoints)).not.toContain(secret.slice('whsec_'.length));

    // Again: the same endpoint, no second one, and no secret shown.
    const again = await seedStaging({});
    expect(again.webhook?.id).toBe(webhookId);
    expect(again).not.toHaveProperty('apiClient.proofKey');
    expect(again).not.toHaveProperty('webhook.secret');
    expect((await stored(clientId)).endpoints).toHaveLength(1);

    // Rotated: new ones for the same endpoint; the old signing secret still signs for 24 h.
    const rotated = await seedStaging({ rotateQuinaSecrets: true });
    expect(rotated.webhook?.id).toBe(webhookId);
    expect(rotated.apiClient.proofKey).toMatch(/^cpr_/u);
    expect(rotated.apiClient.proofKey).not.toBe(proofKey);
    expect(rotated.webhook?.secret).toMatch(/^whsec_/u);
    expect(rotated.webhook?.secret).not.toBe(secret);
    expect(rotated).not.toHaveProperty('apiClient.secretKey');
    kept = await stored(clientId);
    expect(kept.endpoints).toHaveLength(1);
    expect(String(field(kept.endpoints[0], 'previous_secret'))).toMatch(/^v1\./u);
  });
});
