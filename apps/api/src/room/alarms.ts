import type { Config } from '../env.ts';
import type { RoomIdempotency } from './idempotency.ts';
import type { EventLog } from './log.ts';
import type { RoomSql } from './sql.ts';
import type { RoomState } from './state.ts';

/**
 * One alarm per room, shared by every timed job (a Durable Object has a single alarm). Each task says when it next
 * needs to run, from the room's state; the room sets its alarm to the earliest, and when it fires runs every task
 * that is due. No task keeps a row per pending job: due times are computed from what's already stored (an order's
 * `expiresAt`, an endpoint's cursor), so scheduling costs no writes.
 *
 * The tasks:
 * - `idempotency`: clears expired Idempotency-Key records, at most hourly (here);
 * - `orderExpiry`: expires orders paid now that weren't paid within 15 min (W2 sets `nextAt`/`run`);
 * - `holdReminders`: tells the floor again about an order on hold nobody went to collect (ADR 0018);
 * - `payments`: W2's Stripe outbox (refunds and PaymentIntent cancels carried out after their command commits);
 * - `cardIntents`: Tap to Pay intents prepared ahead: expiring them, and their cancels and metadata at Stripe;
 * - `paycometPolls`: asks PAYCOMET about attempts it hasn't notified, at about 30 s, 2, 5, 15 and 30 min (ADR 0015);
 * - `redsysPolls`: the same for Redsys's tries, through its query service (ADR 0017);
 * - `cardChecks`: ends the banks' checks of typed cards that nobody finished in time (ADR 0021);
 * - `bizumRequests`: forgets the Bizum requests the limits no longer read, a day on (docs/plan-bizum-rtp.md);
 * - `webhooks`: delivers the log to webhook endpoints, and retries with backoff (W3);
 * - `sheetRefresh`: rewrites the Google Sheet every 5 min while the event is open (W3);
 * - `closeTasks`: what closing the event leaves to do in the background (W2).
 */

export interface AlarmHost {
  readonly room: RoomState;
  readonly sql: RoomSql;
  readonly log: EventLog;
  readonly idempotency: RoomIdempotency;
  readonly config: Config;
  readonly env: Env;
  /** Runs a command as the system (e.g. expiring an order), with the same log and fan-out as any other. */
  system: (command: string, input: unknown) => Promise<void>;
}

export interface AlarmTask {
  readonly name: string;
  /** When it next needs to run (ms since epoch), or `undefined` if it has nothing to do. */
  nextAt: (host: AlarmHost, nowMs: number) => number | undefined;
  run: (host: AlarmHost, nowMs: number) => Promise<void>;
}

const HOUR = 60 * 60 * 1000;
/** When each room last swept its idempotency records (in memory: a missed sweep only delays the next one). */
const lastSweep = new WeakMap<RoomState, number>();

const idempotencyTask: AlarmTask = {
  name: 'idempotency',
  nextAt(host) {
    const next = host.idempotency.nextExpiry();
    return next === undefined ? undefined : Math.max(next, (lastSweep.get(host.room) ?? 0) + HOUR);
  },
  run(host, nowMs) {
    lastSweep.set(host.room, nowMs);
    host.idempotency.clearExpired(nowMs);
    return Promise.resolve();
  },
};

const idle = (name: string): AlarmTask => ({ name, nextAt: () => undefined, run: () => Promise.resolve() });

/**
 * The registry. W2 and W3 replace their slot's functions (`alarmTasks.orderExpiry = {...}`) from their own modules;
 * the order here is the order tasks run in when several are due.
 */
export const alarmTasks: Record<
  | 'idempotency'
  | 'orderExpiry'
  | 'dispatches'
  | 'holdReminders'
  | 'payments'
  | 'cardIntents'
  | 'paycometPolls'
  | 'redsysPolls'
  | 'cardChecks'
  | 'bizumRequests'
  | 'webhooks'
  | 'sheetRefresh'
  | 'closeTasks',
  AlarmTask
> = {
  idempotency: idempotencyTask,
  orderExpiry: idle('orderExpiry'),
  dispatches: idle('dispatches'),
  holdReminders: idle('holdReminders'),
  payments: idle('payments'),
  cardIntents: idle('cardIntents'),
  paycometPolls: idle('paycometPolls'),
  redsysPolls: idle('redsysPolls'),
  cardChecks: idle('cardChecks'),
  bizumRequests: idle('bizumRequests'),
  webhooks: idle('webhooks'),
  sheetRefresh: idle('sheetRefresh'),
  closeTasks: idle('closeTasks'),
};

export function nextAlarmAt(host: AlarmHost, nowMs: number): number | undefined {
  let next: number | undefined;
  for (const task of Object.values(alarmTasks)) {
    const at = task.nextAt(host, nowMs);
    if (at !== undefined && (next === undefined || at < next)) next = at;
  }
  return next;
}

export async function runDueTasks(host: AlarmHost, nowMs: number): Promise<void> {
  for (const task of Object.values(alarmTasks)) {
    const at = task.nextAt(host, nowMs);
    if (at === undefined || at > nowMs) continue;
    try {
      await task.run(host, nowMs);
    } catch (error) {
      console.error(`Alarm task ${task.name} failed`, error);
    }
  }
}
