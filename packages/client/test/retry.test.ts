import { describe, expect, it } from 'vitest';

import { idempotencyKeyHeader } from '../src/idempotency.ts';
import { ifMatch, newIdempotencyKey } from '../src/index.ts';
import { backoffDelay, parseRetryAfter } from '../src/retry.ts';

describe('parseRetryAfter', () => {
  it('reads delta-seconds and HTTP dates', () => {
    const now = Date.parse('2026-12-27T20:00:00Z');
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Sun, 27 Dec 2026 20:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('Sun, 27 Dec 2026 19:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(null, now)).toBeUndefined();
  });
});

describe('backoffDelay', () => {
  const options = { baseDelayMs: 400, maxDelayMs: 8000 };

  it('doubles each time, with half of it random, up to the cap', () => {
    expect(backoffDelay(0, options, () => 0)).toBe(200);
    expect(backoffDelay(0, options, () => 1)).toBe(400);
    expect(backoffDelay(3, options, () => 0)).toBe(1600);
    expect(backoffDelay(3, options, () => 1)).toBe(3200);
    expect(backoffDelay(10, options, () => 1)).toBe(8000);
    expect(backoffDelay(10, options, () => 0)).toBe(4000);
  });
});

describe('idempotency keys and versions', () => {
  it('makes a fresh UUID each time, sent as a Structured Field String', () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(newIdempotencyKey()).not.toBe(key);
    expect(idempotencyKeyHeader(key)).toBe(`"${key}"`);
    expect(() => idempotencyKeyHeader('short')).toThrow(TypeError);
  });

  it('turns a version, or what has one, into If-Match', () => {
    expect(ifMatch(3)).toBe('"3"');
    expect(ifMatch({ version: 12 })).toBe('"12"');
    expect(() => ifMatch(0)).toThrow(TypeError);
  });
});
