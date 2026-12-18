import { cents, formatEur, PAY_FIRST_MODES, type Cents, type PayFirstMode } from '@comandes/domain';

import type { Event } from '@/api';

import { m } from '../strings.ts';

/**
 * «Eines de responsable» › «Cobrar abans de preparar» (ADR 0018): which unpaid orders from customers wait for their
 * money before the bar makes them. It counts for the orders placed from then on; members can hold or let through any
 * order whatever it says. Free of React Native, so it's unit tested (test/manage-pay-first.test.ts).
 */
export type PayFirst = Event['payFirst'];

export const PAY_FIRST_ORDER: readonly PayFirstMode[] = PAY_FIRST_MODES;

/** The least and the most the amount may be: 1 € to 999,99 €. */
export const MIN_ABOVE_CENTS = cents(100);
export const MAX_ABOVE_CENTS = cents(99_999);

/** «50 €», «12,50 €». */
export function aboveText(aboveCents: Cents): string {
  return formatEur(aboveCents, { decimals: 'whenNeeded' });
}

/** A mode's chip: «Mai», «A partir de 50 €», «Sempre». */
export function modeLabel(mode: PayFirstMode, aboveCents: Cents): string {
  return mode === 'above' ? m.payFirst.above(aboveText(aboveCents)) : m.payFirst[mode];
}

/** What the setting does now, in one line. */
export function modeDetail(policy: PayFirst): string {
  return policy.mode === 'above'
    ? m.payFirst.detail.above(aboveText(policy.aboveCents))
    : m.payFirst.detail[policy.mode];
}

/** Whether two settings do the same. The amount counts even with another mode on: it's kept for the switch back. */
export function samePolicy(a: PayFirst, b: PayFirst): boolean {
  return a.mode === b.mode && a.aboveCents === b.aboveCents;
}

/** Whether the typed amount can be used. */
export function validAbove(aboveCents: Cents): boolean {
  return aboveCents >= MIN_ABOVE_CENTS && aboveCents <= MAX_ABOVE_CENTS;
}

/** The event with the setting: the optimistic change, until the API's answer replaces it. */
export function withPayFirst<E extends { readonly payFirst: PayFirst }>(event: E, payFirst: PayFirst): E {
  return { ...event, payFirst };
}
