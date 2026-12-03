import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { chargeStep } from '../src/features/selling/charge/charge-machine.ts';

const amountCents = cents(1500);
const plain = { receipt: false, tapPreparing: false };

describe('the charge sheet’s steps', () => {
  it('starts on the methods, with no back', () => {
    expect(chargeStep({ view: 'methods' }, plain)).toEqual({ key: 'methods', depth: 0 });
  });

  it('goes back to the methods from each method’s own view', () => {
    expect(chargeStep({ view: 'terminal', amountCents }, plain)).toEqual({
      key: 'terminal',
      depth: 1,
      back: 'methods',
    });
    expect(chargeStep({ view: 'cash', amountCents, entry: '', tenderedCents: cents(0) }, plain).back).toBe('methods');
    expect(chargeStep({ view: 'part', entry: '' }, plain).back).toBe('methods');
    expect(chargeStep({ view: 'qr', amountCents, startBalanceCents: amountCents, phase: 'showing' }, plain).back).toBe(
      'methods',
    );
    expect(chargeStep({ view: 'giveAway', note: '' }, plain).back).toBe('methods');
    expect(
      chargeStep({ view: 'methods', tap: { phase: 'preparing', amountCents } }, { ...plain, tapPreparing: true }),
    ).toEqual({ key: 'tapPreparing', depth: 1, back: 'methods' });
  });

  it('has no back while a read card is with the bank, and one once it failed', () => {
    expect(chargeStep({ view: 'tapToPay', amountCents, phase: 'processing' }, plain).back).toBeUndefined();
    expect(chargeStep({ view: 'tapToPay', amountCents, phase: 'failed' }, plain).back).toBe('methods');
  });

  it('has no way back on Apple’s pre-alert and How to Tap steps', () => {
    expect(chargeStep({ view: 'methods' }, { ...plain, asking: 'location' })).toEqual({ key: 'location', depth: 1 });
    expect(chargeStep({ view: 'methods' }, { ...plain, asking: 'education' }).back).toBeUndefined();
  });

  it('goes forward to «Fet!» and the receipt, and back from the receipt to how it went', () => {
    const success = { view: 'success', method: 'tapToPay', amountCents, leftCents: cents(0), queued: false } as const;
    expect(chargeStep(success, plain)).toEqual({ key: 'success', depth: 2 });
    expect(chargeStep(success, { ...plain, receipt: true })).toEqual({ key: 'receipt', depth: 3, back: 'result' });
  });
});
