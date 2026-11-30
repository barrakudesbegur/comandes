import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  createIdFactory,
  encodeBase32,
  encodeUlid,
  ID_KINDS,
  ID_PREFIXES,
  idKindOf,
  idTime,
  isId,
  isTableId,
  isToken,
  isWebhookSecret,
  newTableId,
  newToken,
  normalizeTableId,
  parseId,
  TOKEN_PREFIXES,
} from '../src/index.ts';

const zeros = (length: number): Uint8Array => new Uint8Array(length);

describe('prefixed ULIDs', () => {
  it('encodes the time in the first 10 characters and the randomness in the last 16, lowercase', () => {
    expect(encodeUlid(0, zeros(10))).toBe('00000000000000000000000000');
    expect(encodeUlid(2 ** 48 - 1, new Uint8Array(10).fill(255))).toBe('7zzzzzzzzzzzzzzzzzzzzzzzzz');
    expect(encodeUlid(1_469_918_176_385, zeros(10)).slice(0, 10)).toBe('01aryz6s41');
  });

  it('refuses times outside 48 bits and randomness of the wrong length', () => {
    expect(() => encodeUlid(-1, zeros(10))).toThrow(RangeError);
    expect(() => encodeUlid(2 ** 48, zeros(10))).toThrow(RangeError);
    expect(() => encodeUlid(0, zeros(9))).toThrow(RangeError);
  });

  it('reads back the time an id was made at', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 2 ** 48 - 1 }),
        fc.uint8Array({ minLength: 10, maxLength: 10 }),
        (time, random) => {
          const made = createIdFactory({ now: () => time, randomBytes: () => random })('order');
          expect(idTime(made)).toBe(time);
          expect(isId('order', made)).toBe(true);
        },
      ),
    );
  });

  it('gives every kind its prefix, and recognises the kind', () => {
    const make = createIdFactory({ now: () => 1_700_000_000_000, randomBytes: zeros });
    for (const kind of ID_KINDS) {
      const value = make(kind);
      expect(value.startsWith(`${ID_PREFIXES[kind]}_`)).toBe(true);
      expect(idKindOf(value)).toBe(kind);
    }
  });

  it('checks the prefix, length, alphabet and case', () => {
    const good = `ord_${encodeUlid(1_700_000_000_000, zeros(10))}`;
    expect(parseId('order', good)).toBe(good);
    expect(parseId('payment', good)).toBeUndefined();
    expect(isId('order', good.toUpperCase())).toBe(false);
    expect(isId('order', `${good}0`)).toBe(false);
    expect(isId('order', good.replace(/.$/u, 'u'))).toBe(false);
    expect(isId('order', `ord_8${good.slice(5)}`)).toBe(false);
    expect(isId('order', 42)).toBe(false);
  });

  it('stays in order within one millisecond, and when the clock goes back', () => {
    let time = 1_700_000_000_000;
    const make = createIdFactory({ now: () => time, randomBytes: () => new Uint8Array(10).fill(7) });
    const first = make('order');
    const second = make('order');
    time -= 5;
    const third = make('order');
    expect(first < second).toBe(true);
    expect(second < third).toBe(true);
    expect(idTime(third)).toBe(1_700_000_000_000);
  });

  it('carries the increment across bytes, and fails when the random part overflows', () => {
    const make = createIdFactory({ now: () => 0, randomBytes: () => new Uint8Array(10).fill(255) });
    make('order');
    expect(() => make('order')).toThrow(RangeError);
    const carry = createIdFactory({
      now: () => 0,
      randomBytes: () => Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 255]),
    });
    const before = carry('order');
    const after = carry('order');
    expect(after > before).toBe(true);
  });
});

describe('base32', () => {
  it('uses Crockford’s alphabet, five bits per character', () => {
    expect(encodeBase32(Uint8Array.from([0xff]))).toBe('zw');
    expect(encodeBase32(Uint8Array.from([0, 0, 0, 0, 0]))).toBe('00000000');
    expect(encodeBase32(new Uint8Array(20)).length).toBe(32);
  });
});

describe('table ids', () => {
  it('are 5 lowercase Crockford characters', () => {
    expect(isTableId('k7m2q')).toBe(true);
    expect(isTableId('K7M2Q')).toBe(false);
    expect(isTableId('k7m2')).toBe(false);
    expect(isTableId('k7m2qq')).toBe(false);
    expect(isTableId('k7m2u')).toBe(false);
    expect(isTableId('kilo1')).toBe(false);
  });

  it('read typed input the Crockford way', () => {
    expect(normalizeTableId(' K7M-2Q ')).toBe('k7m2q');
    expect(normalizeTableId('lo0i1')).toBe('10011');
    expect(normalizeTableId('k7m2u')).toBeUndefined();
    expect(normalizeTableId('')).toBeUndefined();
  });

  it('never reuse a taken id', () => {
    let calls = 0;
    const randomBytes = (length: number): Uint8Array => {
      calls += 1;
      return new Uint8Array(length).fill(calls <= 2 ? 0 : 1);
    };
    const taken = new Set(['00000']);
    const fresh = newTableId(randomBytes, taken);
    expect(fresh).not.toBe('00000');
    expect(isTableId(fresh)).toBe(true);
    expect(calls).toBe(3);
  });

  it('give up instead of looping forever when every draw is taken', () => {
    expect(() => newTableId(zeros, new Set(['00000']))).toThrow('Could not find a free table id');
  });
});

describe('tokens', () => {
  it('have their prefix and 160 random bits', () => {
    for (const kind of Object.keys(TOKEN_PREFIXES) as (keyof typeof TOKEN_PREFIXES)[]) {
      const token = newToken(kind, (length) => new Uint8Array(length).fill(9));
      expect(token.startsWith(`${TOKEN_PREFIXES[kind]}_`)).toBe(true);
      expect(token.length).toBe(TOKEN_PREFIXES[kind].length + 1 + 32);
      expect(isToken(kind, token)).toBe(true);
    }
    expect(isToken('customer', `csk_${'a'.repeat(32)}`)).toBe(false);
    expect(isToken('customer', 'ct_short')).toBe(false);
  });

  it('recognise Standard Webhooks secrets', () => {
    expect(isWebhookSecret('whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw')).toBe(true);
    expect(isWebhookSecret('whsec_short')).toBe(false);
    expect(isWebhookSecret('sk_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw')).toBe(false);
  });
});
