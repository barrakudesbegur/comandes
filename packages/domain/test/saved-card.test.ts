import { describe, expect, it } from 'vitest';

import {
  cardBrand,
  cardExpired,
  cardExpiry,
  cardLast4,
  cents,
  LOW_VALUE_MAX_CENTS,
  lowValueExemption,
} from '../src/index.ts';

describe('a kept card’s brand', () => {
  it('reads Redsys’s codes, padded or not', () => {
    expect(cardBrand('1')).toBe('visa');
    expect(cardBrand('01')).toBe('visa');
    expect(cardBrand('2')).toBe('mastercard');
    expect(cardBrand('8')).toBe('amex');
    expect(cardBrand('9')).toBe('jcb');
    expect(cardBrand('6')).toBe('diners');
    expect(cardBrand(' 22 ')).toBe('unionpay');
  });

  it('has none for a code it doesn’t know, or none at all', () => {
    expect(cardBrand('7')).toBeUndefined();
    expect(cardBrand('')).toBeUndefined();
    expect(cardBrand('visa')).toBeUndefined();
    expect(cardBrand(undefined)).toBeUndefined();
  });
});

describe('a kept card’s expiry', () => {
  it('reads YYMM as YYYY-MM', () => {
    expect(cardExpiry('4912')).toBe('2049-12');
    expect(cardExpiry('2701')).toBe('2027-01');
  });

  it('refuses what isn’t a month', () => {
    expect(cardExpiry('2713')).toBeUndefined();
    expect(cardExpiry('2700')).toBeUndefined();
    expect(cardExpiry('271')).toBeUndefined();
    expect(cardExpiry(undefined)).toBeUndefined();
  });

  it('works until its month ends', () => {
    expect(cardExpired('2026-12', Date.parse('2026-12-27T21:00:00Z'))).toBe(false);
    expect(cardExpired('2026-12', Date.parse('2026-12-31T23:59:59Z'))).toBe(false);
    expect(cardExpired('2026-12', Date.parse('2027-01-01T00:00:00Z'))).toBe(true);
    expect(cardExpired('2026-11', Date.parse('2026-12-27T21:00:00Z'))).toBe(true);
  });

  it('counts a broken expiry as past', () => {
    expect(cardExpired('soon', 0)).toBe(true);
  });
});

describe('a kept card’s last four digits', () => {
  it('prefers Redsys’s own field, for a card paid through a wallet', () => {
    expect(cardLast4('454881******0003', '9123')).toBe('9123');
  });

  it('else takes the end of the masked number', () => {
    expect(cardLast4('454881******0003', undefined)).toBe('0003');
    expect(cardLast4('454881******0003', 'xx')).toBe('0003');
  });

  it('has none when the bank sends neither', () => {
    expect(cardLast4(undefined, undefined)).toBeUndefined();
    expect(cardLast4('************', undefined)).toBeUndefined();
  });
});

describe('the low-value exemption', () => {
  it('is asked for up to 30 € when the terminal allows it', () => {
    expect(lowValueExemption('LWV;TRA[30.0];COR;MIT;ATD', cents(150))).toBe(true);
    expect(lowValueExemption('LWV', cents(LOW_VALUE_MAX_CENTS))).toBe(true);
  });

  it('isn’t above 30 €', () => {
    expect(lowValueExemption('LWV', cents(LOW_VALUE_MAX_CENTS + 1))).toBe(false);
  });

  it('isn’t when the terminal doesn’t list it', () => {
    expect(lowValueExemption('TRA[30.0];COR', cents(150))).toBe(false);
    expect(lowValueExemption('', cents(150))).toBe(false);
    expect(lowValueExemption(undefined, cents(150))).toBe(false);
  });
});
