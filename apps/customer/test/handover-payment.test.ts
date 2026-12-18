import { describe, expect, it } from 'vitest';

import { cents } from '@comandes/domain';

import { saidMethod } from '../src/lib/handover-payment.ts';

/** «Com pagues?» on the order's page: what they said picks its card. */

describe('what they said they’ll pay with', () => {
  it('picks Efectiu for cash, with or without the notes, and the Datàfon for a card', () => {
    expect(saidMethod({ method: 'cash' })).toBe('cash');
    expect(saidMethod({ method: 'cash', cashCents: cents(2000) })).toBe('cash');
    expect(saidMethod({ method: 'card' })).toBe('terminal');
  });

  it('picks nothing when they never said', () => {
    expect(saidMethod(undefined)).toBeUndefined();
  });
});
