import { z } from 'zod';

import { MAX_STOCK_COUNT, MAX_STOCK_ITEM_NAME_LENGTH, MAX_STOCK_LINK_QUANTITY } from '@comandes/domain';

import { exampleId, StockItemId, text, Timestamp } from '../primitives.ts';
import { component } from '../registry.ts';

/**
 * Stock items (domain.md › Stock items): one physical thing counted for the event, such as the Nestea cans, shared by
 * every variant and option linked to it. Members manage them; customers and apps only see their effect on the menu
 * (`soldOut` and `remaining` on variants and options).
 */

const count = z.int().min(0).max(MAX_STOCK_COUNT);

export const StockLink = component(
  'StockLink',
  z.object({
    stockItemId: StockItemId,
    quantity: z
      .int()
      .min(1)
      .max(MAX_STOCK_LINK_QUANTITY)
      .meta({ description: 'Units of the stock item each one ordered takes. Usually 1.' }),
  }),
  {
    description:
      'A variant’s or an option’s stock item: ordering one takes `quantity` units from it, whichever entry it’s sold ' +
      'through. Members set it; customers and apps can ignore it and read `soldOut` and `remaining` instead.',
    examples: [{ stockItemId: exampleId('stockItem'), quantity: 1 }],
  },
);

export const StockItem = component(
  'StockItem',
  z.object({
    id: StockItemId,
    name: z.string(),
    remaining: count.exactOptional().meta({ description: 'Units left. Absent: not counted, so it limits nothing.' }),
    initial: count.exactOptional().meta({ description: 'The first count it was given, for «18 de 25».' }),
    version: z.int().min(1).meta({ description: 'Goes up with every change, sales included. Send it as `If-Match`.' }),
    updatedAt: Timestamp,
  }),
  {
    description:
      'One physical thing counted for the event, such as the Nestea cans. Every variant and option linked to it ' +
      '(Refresc · Nestea, and the Nestea in a Combinat) takes from this one count when an order is placed, and gets it ' +
      'back when the order is cancelled or expires, or the line is removed. At 0 they’re all sold out.',
    examples: [
      {
        id: exampleId('stockItem'),
        name: 'Nestea',
        remaining: 18,
        initial: 25,
        version: 8,
        updatedAt: '2026-12-27T21:30:00.000Z',
      },
    ],
  },
);

export const StockItemInput = component(
  'StockItemInput',
  z.object({
    name: text(MAX_STOCK_ITEM_NAME_LENGTH),
    remaining: count.exactOptional().meta({ description: 'The count. Leave it out to count later.' }),
  }),
  { strategy: 'input', description: 'A new stock item.', examples: [{ name: 'Nestea', remaining: 25 }] },
);

export const StockItemPatch = component(
  'StockItemPatch',
  z.object({
    name: text(MAX_STOCK_ITEM_NAME_LENGTH).exactOptional(),
    remaining: count.nullable().exactOptional().meta({
      description: 'The count now (absolute), e.g. after counting the cans. `null` stops counting it.',
    }),
  }),
  {
    strategy: 'input',
    description: 'Absolute values: sending the same again changes nothing.',
    examples: [{ remaining: 24 }],
  },
);

export const StockAdjustInput = component(
  'StockAdjustInput',
  z.object({
    delta: z
      .int()
      .min(-MAX_STOCK_COUNT)
      .max(MAX_STOCK_COUNT)
      .refine((value) => value !== 0, 'Not 0')
      .meta({ description: 'Units to add (a box arrived) or take (a broken can). The count never goes below 0.' }),
  }),
  {
    strategy: 'input',
    description: 'Adds to or takes from a counted item. Each Idempotency-Key applies once.',
    examples: [{ delta: 24 }, { delta: -1 }],
  },
);
