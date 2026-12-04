import { describe, expect, it } from 'vitest';

import {
  barWidth,
  barWidths,
  clockTime,
  csvFileName,
  formatDuration,
  largestFirst,
  methodKey,
  methodLabel,
  percentLabel,
  shares,
} from '../src/features/metrics/format.ts';

describe('metrics formatting', () => {
  it('gives whole shares that add up to 100', () => {
    expect(shares([1, 1, 1])).toEqual([34, 33, 33]);
    expect(shares([1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
    // The mockup's methods: 812,50 · 512,00 · 479,50 · 275,50 €
    const methods = shares([81_250, 51_200, 47_950, 27_550]);
    expect(methods).toEqual([39, 25, 23, 13]);
    expect(methods.reduce((a, b) => a + b, 0)).toBe(100);
    // Customer against member orders: 166 and 271
    expect(shares([166, 271])).toEqual([38, 62]);
  });

  it('treats nothing and negatives as 0', () => {
    expect(shares([])).toEqual([]);
    expect(shares([0, 0])).toEqual([0, 0]);
    expect(shares([5, -3])).toEqual([100, 0]);
    expect(shares([0, 7, 0])).toEqual([0, 100, 0]);
  });

  it('measures bars from zero against the longest', () => {
    expect(barWidths([214, 131, 88, 61, 34])).toEqual([100, 61.2, 41.1, 28.5, 15.9]);
    expect(barWidth(0, 10)).toBe(0);
    expect(barWidth(-5, 10)).toBe(0);
    expect(barWidth(5, 0)).toBe(0);
    expect(barWidth(1, 1000)).toBe(2);
    expect(barWidths([0, 0])).toEqual([0, 0]);
  });

  it('labels shares as the mockup does', () => {
    expect(percentLabel(38)).toBe('38%');
    expect(percentLabel(37.6)).toBe('38%');
  });

  it('reads durations in seconds, minutes and hours', () => {
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(252)).toBe('4 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(3900)).toBe('1 h 5 min');
    expect(formatDuration(-1)).toBe('Encara no');
  });

  it('writes the clock time with two digits', () => {
    expect(clockTime(new Date(2026, 11, 27, 9, 5))).toBe('09:05');
    expect(clockTime(new Date(2026, 11, 27, 21, 48))).toBe('21:48');
    expect(clockTime('not a date')).toBe('');
  });

  it('names the payment methods as the charge sheet does', () => {
    expect(methodLabel('externalTerminal')).toBe('Datàfon');
    expect(methodLabel('customerPhone')).toBe('Mòbil del client');
  });

  it('splits the customer’s phone by provider, with no two rows alike (ADR 0015)', () => {
    const rows = [
      { method: 'cash' },
      { method: 'customerPhone', provider: 'paycomet' },
      { method: 'customerPhone', provider: 'stripe' },
      { method: 'customerPhone' },
    ] as const;
    expect(rows.map((row) => methodLabel(row.method, 'provider' in row ? row.provider : undefined))).toEqual([
      'Efectiu',
      'Mòbil del client · Paycomet',
      'Mòbil del client · Stripe',
      'Mòbil del client',
    ]);
    const keys = rows.map((row) => methodKey(row));
    expect(new Set(keys).size).toBe(rows.length);
  });

  it('puts the largest first and keeps ties in order', () => {
    expect(largestFirst([3, 9, 3, 1], (n) => n)).toEqual([9, 3, 3, 1]);
    const rows = [
      { name: 'a', n: 2 },
      { name: 'b', n: 2 },
    ];
    expect(largestFirst(rows, (row) => row.n).map((row) => row.name)).toEqual(['a', 'b']);
  });

  it('names the CSV after the event and the day', () => {
    expect(csvFileName('quina-2026', new Date(2026, 11, 27, 23, 58))).toBe('quina-2026-2026-12-27.csv');
  });
});
