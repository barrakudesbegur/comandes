import { readFileSync } from 'node:fs';

import type { OpenAPI } from '@orpc/contract';
import { Validator } from '@seriousme/openapi-schema-validator';
import { beforeAll, describe, expect, it } from 'vitest';

import { contract } from '../src/index.ts';
import { buildOpenApi, listProcedures, toOpenApi32 } from '../src/openapi.ts';

let document: OpenAPI.Document;
let document32: Record<string, unknown>;

beforeAll(async () => {
  document = await buildOpenApi();
  document32 = toOpenApi32(document);
});

function committed(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
}

function refsIn(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) refsIn(item, found);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$ref' && typeof inner === 'string') found.push(inner);
      else refsIn(inner, found);
    }
  }
  return found;
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch'] as const;

function operations(doc: OpenAPI.Document): (OpenAPI.OperationObject & { path: string; method: string })[] {
  return Object.entries(doc.paths ?? {}).flatMap(([path, item]) =>
    METHODS.flatMap((method) => {
      const op = item?.[method];
      return op === undefined ? [] : [{ ...op, path, method }];
    }),
  );
}

describe('openapi.json', () => {
  it('is valid OpenAPI 3.1', async () => {
    const result = await new Validator().validate(structuredClone(document));
    expect(result.errors).toBeUndefined();
    expect(result.valid).toBe(true);
  });

  it('is valid OpenAPI 3.2, with itemSchema on every SSE response', async () => {
    const validator = new Validator();
    const result = await validator.validate(structuredClone(document32));
    expect(result.errors).toBeUndefined();
    expect(validator.version).toBe('3.2');
    const text = JSON.stringify(document32);
    expect(text).toContain('"itemSchema"');
    expect(text).not.toMatch(/"text\/event-stream":\{"schema"/u);
  });

  it('matches the committed files (run `npm run build -w @comandes/contract`)', () => {
    expect(committed('openapi.json')).toEqual(JSON.parse(JSON.stringify(document)));
    expect(committed('openapi-3.2.json')).toEqual(JSON.parse(JSON.stringify(document32)));
  });

  it('is the same on every build', async () => {
    expect(JSON.stringify(await buildOpenApi())).toBe(JSON.stringify(document));
  });

  it('resolves every $ref to a component', () => {
    const schemas = document.components?.schemas ?? {};
    const missing = refsIn(document).filter((ref) => !(ref.replace('#/components/schemas/', '') in schemas));
    expect(missing).toEqual([]);
  });

  it('gives every operation a unique operationId, a summary, a tag and its security', () => {
    const ops = operations(document);
    const sockets = ops.filter((op) => (op as Record<string, unknown>)['x-comandes-websocket'] !== undefined);
    expect(sockets.map((op) => op.path)).toEqual(['/events/{eventId}/live']);
    expect(ops.length).toBe(listProcedures(contract).length + sockets.length);
    const ids = ops.map((op) => op.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    for (const op of ops) {
      expect(op.operationId).toMatch(/^[a-z][A-Za-z0-9]+$/u);
      expect(op.summary).toBeTruthy();
      expect(op.tags?.length).toBe(1);
      expect(op.security).toBeDefined();
    }
  });

  it('documents errors as problem+json with stable type URIs', () => {
    for (const op of operations(document)) {
      for (const [status, response] of Object.entries(op.responses ?? {})) {
        if (Number(status) < 400 || '$ref' in response) continue;
        expect(Object.keys(response.content ?? {})).toEqual(['application/problem+json']);
      }
    }
    const soldOut = document.components?.schemas?.['SoldOutProblem'];
    expect(JSON.stringify(soldOut)).toContain('"https://comandes.barrakudesbegur.org/problems/sold-out"');
  });

  it('asks for Idempotency-Key on every POST that creates something', () => {
    const creating = ['createOrder', 'createOnlinePayment'];
    for (const op of operations(document).filter((candidate) => creating.includes(candidate.operationId ?? ''))) {
      const header = op.parameters?.find((p) => 'name' in p && p.name === 'Idempotency-Key');
      expect(header).toMatchObject({ in: 'header', required: true });
    }
  });

  it('describes the webhooks with the Standard Webhooks headers', () => {
    const webhooks = (document as { webhooks?: Record<string, { post?: OpenAPI.OperationObject }> }).webhooks ?? {};
    for (const type of [
      'order.placed',
      'order.ready',
      'order.taken',
      'order.handed_over',
      'order.cancelled',
      'order.payment_updated',
      'menu.entry_updated',
    ]) {
      const names = (webhooks[type]?.post?.parameters ?? []).map((p) => ('name' in p ? p.name : ''));
      expect(names).toEqual(['webhook-id', 'webhook-timestamp', 'webhook-signature']);
    }
  });

  it('has the quina subset', () => {
    const quina = operations(document)
      .filter((op) => (op as Record<string, unknown>)['x-comandes-quina'] === true)
      .map((op) => `${op.method.toUpperCase()} ${op.path}`)
      .sort();
    expect(quina).toEqual(
      [
        'GET /events/{eventId}',
        'GET /events/{eventId}/legal',
        'GET /events/{eventId}/menu',
        'GET /events/{eventId}/tables',
        'POST /events/{eventId}/customers',
        'GET /events/{eventId}/customers/me',
        'POST /events/{eventId}/orders',
        'GET /events/{eventId}/orders',
        'GET /events/{eventId}/orders/{orderId}',
        'POST /events/{eventId}/orders/{orderId}/cancel',
        'POST /events/{eventId}/orders/{orderId}/pay-at-handover',
        'PUT /events/{eventId}/orders/{orderId}/handover-payment',
        'POST /events/{eventId}/orders/{orderId}/online-payment',
        'POST /events/{eventId}/orders/{orderId}/payment-redirect',
        'POST /events/{eventId}/orders/{orderId}/bizum-request',
        'POST /events/{eventId}/orders/{orderId}/saved-card-payment',
        'POST /events/{eventId}/card-form',
        'POST /events/{eventId}/orders/{orderId}/card-form-payment',
        'GET /events/{eventId}/customers/me/saved-card',
        'DELETE /events/{eventId}/customers/me/saved-card',
        'GET /events/{eventId}/stream',
        'GET /events/{eventId}/customers/me/stream',
        'PATCH /events/{eventId}/menu/entries/{entryId}',
      ].sort(),
    );
  });
});
