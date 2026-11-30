import { os } from '@orpc/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { openApiHandler } from '../src/app.ts';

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
