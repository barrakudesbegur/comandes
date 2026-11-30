import { describe, expect, expectTypeOf, it } from 'vitest';

import { exampleId, type WebhookPayload } from '@comandes/contract';

import { signWebhook, verifyWebhook, verifyWebhookSignature, WebhookVerificationError } from '../src/index.ts';

/**
 * The test vectors of the Standard Webhooks reference library
 * (github.com/standard-webhooks/standard-webhooks, libraries/javascript/src/webhook.test.ts).
 */
const VECTOR = {
  secret: 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw',
  id: 'msg_p5jXN8AQM9LWM0D4loKWxJek',
  timestamp: 1614265330,
  body: '{"test": 2432232314}',
  signature: 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
} as const;
const AT_VECTOR = () => VECTOR.timestamp * 1000;

async function failure(promise: Promise<unknown>): Promise<string | undefined> {
  const error: unknown = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  return error instanceof WebhookVerificationError ? error.reason : undefined;
}

function vector(overrides: Partial<{ id: string; timestamp: string; signature: string; body: string }> = {}) {
  return {
    id: VECTOR.id,
    timestamp: String(VECTOR.timestamp),
    signature: VECTOR.signature,
    body: VECTOR.body,
    ...overrides,
  };
}

describe('Standard Webhooks test vectors', () => {
  it('signs the reference payload byte for byte', async () => {
    expect(await signWebhook({ id: VECTOR.id, timestamp: VECTOR.timestamp, body: VECTOR.body }, VECTOR.secret)).toBe(
      VECTOR.signature,
    );
  });

  it('accepts the reference signature, with or without the whsec_ prefix, and from bytes', async () => {
    await expect(verifyWebhookSignature(vector(), { secret: VECTOR.secret, now: AT_VECTOR })).resolves.toBeUndefined();
    await expect(
      verifyWebhookSignature(vector(), { secret: VECTOR.secret.slice('whsec_'.length), now: AT_VECTOR }),
    ).resolves.toBeUndefined();
    await expect(
      verifyWebhookSignature(
        { ...vector(), body: new TextEncoder().encode(VECTOR.body) },
        { secret: VECTOR.secret, now: AT_VECTOR },
      ),
    ).resolves.toBeUndefined();
  });

  it('accepts a header with several signatures and skips the malformed ones', async () => {
    const signature = [
      'v1,Ceo5qEr07ixe2NLpvHk3FH9bwy/WavXrAFQ/9tdO6mc=',
      'v2,Ceo5qEr07ixe2NLpvHk3FH9bwy/WavXrAFQ/9tdO6mc=',
      'v1',
      'v1,not-base64!',
      VECTOR.signature,
    ].join(' ');
    await expect(
      verifyWebhookSignature(vector({ signature }), { secret: VECTOR.secret, now: AT_VECTOR }),
    ).resolves.toBeUndefined();
  });

  it('refuses a wrong, partial, empty or unknown-version signature', async () => {
    const options = { secret: VECTOR.secret, now: AT_VECTOR };
    expect(await failure(verifyWebhookSignature(vector({ signature: 'v1,dawfeoifkpqwoekfpqoekf' }), options))).toBe(
      'invalidSignature',
    );
    expect(await failure(verifyWebhookSignature(vector({ signature: VECTOR.signature.slice(0, 8) }), options))).toBe(
      'invalidSignature',
    );
    expect(await failure(verifyWebhookSignature(vector({ signature: 'v1,' }), options))).toBe('invalidSignature');
    expect(
      await failure(verifyWebhookSignature(vector({ signature: VECTOR.signature.replace('v1,', 'v2,') }), options)),
    ).toBe('invalidSignature');
    expect(await failure(verifyWebhookSignature(vector({ body: '{"test": 2432232315}' }), options))).toBe(
      'invalidSignature',
    );
  });

  it('refuses missing headers and a timestamp that isn’t Unix seconds', async () => {
    const options = { secret: VECTOR.secret, now: AT_VECTOR };
    expect(await failure(verifyWebhookSignature(vector({ id: '' }), options))).toBe('missingHeaders');
    expect(await failure(verifyWebhookSignature(vector({ signature: '' }), options))).toBe('missingHeaders');
    expect(await failure(verifyWebhookSignature(vector({ timestamp: 'hello' }), options))).toBe('invalidTimestamp');
  });

  it('refuses a timestamp more than 5 minutes off, either way', async () => {
    const tolerance = 5 * 60 * 1000;
    expect(
      await failure(
        verifyWebhookSignature(vector(), { secret: VECTOR.secret, now: () => AT_VECTOR() + tolerance + 1000 }),
      ),
    ).toBe('timestampTooOld');
    expect(
      await failure(
        verifyWebhookSignature(vector(), { secret: VECTOR.secret, now: () => AT_VECTOR() - tolerance - 1000 }),
      ),
    ).toBe('timestampTooNew');
    await expect(
      verifyWebhookSignature(vector(), { secret: VECTOR.secret, now: () => AT_VECTOR() + tolerance - 1000 }),
    ).resolves.toBeUndefined();
  });
});

