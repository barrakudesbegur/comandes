import { describe, expect, it } from 'vitest';

import { type RefusedCard, TYPED_CARD_LIMITS, typedCardAllowed, typedCardsPaused } from '../src/index.ts';

const MINUTE = 60_000;
const NOW = 100 * MINUTE;
const refusals = (count: number, atMs: number, customerKey = 'cus_1'): RefusedCard[] =>
  Array.from({ length: count }, () => ({ customerKey, atMs }));

describe('typedCardAllowed', () => {
  it('lets a customer miss four times in an hour, and not five', () => {
    expect(typedCardAllowed(refusals(4, NOW - MINUTE), 'cus_1', NOW)).toBe(true);
    expect(typedCardAllowed(refusals(5, NOW - MINUTE), 'cus_1', NOW)).toBe(false);
  });

  it('counts only that customer, and only the last hour', () => {
    expect(typedCardAllowed(refusals(5, NOW - MINUTE), 'cus_2', NOW)).toBe(true);
    expect(typedCardAllowed(refusals(5, NOW - 60 * MINUTE), 'cus_1', NOW)).toBe(true);
  });

  it('stops everybody for ten minutes after forty refusals in ten', () => {
    const many = Array.from({ length: 40 }, (_, index) => ({
      customerKey: `cus_${String(index)}`,
      atMs: NOW + index * 10_000,
    }));
    const last = NOW + 39 * 10_000;
    expect(typedCardAllowed(many.slice(0, 39), 'cus_new', last)).toBe(true);
    expect(typedCardAllowed(many, 'cus_new', last)).toBe(false);
    expect(typedCardAllowed(many, 'cus_new', last + TYPED_CARD_LIMITS.perEvent.pauseMs - 1)).toBe(false);
    expect(typedCardAllowed(many, 'cus_new', last + TYPED_CARD_LIMITS.perEvent.pauseMs)).toBe(true);
  });

  it('forty refusals over a longer time stop nobody', () => {
    const spread = Array.from({ length: 40 }, (_, index) => ({
      customerKey: `cus_${String(index)}`,
      atMs: NOW - index * 20_000,
    }));
    expect(typedCardAllowed(spread, 'cus_new', NOW)).toBe(true);
  });
});

describe('typedCardsPaused', () => {
  it('is about the event: one customer over their own limit pauses nobody', () => {
    const theirs = refusals(TYPED_CARD_LIMITS.perCustomer.count, NOW);
    expect(typedCardAllowed(theirs, 'cus_1', NOW)).toBe(false);
    expect(typedCardsPaused(theirs, NOW)).toBe(false);
  });

  it('lasts ten minutes from the refusal that made too many', () => {
    const many = refusals(TYPED_CARD_LIMITS.perEvent.count, NOW);
    expect(typedCardsPaused(many.slice(1), NOW)).toBe(false);
    expect(typedCardsPaused(many, NOW)).toBe(true);
    expect(typedCardsPaused(many, NOW + TYPED_CARD_LIMITS.perEvent.pauseMs - 1)).toBe(true);
    expect(typedCardsPaused(many, NOW + TYPED_CARD_LIMITS.perEvent.pauseMs)).toBe(false);
  });
});
