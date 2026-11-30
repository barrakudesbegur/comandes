import { z } from 'zod';

import { PUSH_SUBSCRIPTION_RETENTION_AFTER_CLOSE_MS } from '@comandes/domain';

import { type AlarmHost, alarmTasks } from '../../room/alarms.ts';
import { defineCommand } from '../../room/framework.ts';
import type { RoomState } from '../../room/state.ts';

/**
 * Closing the event («Tancar l'esdeveniment», domain.md › Event lifecycle):
 * 1–2. Leftover placed and ready orders are handed over (`autoClosed`), and orders paid now still waiting expire:
 *      W2a's `closeLeftoverOrders`, in `lifecycleHooks.beforeClose`, inside the close command's transaction. So once
 *      the room says `closed`, every order is closed.
 * 3.   Managers count the cash boxes (W2a's `cash.count`, allowed while closed).
 * 4.   The final report: `reports.get` (`final` once closed and every box that held cash is counted), which W3's alarm
 *      sends to the sheet and archives with the CSV and the audit log.
 * 5–6. Shared devices expire and invitations for this event alone end: the Worker, in D1 (`events.close`).
 *
 * What's left to do later is this module's alarm task (`closeTasks`): 24 h after the close, the customers' Web Push
 * subscriptions are deleted (domain.md › Records that stay). Reopening the event needs nothing here: `final` goes back
 * to false by itself, and orders the closing handed over stay as they are (records are never edited).
 *
 * Rows written: deleting the subscriptions writes one row per subscription, once.
 */

const CountRow = z.object({ n: z.int() });

/** Whether the room still holds push subscriptions; counted once per wake, then kept in step. */
function subscriptionsLeft(room: RoomState): { left: boolean } {
  return room.memo('pushSubscriptionsLeft', () => ({
    left: (room.sql.one(CountRow, 'SELECT count(*) AS n FROM push_subscriptions')?.n ?? 0) > 0,
  }));
}

/** When the subscriptions are due to go: 24 h after the close, if the event is closed and has any. */
export function purgeDueAt(room: RoomState): number | undefined {
  if (!room.configured || room.status !== 'closed') return undefined;
  const closedAt = room.event.closedAt;
  if (closedAt === undefined) return undefined;
  if (!subscriptionsLeft(room).left) return undefined;
  return Date.parse(closedAt) + PUSH_SUBSCRIPTION_RETENTION_AFTER_CLOSE_MS;
}

/** Deletes every customer push subscription of a closed event (system only: the alarm). */
export const purgePushSubscriptions = defineCommand({
  input: z.object({}),
  access: { callers: [] },
  run(ctx) {
    const due = purgeDueAt(ctx.room);
    if (due === undefined || due > ctx.nowMs) return { deleted: 0 };
    const deleted = ctx.sql.exec('DELETE FROM push_subscriptions RETURNING id').length;
    subscriptionsLeft(ctx.room).left = false;
    return { deleted };
  },
});

alarmTasks.closeTasks = {
  name: 'closeTasks',
  nextAt: (host: AlarmHost) => purgeDueAt(host.room),
  run: (host: AlarmHost) => host.system('close.purgePushSubscriptions', {}),
};

export const CLOSE_COMMANDS = { 'close.purgePushSubscriptions': purgePushSubscriptions };
