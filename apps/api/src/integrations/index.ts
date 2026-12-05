import { alarmTasks } from '../room/alarms.ts';
import type { AnyCommand, AnyQuery } from '../room/framework.ts';
import { outboxTask } from './outbox.ts';
import * as push from './push/subscriptions.ts';
import { syncSheet } from './sheets/command.ts';
import { sheetRefreshTask } from './sheets/task.ts';

/**
 * W3's integrations (Stripe, the webhook outbox, member push, Web Push, Google Sheets, the Zero Trust list): their
 * room commands, registered by name like W2's (src/features/index.ts), and their alarm tasks in W3's two slots:
 * `webhooks` (the outbox: webhooks and pushes) and `sheetRefresh` (the sheet, and the final report at close).
 */
export const INTEGRATION_COMMANDS = {
  'push.subscribe': push.subscribe,
  'push.unsubscribe': push.unsubscribe,
  'sheets.sync': syncSheet,
} satisfies Record<string, AnyCommand>;

export const INTEGRATION_QUERIES = {} satisfies Record<string, AnyQuery>;

alarmTasks.webhooks = outboxTask;
alarmTasks.sheetRefresh = sheetRefreshTask;
