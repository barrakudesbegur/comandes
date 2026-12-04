import { describe, expect, it } from 'vitest';

import { exampleId, PROBLEMS, Problem, toProblemBody, type ProblemData } from '@comandes/contract';
import { PAYMENT_PROVIDERS, type ProblemCode } from '@comandes/domain';

import { ApiError, errorMessage } from '../src/api/errors.ts';
import {
  activeProvider,
  canSwitchTo,
  hubHint,
  onlinePaymentsView,
  PROVIDER_ORDER,
  switchErrorMessage,
  withOnlineProvider,
  type OnlinePayments,
} from '../src/features/manage/payments/model.ts';
import { m } from '../src/features/manage/strings.ts';

const both = (provider: OnlinePayments['provider']): OnlinePayments => ({
  provider,
  available: ['stripe', 'paycomet'],
});

function refusal<C extends ProblemCode>(code: C, data: ProblemData<C>): ApiError {
  const { status } = PROBLEMS[code];
  const body = Problem.parse(toProblemBody({ code, status, message: 'English for the logs', data }));
  return new ApiError('problem', `${code} ${String(status)}`, { status, problem: body });
}

describe('«Pagaments en línia»: what it shows', () => {
  it('lists the bank first, and every provider the domain has', () => {
    expect(PROVIDER_ORDER).toStrictEqual(['paycomet', 'stripe']);
    expect([...PROVIDER_ORDER].sort()).toStrictEqual([...PAYMENT_PROVIDERS].sort());
  });

  it('offers the choice when both are set up, with the event’s one picked', () => {
    expect(onlinePaymentsView(both('paycomet'))).toStrictEqual({
      kind: 'choice',
      options: [
        { provider: 'paycomet', selected: true, available: true },
        { provider: 'stripe', selected: false, available: true },
      ],
    });
    expect(onlinePaymentsView(both('stripe'))).toMatchObject({
      kind: 'choice',
      options: [{ selected: false }, { selected: true }],
    });
  });

  it('shows the one that’s on, read-only, when it’s the only one set up', () => {
    expect(onlinePaymentsView({ provider: 'stripe', available: ['stripe'] })).toStrictEqual({
      kind: 'only',
      provider: 'stripe',
    });
    expect(onlinePaymentsView({ provider: 'paycomet', available: ['paycomet'] })).toStrictEqual({
      kind: 'only',
      provider: 'paycomet',
    });
  });

  it('says none is set up when there’s none', () => {
    expect(onlinePaymentsView({ provider: 'stripe', available: [] })).toStrictEqual({ kind: 'none' });
  });

  it('still offers a switch when the event’s own provider is no longer set up', () => {
    expect(onlinePaymentsView({ provider: 'stripe', available: ['paycomet'] })).toStrictEqual({
      kind: 'choice',
      options: [
        { provider: 'paycomet', selected: false, available: true },
        { provider: 'stripe', selected: true, available: false },
      ],
    });
  });
});

describe('who customers pay with now', () => {
  it('is the event’s provider while it’s set up', () => {
    expect(activeProvider(both('paycomet'))).toBe('paycomet');
    expect(activeProvider(both('stripe'))).toBe('stripe');
  });

  it('falls back to Stripe when PAYCOMET is chosen but not set up, and to nobody without Stripe', () => {
    expect(activeProvider({ provider: 'paycomet', available: ['stripe'] })).toBe('stripe');
    expect(activeProvider({ provider: 'stripe', available: ['paycomet'] })).toBeUndefined();
    expect(activeProvider({ provider: 'paycomet', available: [] })).toBeUndefined();
  });

  it('is the hub’s line under «Pagaments en línia»', () => {
    expect(hubHint(both('paycomet'))).toBe('Banc Sabadell');
    expect(hubHint(both('stripe'))).toBe('Stripe');
    expect(hubHint({ provider: 'paycomet', available: ['stripe'] })).toBe('Stripe');
    expect(hubHint({ provider: 'stripe', available: [] })).toBe('Sense configurar');
  });
});

describe('switching', () => {
  it('happens only to another provider that’s set up', () => {
    expect(canSwitchTo(both('paycomet'), 'stripe')).toBe(true);
    expect(canSwitchTo(both('stripe'), 'paycomet')).toBe(true);
    expect(canSwitchTo(both('stripe'), 'stripe')).toBe(false);
    expect(canSwitchTo({ provider: 'stripe', available: ['stripe'] }, 'paycomet')).toBe(false);
  });

  it('moves the event at once, keeping what’s set up and the rest of it', () => {
    const event = { id: exampleId('event'), name: 'Quina Musical 2026', onlinePayments: both('stripe') };
    const next = withOnlineProvider(event, 'paycomet');
    expect(next).toStrictEqual({ ...event, onlinePayments: both('paycomet') });
    expect(event.onlinePayments.provider).toBe('stripe');
  });

  it('asks, says what it does, and says it’s done, in Catalan with the right contractions', () => {
    expect(m.online.switchAsk('paycomet')).toBe('Passar al Banc Sabadell?');
    expect(m.online.switchAsk('stripe')).toBe('Passar a Stripe?');
    expect(m.online.switchDetail('paycomet')).toBe(
      'El proper «Pagar ara» ja anirà pel Banc Sabadell. Tap to Pay no canvia.',
    );
    expect(m.online.switchDetail('stripe')).toBe('El proper «Pagar ara» ja anirà per Stripe. Tap to Pay no canvia.');
    expect(m.online.switched('paycomet')).toBe('Ara es paga amb el Banc Sabadell');
    expect(m.online.switched('stripe')).toBe('Ara es paga amb Stripe');
    expect(m.online.scope).toBe('Només els pagaments dels clients al seu mòbil. Tap to Pay segueix amb Stripe.');
  });

  it('names the provider when the API says it isn’t set up, and leaves the rest to the usual words', () => {
    const disabled = refusal('featureDisabled', { feature: 'paycomet' });
    expect(switchErrorMessage(disabled, 'paycomet')).toBe('El Banc Sabadell no està configurat.');
    expect(switchErrorMessage(disabled, 'stripe')).toBe('Stripe no està configurat.');
    const approval = refusal('approvalRequired', { action: 'event.editSettings' });
    expect(switchErrorMessage(approval, 'stripe')).toBeUndefined();
    expect(errorMessage(disabled)).toBe('El Banc Sabadell no està configurat.');
  });
});
