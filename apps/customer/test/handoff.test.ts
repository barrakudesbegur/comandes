import { describe, expect, it } from 'vitest';

import { type CustomerToken, isToken } from '@comandes/domain';

import { handoffDecision, handoffHash } from '../src/lib/handoff.ts';

const TOKEN = 'ct_0123456789abcdefghjkmnpqrstvwxyz';

function token(value: string): CustomerToken {
  if (!isToken('customer', value)) throw new Error(`Not a customer token: ${value}`);
  return value;
}

describe('the customer token handoff (security review C1)', () => {
  it('leaves an address without a handoff alone', () => {
    expect(handoffDecision('', { standalone: true, hasToken: false })).toStrictEqual({ clear: false });
    expect(handoffDecision('#menu', { standalone: true, hasToken: false })).toStrictEqual({ clear: false });
  });

  it('adopts the token on the Home Screen app’s first open', () => {
    expect(handoffDecision(handoffHash(token(TOKEN)), { standalone: true, hasToken: false })).toStrictEqual({
      clear: true,
      adopt: TOKEN,
    });
    expect(handoffDecision(`#x=1&ct=${TOKEN}`, { standalone: true, hasToken: false }).adopt).toBe(TOKEN);
  });

  it('never adopts in a browser tab: a shared link can’t plant someone’s token', () => {
    expect(handoffDecision(`#ct=${TOKEN}`, { standalone: false, hasToken: false })).toStrictEqual({ clear: true });
  });

  it('never overwrites the token the app already has', () => {
    expect(handoffDecision(`#ct=${TOKEN}`, { standalone: true, hasToken: true })).toStrictEqual({ clear: true });
  });

  it('clears a malformed handoff without adopting it', () => {
    expect(handoffDecision('#ct=nope', { standalone: true, hasToken: false })).toStrictEqual({ clear: true });
    expect(handoffDecision('#ct=', { standalone: true, hasToken: false })).toStrictEqual({ clear: true });
  });
});
