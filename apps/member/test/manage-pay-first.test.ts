import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';
import { cents, DEFAULT_PAY_FIRST, PAY_FIRST_MODES } from '@comandes/domain';

import {
  aboveText,
  modeDetail,
  modeLabel,
  PAY_FIRST_ORDER,
  samePolicy,
  validAbove,
  withPayFirst,
  type PayFirst,
} from '../src/features/manage/pay-first/model.ts';
import { m } from '../src/features/manage/strings.ts';

const above = (amount: number): PayFirst => ({ mode: 'above', aboveCents: cents(amount) });

describe('«Cobrar abans de preparar», the manager’s setting (ADR 0018)', () => {
  it('offers every mode the domain has, with the amount on the middle one', () => {
    expect([...PAY_FIRST_ORDER]).toEqual([...PAY_FIRST_MODES]);
    expect(PAY_FIRST_ORDER.map((mode) => modeLabel(mode, cents(3000)))).toEqual([
      'Mai',
      'A partir de 30\u00a0€',
      'Sempre',
    ]);
    expect(aboveText(cents(1250))).toBe('12,50\u00a0€');
  });

  it('says what each one does', () => {
    expect(modeDetail({ ...DEFAULT_PAY_FIRST })).toBe(
      'Quan un client deu més de 30\u00a0€, primer es cobra i després es prepara.',
    );
    expect(modeDetail({ mode: 'never', aboveCents: cents(3000) })).toBe(m.payFirst.detail.never);
    expect(modeDetail({ mode: 'always', aboveCents: cents(3000) })).toBe(m.payFirst.detail.always);
  });

  it('changes nothing when it’s the same', () => {
    expect(samePolicy(above(3000), above(3000))).toBe(true);
    expect(samePolicy(above(3000), above(2000))).toBe(false);
    expect(samePolicy(above(3000), { mode: 'always', aboveCents: cents(3000) })).toBe(false);
  });

  it('takes amounts from 1 € to 999,99 €', () => {
    expect(validAbove(cents(0))).toBe(false);
    expect(validAbove(cents(100))).toBe(true);
    expect(validAbove(cents(99_999))).toBe(true);
    expect(validAbove(cents(100_000))).toBe(false);
  });

  it('moves the event at once, and keeps the rest of it', () => {
    const event = { id: exampleId('event'), name: 'Quina Musical 2026', payFirst: above(3000) };
    const next = withPayFirst(event, { mode: 'always', aboveCents: cents(3000) });
    expect(next).toEqual({ ...event, payFirst: { mode: 'always', aboveCents: 3000 } });
    expect(event.payFirst.mode).toBe('above');
  });
});
