import { describe, expect, it } from 'vitest';

import {
  BIZUM_HISTORY_MS,
  BIZUM_LIMITS,
  BIZUM_REQUEST_TTL_MS,
  bizumPhone,
  bizumPhoneEnding,
  type BizumRequestRecord,
  bizumRequestVerdict,
  formatBizumPhone,
} from '../src/index.ts';

describe('a Bizum number as typed', () => {
  it('takes a Spanish mobile with or without its prefix, ignoring spaces and signs', () => {
    for (const typed of [
      '600000001',
      '600 00 00 01',
      '600-000-001',
      '(600) 000.001',
      '+34 600 000 001',
      '+34600000001',
      '0034 600000001',
      '34600000001',
      '  600000001  ',
    ]) {
      expect([typed, bizumPhone(typed)]).toEqual([typed, '+34600000001']);
    }
  });

  it('takes 7s, the test environment’s 700 000 000 among them', () => {
    expect(bizumPhone('700000000')).toBe('+34700000000');
    expect(bizumPhone('+34 700 000 002')).toBe('+34700000002');
  });

  it('refuses what can’t be a Spanish mobile', () => {
    for (const typed of [
      '',
      '60000000',
      '6000000012',
      '910000000',
      '810000000',
      '+34 910 000 000',
      'abc',
      '6x0000000',
    ]) {
      expect([typed, bizumPhone(typed)]).toEqual([typed, undefined]);
    }
  });

  it('takes a number from abroad typed with its country code', () => {
    expect(bizumPhone('+44 7700 900123')).toBe('+447700900123');
    expect(bizumPhone('0033 6 00 00 00 01')).toBe('+33600000001');
    expect(bizumPhone('+1 2')).toBeUndefined();
    expect(bizumPhone('+0 600000001')).toBeUndefined();
    expect(bizumPhone('+1234567890123456')).toBeUndefined();
  });

  it('shows a Spanish number in its usual groups, and the rest as they are', () => {
    expect(formatBizumPhone('+34600000001')).toBe('600 00 00 01');
    expect(formatBizumPhone('+447700900123')).toBe('+447700900123');
    expect(bizumPhoneEnding('+34600000001')).toBe('001');
  });

  it('waits four minutes, as Bizum does', () => {
    expect(BIZUM_REQUEST_TTL_MS).toBe(240_000);
  });
});

describe('how many Bizum requests', () => {
  const NOW = 10 * BIZUM_HISTORY_MS;
  const record = (minutesAgo: number, over: Partial<BizumRequestRecord> = {}): BizumRequestRecord => ({
    atMs: NOW - minutesAgo * 60_000,
    orderId: 'ord_a',
    customerKey: 'cus_a',
    phoneKey: 'phone_a',
    sent: true,
    ...over,
  });
  const next = { orderId: 'ord_a', customerKey: 'cus_a', phoneKey: 'phone_a', waiting: true };

  it('lets the first one go', () => {
    expect(bizumRequestVerdict([], next, NOW)).toEqual({ ok: true });
  });

  it('allows three per order, whatever came of them', () => {
    const two = [record(5, { sent: false }), record(3, { phoneKey: 'phone_b', sent: false })];
    expect(bizumRequestVerdict(two, next, NOW)).toEqual({ ok: true });
    const three = [...two, record(2, { phoneKey: 'phone_c' })];
    expect(bizumRequestVerdict(three, next, NOW)).toEqual({
      ok: false,
      limit: 'order',
      retryAfterMs: BIZUM_HISTORY_MS,
    });
    expect(bizumRequestVerdict(three, { ...next, orderId: 'ord_b' }, NOW).ok).toBe(true);
  });

  it('waits a moment before resending while the last one waits in the app, but not after a number Bizum didn’t take', () => {
    const justSent = [record(0.1)];
    expect(bizumRequestVerdict(justSent, next, NOW)).toEqual({
      ok: false,
      limit: 'resend',
      retryAfterMs: BIZUM_LIMITS.resendAfterMs - 6_000,
    });
    expect(bizumRequestVerdict([record(0.1, { sent: false })], next, NOW)).toEqual({ ok: true });
    expect(bizumRequestVerdict([record(0.5)], next, NOW)).toEqual({ ok: true });
    // Rejected in the app already: another may go at once.
    expect(bizumRequestVerdict(justSent, { ...next, waiting: false }, NOW)).toEqual({ ok: true });
  });

  it('allows a customer eight an hour, across orders', () => {
    const night = Array.from({ length: 8 }, (_, index) =>
      record(50 - index * 5, { orderId: `ord_${String(index)}`, phoneKey: `phone_${String(index)}` }),
    );
    const verdict = bizumRequestVerdict(night, { ...next, orderId: 'ord_new', phoneKey: 'phone_new' }, NOW);
    expect(verdict).toEqual({ ok: false, limit: 'customer', retryAfterMs: 10 * 60_000 });
    expect(bizumRequestVerdict(night, { ...next, orderId: 'ord_new', customerKey: 'cus_b' }, NOW).ok).toBe(true);
  });

  it('allows a number four in a quarter of an hour, whoever asks', () => {
    const four = Array.from({ length: 4 }, (_, index) =>
      record(12 - index, { orderId: `ord_${String(index)}`, customerKey: `cus_${String(index)}` }),
    );
    expect(bizumRequestVerdict(four, { ...next, orderId: 'ord_new', customerKey: 'cus_new' }, NOW)).toEqual({
      ok: false,
      limit: 'phone',
      retryAfterMs: 3 * 60_000,
    });
  });

  it('allows a number fifteen a day', () => {
    const day = Array.from({ length: 15 }, (_, index) =>
      record(60 * (index + 1), { orderId: `ord_${String(index)}`, customerKey: `cus_${String(index)}` }),
    );
    const verdict = bizumRequestVerdict(day, { ...next, orderId: 'ord_new', customerKey: 'cus_new' }, NOW);
    expect(verdict).toEqual({ ok: false, limit: 'phone', retryAfterMs: BIZUM_HISTORY_MS - 15 * 60 * 60_000 });
  });

  it('forgets what’s older than a day, and ignores what comes from the future', () => {
    const old = Array.from({ length: 20 }, () => record(24 * 60 + 1));
    expect(bizumRequestVerdict(old, next, NOW)).toEqual({ ok: true });
    expect(bizumRequestVerdict([record(-5), record(-5), record(-5)], next, NOW)).toEqual({ ok: true });
  });
});
