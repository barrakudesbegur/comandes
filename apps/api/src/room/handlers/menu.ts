import { z } from 'zod';

import { canWorkAt } from '@comandes/domain';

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
    // Members see every entry only at an event they can work at; anyone else sees what customers see.
    const { caller } = ctx;
    const member = caller.kind === 'member' && canWorkAt(caller.member, ctx.room.eventId);
    return menuView(ctx.room, member || caller.kind === 'system' ? 'member' : 'customer');
  },
});
