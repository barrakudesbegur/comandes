/* eslint-disable vitest/expect-expect -- every test here asserts types with expectTypeOf, which tsc checks */
import { describe, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import type * as domain from '@comandes/domain';

import type * as contract from '../src/index.ts';

/**
 * The contract's schemas produce the domain's types, so the Worker can pass parsed requests and stored records
 * straight to the domain's rules. These are compile-time checks: `tsc` fails if they drift apart.
 */
type Out<T extends z.ZodType> = z.output<T>;

describe('the contract’s types are the domain’s', () => {
  it('for primitives and ids', () => {
    expectTypeOf<Out<typeof contract.OrderId>>().toEqualTypeOf<domain.OrderId>();
    expectTypeOf<Out<typeof contract.TableId>>().toEqualTypeOf<domain.TableId>();
    expectTypeOf<Out<typeof contract.Cents>>().toEqualTypeOf<domain.Cents>();
    expectTypeOf<Out<typeof contract.VatRate>>().toEqualTypeOf<domain.VatRate>();
    expectTypeOf<Out<typeof contract.CustomerToken>>().toEqualTypeOf<domain.CustomerToken>();
    expectTypeOf<Out<typeof contract.OrderStatus>>().toEqualTypeOf<domain.OrderStatus>();
    expectTypeOf<Out<typeof contract.PaymentMethod>>().toEqualTypeOf<domain.PaymentMethod>();
  });

  it('for the legal texts', () => {
    expectTypeOf<Out<typeof contract.LegalDocument>>().toExtend<domain.LegalDocument>();
    expectTypeOf<Out<typeof contract.LegalBlock>>().toExtend<domain.LegalBlock>();
  });

  it('for the menu', () => {
    expectTypeOf<Out<typeof contract.Availability>>().toExtend<domain.Availability>();
    expectTypeOf<domain.Availability>().toExtend<Out<typeof contract.Availability>>();
    expectTypeOf<Out<typeof contract.MenuEntry>>().toExtend<domain.MenuEntry>();
    expectTypeOf<Out<typeof contract.MenuEntry>>().toExtend<domain.IllustratedEntry<domain.Illustration>>();
    expectTypeOf<Out<typeof contract.MenuEntry>>().toExtend<domain.SuggestableEntry<domain.Illustration>>();
    expectTypeOf<Out<typeof contract.MenuSuggestion>>().toExtend<domain.Suggestion<domain.Illustration>>();
  });

  it('for stock items and their links', () => {
    expectTypeOf<Out<typeof contract.StockItem>>().toExtend<domain.StockItem>();
    expectTypeOf<Out<typeof contract.StockLink>>().toExtend<domain.StockLink>();
    expectTypeOf<domain.StockLink>().toExtend<Out<typeof contract.StockLink>>();
    expectTypeOf<Out<typeof contract.StockItemId>>().toEqualTypeOf<domain.StockItemId>();
  });

  it('for collaborators and give-aways', () => {
    expectTypeOf<Out<typeof contract.Collaborator>>().toExtend<domain.Collaborator>();
    expectTypeOf<Out<typeof contract.CollaboratorId>>().toEqualTypeOf<domain.CollaboratorId>();
    expectTypeOf<Out<typeof contract.CollaboratorKind>>().toEqualTypeOf<domain.CollaboratorKind>();
    expectTypeOf<Out<typeof contract.GiveAway>>().toExtend<domain.GiveAway>();
    expectTypeOf<Out<typeof contract.GiveAwayInput>>().toExtend<domain.GiveAwayInput>();
    expectTypeOf<Out<typeof contract.GiveAwayReason>>().toEqualTypeOf<domain.GiveAwayReason>();
  });

  it('for orders, lines and handovers', () => {
    expectTypeOf<Out<typeof contract.Order>>().toExtend<domain.Order>();
    expectTypeOf<Out<typeof contract.Handover>>().toExtend<domain.Handover>();
    expectTypeOf<domain.Handover>().toExtend<Out<typeof contract.Handover>>();
    expectTypeOf<Out<typeof contract.OrderLineInput>>().toExtend<domain.LineInput>();
  });

  it('for payments and refunds', () => {
    expectTypeOf<Out<typeof contract.Payment>>().toExtend<domain.PaymentRecord>();
    expectTypeOf<Out<typeof contract.Refund>>().toExtend<domain.RefundRecord>();
  });

  it('for the venue map and scopes', () => {
    expectTypeOf<Out<typeof contract.VenueMap>>().toExtend<domain.VenueMap>();
    expectTypeOf<Out<typeof contract.ApiClientScope>>().toExtend<domain.ApiClientScope>();
  });

  it('narrows a problem by its code', () => {
    type Body = z.output<typeof contract.Problem>;
    expectTypeOf<Extract<Body, { code: 'soldOut' }>['remaining']>().toEqualTypeOf<number>();
    expectTypeOf<Extract<Body, { code: 'soldOut' }>['status']>().toEqualTypeOf<409>();
    expectTypeOf<Extract<Body, { code: 'priceChanged' }>['totalCents']>().toEqualTypeOf<domain.Cents>();
    expectTypeOf<Extract<Body, { code: 'approvalRequired' }>['action']>().toEqualTypeOf<string>();
    expectTypeOf<
      Out<(typeof contract.PROBLEM_SCHEMAS)['soldOut']>['menuEntryId']
    >().toEqualTypeOf<domain.MenuEntryId>();
    const remaining = (problem: Body): number | undefined =>
      problem.code === 'soldOut' ? problem.remaining : undefined;
    expectTypeOf(remaining).returns.toEqualTypeOf<number | undefined>();
    // A code without extension members has none.
    expectTypeOf<Extract<Body, { code: 'orderingPaused' }>>().not.toHaveProperty('remaining');
  });

  it('for the problem codes', () => {
    expectTypeOf<keyof typeof contract.PROBLEMS>().toEqualTypeOf<domain.ProblemCode>();
    expectTypeOf<domain.DomainProblemCode>().toExtend<domain.ProblemCode>();
  });
});
