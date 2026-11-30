import { z } from 'zod';

import { defineQuery } from '../framework.ts';
import { menuView } from '../views.ts';

/**
 * The menu read: the framework's worked example of a query. Members get every entry; customers, apps and servers
 * only what customers may see. Served from the room's memory, with the log's `seq` so a client can follow the
 * stream from there.
 */
export const get = defineQuery({
  input: z.object({}),
  access: { callers: ['member', 'customer', 'client', 'secret', 'pay'] },
  run(ctx) {
    return menuView(ctx.room, ctx.caller.kind === 'member' || ctx.caller.kind === 'system' ? 'member' : 'customer');
  },
});
