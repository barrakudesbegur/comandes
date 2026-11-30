import { z } from 'zod';

import { ApiProblem } from '../../http/problem.ts';
import { defineCommand } from '../../room/framework.ts';
import { GoogleApiError } from './google.ts';
import { type SheetSyncResult, syncSheetNow } from './sync.ts';

/**
 * «Actualitza el full» (`POST /events/{id}/sheet/sync`): a manager's sync, run in the room so it shares the lock
 * with the alarm's refresh. The Google work is the command's `prepare`; `run` only answers.
 */
export const syncSheet = defineCommand({
  input: z.object({}),
  access: { callers: ['member'], action: 'sheet.sync' },
  async prepare(ctx): Promise<SheetSyncResult> {
    try {
      return await syncSheetNow({ room: ctx.room, config: ctx.config, env: ctx.env }, Date.now());
    } catch (error) {
      if (error instanceof GoogleApiError) {
        console.error('Google Sheets refused the sync', error.message);
        throw new ApiProblem('internal', {}, 'Google Sheets didn’t take the update. Try again in a minute.');
      }
      throw error;
    }
  },
  run(ctx) {
    return ctx.prepared;
  },
});
