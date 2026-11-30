import { z } from 'zod';

import { MemberId } from '@comandes/contract';
import { isTableId, type MemberId as MemberIdType, type TableId } from '@comandes/domain';

import type { AlarmHost } from '../../room/alarms.ts';
import type { RoomState } from '../../room/state.ts';
import { flushOutbox, markDirty, outboxDoc } from '../outbox-state.ts';
import { checkReceipts, type ExpoMessage, RECEIPT_DELAY_MS, sendExpo } from './expo.ts';
import { type MemberTarget, planPushes, type PushJob } from './planner.ts';
import { deleteTokens, recipientsFor } from './recipients.ts';
import { deleteSubscription, forgetClosedCustomer, subscriptionsOf } from './subscriptions.ts';
import { isPushServiceEndpoint, sendWebPush } from './web-push.ts';

/**
 * The push outbox, run with the webhooks by the room's alarm: it reads the log after its cursor (in the room's
 * outbox state), plans the pushes each entry makes (./planner.ts) and sends them: Expo Push to members, Web Push to
 * customers. Pushes are best effort and about now:
 * - an entry older than 2 minutes sends nothing (a room that wakes after a while doesn't replay old news);
 * - the cursor is saved in the same run, so a push goes out at most once;
 * - Expo's receipts are checked 15 minutes later, from memory (lost if the room is evicted: only the clean-up of
 *   dead tokens waits for the next push to them).
 */

export const STALE_MS = 2 * 60 * 1000;
const BATCH = 500;

interface PushMemory {
  receipts: { readonly id: string; readonly token: string; readonly checkAt: number }[];
}

const memories = new WeakMap<RoomState, PushMemory>();

function memoryOf(room: RoomState): PushMemory {
  let memory = memories.get(room);
  if (memory === undefined) {
    memory = { receipts: [] };
    memories.set(room, memory);
  }
  return memory;
}

/**
 * The push cursor. A room that never pushed starts at its current end, so history is never pushed; that start is
 * written at once (one row in the room's life), or an eviction before the first push would move it past entries.
 */
function cursorOf(host: AlarmHost): { seq: number } {
  const doc = outboxDoc(host.room);
  if (doc.push === undefined) {
    doc.push = { seq: host.room.lastSeq };
    markDirty(host.room);
    flushOutbox(host.room);
  }
  return doc.push;
}

export function pushNextAt(host: AlarmHost, _nowMs: number): number | 'now' | undefined {
  const memory = memoryOf(host.room);
  if (host.room.lastSeq > cursorOf(host).seq) return 'now';
  let next: number | undefined;
  for (const receipt of memory.receipts) next = next === undefined ? receipt.checkAt : Math.min(next, receipt.checkAt);
  return next;
}

const AssignmentRow = z.object({ member_id: MemberId, table_ids: z.string() });

function assignmentsOf(host: AlarmHost): (tableId: TableId) => readonly MemberIdType[] {
  const byTable = new Map<TableId, MemberIdType[]>();
  for (const row of host.sql.all(AssignmentRow, 'SELECT member_id, table_ids FROM assignments')) {
    const parsed = z.array(z.string()).safeParse(JSON.parse(row.table_ids));
    if (!parsed.success) continue;
    for (const tableId of parsed.data) {
      if (!isTableId(tableId)) continue;
      const members = byTable.get(tableId) ?? [];
      members.push(row.member_id);
      byTable.set(tableId, members);
    }
  }
  return (tableId) => byTable.get(tableId) ?? [];
}

function targetKey(target: MemberTarget): string {
  return JSON.stringify(target);
}

export async function runPush(host: AlarmHost, nowMs: number): Promise<void> {
  const memory = memoryOf(host.room);
  const cursor = cursorOf(host);
  const { entries } = host.log.since(cursor.seq, BATCH);
  const last = entries.at(-1);
  const jobs: PushJob[] = [];
  if (last !== undefined) {
    const context = {
      eventId: host.room.eventId,
      slug: host.room.event.slug,
      assignedTo: assignmentsOf(host),
    };
    for (const entry of entries) {
      const fresh = nowMs - Date.parse(entry.at) <= STALE_MS;
      for (const job of planPushes(entry, context)) {
        if (fresh || job.kind === 'customerOrderClosed') jobs.push(job);
      }
    }
    // Saved with this run's state, before anything goes out: a push is sent at most once.
    cursor.seq = last.seq;
    if (jobs.length > 0) markDirty(host.room);
  }

  await sendMemberPushes(host, memory, jobs, nowMs);
  await sendCustomerPushes(host, jobs);
  for (const job of jobs) {
    if (job.kind === 'customerOrderClosed') forgetClosedCustomer(host.sql, job.customerId);
  }
  await checkDueReceipts(host, memory, nowMs);
}

async function sendMemberPushes(
  host: AlarmHost,
  memory: PushMemory,
  jobs: readonly PushJob[],
  nowMs: number,
): Promise<void> {
  const memberJobs = jobs.filter((job) => job.kind === 'member');
  if (memberJobs.length === 0) return;
  const eventId = host.room.eventId;
  const recipients = new Map<string, Awaited<ReturnType<typeof recipientsFor>>>();
  const messages: ExpoMessage[] = [];
  for (const job of memberJobs) {
    const key = targetKey(job.target);
    let found = recipients.get(key);
    if (found === undefined) {
      try {
        found = await recipientsFor(host.env.DB, eventId, job.target, nowMs);
      } catch (error) {
        console.error('Could not read who gets a push', error);
        found = [];
      }
      recipients.set(key, found);
    }
    for (const token of new Set(found.map((recipient) => recipient.token))) {
      messages.push(
        job.text === undefined
          ? { to: token, data: { ...job.data }, _contentAvailable: true, priority: 'normal', ttl: 600 }
          : {
              to: token,
              title: job.text.title,
              body: job.text.body,
              data: { ...job.data },
              sound: 'default',
              priority: 'high',
              ttl: 600,
            },
      );
    }
  }
  if (messages.length === 0) return;
  const outcome = await sendExpo(messages, host.config.expoAccessToken);
  memory.receipts.push(...outcome.tickets.map((ticket) => ({ ...ticket, checkAt: nowMs + RECEIPT_DELAY_MS })));
  await deleteTokens(host.env.DB, outcome.invalidTokens);
}

async function sendCustomerPushes(host: AlarmHost, jobs: readonly PushJob[]): Promise<void> {
  const webPush = host.config.webPush;
  if (webPush === undefined) return;
  for (const job of jobs) {
    if (job.kind !== 'customer') continue;
    for (const subscription of subscriptionsOf(host.sql, job.customerId)) {
      // One saved before the push services were checked, pointing anywhere else, is dropped unsent.
      const result = isPushServiceEndpoint(subscription.endpoint, host.config.environment)
        ? await sendWebPush(webPush, subscription, job.payload)
        : 'gone';
      if (result === 'gone') deleteSubscription(host.sql, subscription.id);
    }
  }
}

async function checkDueReceipts(host: AlarmHost, memory: PushMemory, nowMs: number): Promise<void> {
  const due = memory.receipts.filter((receipt) => receipt.checkAt <= nowMs);
  if (due.length === 0) return;
  memory.receipts = memory.receipts.filter((receipt) => receipt.checkAt > nowMs);
  const gone = await checkReceipts(due, host.config.expoAccessToken);
  await deleteTokens(host.env.DB, gone);
}

/** Forgets the room's in-memory push state (tests). */
export function forgetPush(room: RoomState): void {
  memories.delete(room);
}
