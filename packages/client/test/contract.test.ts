import { describe, expect, expectTypeOf, it } from 'vitest';
import type { z } from 'zod';

import * as subpath from '../src/contract.ts';
import * as main from '../src/index.ts';
import type { Order, Strict } from '../src/index.ts';
import { order } from './fixtures.ts';

describe('@comandes/client/contract', () => {
  it('has the contract’s schemas and problems, and the domain’s illustration and pricing rules, as values', () => {
    expect(subpath.Order.parse(order)).toEqual(order);
    expect(subpath.PROBLEMS.soldOut.status).toBe(409);
    expect(subpath.PROBLEM_CODES).toContain('featureDisabled');
    expect(typeof subpath.toProblemBody).toBe('function');
    expect(typeof subpath.exampleId).toBe('function');
    expect(typeof subpath.resolveIllustration).toBe('function');
    expect(typeof subpath.priceOrder).toBe('function');
    expect(typeof subpath.priceMenuEntryLine).toBe('function');
    expect(subpath.MAX_LINE_QUANTITY).toBe(99);
    expect(subpath.contract).toBe(main.contract);
  });

  it('keeps them out of the main entry', () => {
    for (const name of ['Order', 'PROBLEMS', 'toProblemBody', 'resolveIllustration', 'priceOrder']) {
      expect(name in main).toBe(false);
    }
  });

  it('narrows a lenient value to the strict one by parsing it once more', () => {
    const lenient: Order = { ...order, status: 'onHold' };
    const known = subpath.Order.safeParse(order satisfies Order);
    expect(known.success).toBe(true);
    if (known.success) expectTypeOf(known.data).toEqualTypeOf<Strict<typeof subpath.Order>>();
    expectTypeOf<Strict<typeof subpath.Order>>().toEqualTypeOf<z.output<typeof subpath.Order>>();
    // Something newer doesn't parse: the app handles it as such (say, "update the app").
    expect(subpath.Order.safeParse(lenient).success).toBe(false);
    expect(subpath.Order.safeParse({ ...order, handover: { kind: 'unknown', raw: {} } }).success).toBe(false);
  });
});
