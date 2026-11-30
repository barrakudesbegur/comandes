import type { AnyCommand, AnyQuery } from '../room/framework.ts';

/**
 * W3's integrations (Stripe, the webhook outbox, Expo Push, Web Push, Google Sheets, the Zero Trust list): their
 * room commands and queries, registered by name like W2's (src/features/index.ts). Alarm work goes in
 * `alarmTasks` (src/room/alarms.ts): `webhooks` and `sheetRefresh` are W3's slots.
 */
export const INTEGRATION_COMMANDS = {} satisfies Record<string, AnyCommand>;

export const INTEGRATION_QUERIES = {} satisfies Record<string, AnyQuery>;
