import { os } from '@orpc/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { openApiHandler } from '../src/app.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import { line, memberOrder, openNight, orderAction, PICKUP } from './order-fixtures.ts';

/**
 * Query strings, as the Worker's OpenAPI handler reads them: openapi.json documents arrays as repeated keys
 * (`status=a&status=b`, form/explode), and oRPC's own client sends bracket notation (`status[0]=a`). Both work.
 */
const router = {
  probe: os
    .route({ method: 'GET', path: '/probe', inputStructure: 'detailed' })
    .input(
      z.object({
        query: z.object({
          status: z.union([z.enum(['placed', 'ready']), z.array(z.enum(['placed', 'ready']))]).optional(),
          limit: z.int().min(1).default(50),
          mine: z.boolean().optional(),
        }),
      }),
    )
    .handler(({ input }) => input.query),
};

const handler = openApiHandler(router);

async function probe(query: string): Promise<unknown> {
  const { matched, response } = await handler.handle(new Request(`https://comandes.test/v1/probe?${query}`), {
    prefix: '/v1',
    context: {},
  });
  expect(matched).toBe(true);
  return response?.json();
}

describe('query strings', () => {
  it('read repeated keys and bracket notation as arrays, and coerce numbers and booleans', async () => {
    expect(await probe('status=placed&status=ready&limit=20&mine=true')).toEqual({
      status: ['placed', 'ready'],
      limit: 20,
      mine: true,
    });
    expect(await probe('status[0]=placed&status[1]=ready')).toEqual({ status: ['placed', 'ready'], limit: 50 });
    expect(await probe('status=ready')).toEqual({ status: 'ready', limit: 50 });
  });
});

describe('query arrays on a real route', () => {
  it('filter orders by several statuses, as repeated keys and in bracket notation', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const ready = await memberOrder(owner, eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    const cancelled = await memberOrder(owner, eventId, { lines: [line(night.aigua)], handover: PICKUP });
    const placedId = text(placed.body, 'order', 'id');
    const readyId = text(ready.body, 'order', 'id');
    const cancelledId = text(cancelled.body, 'order', 'id');
    expectStatus(await orderAction(owner, eventId, readyId, `tickets/${night.stationId}/ready`), 200);
    expectStatus(await orderAction(owner, eventId, cancelledId, 'cancel', { version: 1 }), 200);

    const byId = (a: string, b: string) => a.localeCompare(b);
    const ids = async (query: string): Promise<string[]> => {
      const result = await call(`/events/${eventId}/orders?${query}`, { headers: owner.auth });
      expectStatus(result, 200);
      const items = field(result.body, 'items');
      return Array.isArray(items) ? items.map((_: unknown, index) => text(items, index, 'id')).sort(byId) : [];
    };
    const both = [placedId, readyId].sort(byId);
    expect(await ids('status=placed&status=ready')).toEqual(both);
    expect(await ids('status[0]=placed&status[1]=ready')).toEqual(both);
    expect(await ids('status[0]=ready')).toEqual([readyId]);
    expect(await ids('status=cancelled')).toEqual([cancelledId]);
  });
});
