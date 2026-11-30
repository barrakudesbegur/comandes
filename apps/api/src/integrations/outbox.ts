import type { AlarmHost, AlarmTask } from '../room/alarms.ts';
import type { RoomState } from '../room/state.ts';
import { flushOutbox } from './outbox-state.ts';
import { pushNextAt, runPush } from './push/outbox.ts';
import { runWebhooks, webhooksNextAt } from './webhooks/outbox.ts';

/**
 * The room's outbox: webhooks and pushes, both fed from the event log, in W3's alarm slot `webhooks`. A change
 * waits half a second, so a burst of commands goes out in one run, which then writes the outbox state once.
 */

const COALESCE_MS = 500;

interface RunState {
  running: boolean;
  pendingSince?: number;
}

const states = new WeakMap<RoomState, RunState>();

function stateOf(room: RoomState): RunState {
  let state = states.get(room);
  if (state === undefined) {
    state = { running: false };
    states.set(room, state);
  }
  return state;
}

function combine(a: number | 'now' | undefined, b: number | 'now' | undefined): number | 'now' | undefined {
  if (a === 'now' || b === 'now') return 'now';
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

export const outboxTask: AlarmTask = {
  name: 'webhooks',
  nextAt(host: AlarmHost, nowMs: number) {
    if (!host.room.configured) return undefined;
    const state = stateOf(host.room);
    // A run in progress schedules what's left when it ends (the room reschedules after every alarm).
    if (state.running) return undefined;
    const next = combine(webhooksNextAt(host, nowMs), pushNextAt(host, nowMs));
    if (next !== 'now') return next;
    state.pendingSince ??= nowMs;
    return state.pendingSince + COALESCE_MS;
  },
  async run(host: AlarmHost, nowMs: number) {
    if (!host.room.configured) return;
    const state = stateOf(host.room);
    if (state.running) return;
    state.running = true;
    delete state.pendingSince;
    try {
      const results = await Promise.allSettled([runWebhooks(host, nowMs), runPush(host, nowMs)]);
      for (const result of results) {
        if (result.status === 'rejected') console.error('An outbox run failed', result.reason);
      }
    } finally {
      flushOutbox(host.room);
      state.running = false;
    }
  },
};