describe('verifyWebhook', () => {
  const secret = 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw';
  const newSecret = `whsec_${btoa('a brand new secret of 32 bytes!!')}`;
  const payload = {
    type: 'order.ready',
    timestamp: '2026-12-27T20:00:00.000Z',
    eventId: exampleId('event'),
    seq: 1234,
    data: {
      order: {
        id: exampleId('order'),
        number: 12,
        status: 'ready',
        channel: 'customer',
        customerId: exampleId('customer'),
        handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' } },
        paymentState: 'paid',
        refunded: false,
        totalCents: 600,
        balanceCents: 0,
        updatedAt: '2026-12-27T20:00:00.000Z',
        version: 3,
      },
    },
  };

  async function delivery(signingSecrets: readonly string[], body = JSON.stringify(payload)): Promise<Request> {
    const id = exampleId('webhookMessage');
    const timestamp = Math.floor(Date.now() / 1000);
    const signatures = await Promise.all(signingSecrets.map((key) => signWebhook({ id, timestamp, body }, key)));
    return new Request('https://quina.example/hooks/comandes', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': id,
        'webhook-timestamp': String(timestamp),
        'webhook-signature': signatures.join(' '),
      },
      body,
    });
  }

  it('returns the payload, typed and checked against the contract', async () => {
    const verified = await verifyWebhook(await delivery([secret]), { secret });
    expectTypeOf(verified.payload).toEqualTypeOf<WebhookPayload>();
    expect(verified.id).toBe(exampleId('webhookMessage'));
    expect(verified.payload).toMatchObject({ type: 'order.ready', data: { order: { number: 12 } } });
  });

  it('works through a rotation on either side', async () => {
    // comandes signs with both while it rotates; the receiver still knows only the old one.
    await expect(verifyWebhook(await delivery([newSecret, secret]), { secret })).resolves.toBeDefined();
    // The receiver has both while it rotates; comandes already signs with the new one only.
    await expect(verifyWebhook(await delivery([newSecret]), { secret: [secret, newSecret] })).resolves.toBeDefined();
    expect(await failure(verifyWebhook(await delivery([newSecret]), { secret }))).toBe('invalidSignature');
  });

  it('takes plain headers and a raw body too, as Express or Fastify give them', async () => {
    const request = await delivery([secret]);
    const headers = Object.fromEntries(request.headers);
    const body = await request.text();
    await expect(verifyWebhook({ headers, body }, { secret })).resolves.toMatchObject({ payload: { seq: 1234 } });
  });

  it('refuses a body that is signed but isn’t a comandes webhook', async () => {
    expect(await failure(verifyWebhook(await delivery([secret], '{"test":1}'), { secret }))).toBe('invalidPayload');
  });
});
