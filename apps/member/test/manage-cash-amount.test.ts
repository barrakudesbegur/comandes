import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';
import { ASK_CASH_AMOUNT_MODES, DEFAULT_ASK_CASH_AMOUNT } from '@comandes/domain';

import { ASK_CASH_AMOUNT_ORDER, withAskCashAmount } from '../src/features/manage/cash-amount/model.ts';
import { m } from '../src/features/manage/strings.ts';

describe('«Amb què pagaran en efectiu?», the manager’s setting', () => {
  it('offers every place the domain has, in the cart and on the order’s page first', () => {
    expect([...ASK_CASH_AMOUNT_ORDER]).toEqual([...ASK_CASH_AMOUNT_MODES]);
    expect(DEFAULT_ASK_CASH_AMOUNT).toBe('always');
    expect(ASK_CASH_AMOUNT_ORDER.map((mode) => m.askCash[mode])).toEqual([
      'A la cistella i a la comanda',
      'Només a la comanda',
      'Mai',
    ]);
  });

  it('says what each one does, and what changed', () => {
    for (const mode of ASK_CASH_AMOUNT_ORDER) {
      expect(m.askCash.detail[mode]).not.toBe('');
      expect(m.askCash.done[mode]).not.toBe('');
    }
  });

  it('moves the event at once, and keeps the rest of it', () => {
    const event = { id: exampleId('event'), name: 'Quina Musical 2026', askCashAmount: 'always' } as const;
    const next = withAskCashAmount(event, 'afterOrdering');
    expect(next).toEqual({ ...event, askCashAmount: 'afterOrdering' });
    expect(event.askCashAmount).toBe('always');
  });
});
