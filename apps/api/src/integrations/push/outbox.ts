import { z } from 'zod';

import { MemberId } from '@comandes/contract';
import { isTableId, type MemberId as MemberIdType, type TableId } from '@comandes/domain';

import type { PushConfig } from '../../env.ts';
import type { AlarmHost } from '../../room/alarms.ts';
import { flushOutbox, markDirty, outboxDoc } from '../outbox-state.ts';
import { ApnsClient } from './apns.ts';
import { roomCredentials } from './credentials.ts';
import {
  type ApnsEnvironment,
  DIRECT_CONCURRENCY,
  type DirectMessage,
  eachLimited,
  type NativeToken,
} from './direct.ts';
import { FcmClient } from './fcm.ts';
import { type MemberTarget, planPushes, type PushJob } from './planner.ts';
import { deleteNativeTokens, moveApnsEnvironment, type Recipient, recipientsFor } from './recipients.ts';
import { deleteSubscription, forgetClosedCustomer, subscriptionsOf } from './subscriptions.ts';
import { isPushServiceEndpoint, sendWebPush } from './web-push.ts';

/**
 * The push outbox, run with the webhooks by the room's alarm: it reads the log after its cursor (in the room's
 * outbox state), plans the pushes each entry makes (./planner.ts) and sends them: to members straight to Apple
 * (APNs) and Google (FCM) (ADR 0016), and Web Push to customers. Pushes are best effort and about now:
 * - an entry older than 2 minutes sends nothing (a room that wakes after a while doesn't replay old news);
 * - the cursor is saved in the same run, so a push goes out at most once;
 * - APNs and FCM answer at once, so dead tokens go in the same run.
 *
 * A member's device gets a push only at the token it registered itself (`PUT /me/push-token`), and only when its
 * provider is set up here (env.ts › PushConfig). Without APNs's or FCM's credentials, that provider's devices get
 * nothing, and the log says so once per isolate.
 */

export const STALE_MS = 2 * 60 * 1000;
const BATCH = 500;
/** Seconds Apple and Google keep trying to deliver a member push. */
export const MEMBER_PUSH_TTL_S = 600;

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

export function pushNextAt(host: AlarmHost): 'now' | undefined {
  return host.room.lastSeq > cursorOf(host).seq ? 'now' : undefined;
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

  await sendMemberPushes(host, jobs, nowMs);
  await sendCustomerPushes(host, jobs);
  for (const job of jobs) {
    if (job.kind === 'customerOrderClosed') forgetClosedCustomer(host.sql, job.customerId);
  }
}

type MemberJob = Extract<PushJob, { kind: 'member' }>;

type Provider = NativeToken['provider'];

const UNCONFIGURED: Readonly<Record<Provider, string>> = {
  apns: 'APNs isn’t set up (APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY): iPhones get no push.',
  fcm: 'FCM isn’t set up (FCM_SERVICE_ACCOUNT): Android phones get no push.',
};

/**
 * The providers already said to be missing, per push config: env.ts parses it once per isolate, so each is said once
 * per isolate.
 */
const saidMissing = new WeakMap<PushConfig, Set<Provider>>();

/** Whether this environment can push to the device's provider. Says once when it can't. */
function canSend(push: PushConfig, provider: Provider): boolean {
  if ((provider === 'apns' ? push.apns : push.fcm) !== undefined) return true;
  let said = saidMissing.get(push);
  if (said === undefined) {
    said = new Set();
    saidMissing.set(push, said);
  }
  if (!said.has(provider)) {
    said.add(provider);
    console.warn(UNCONFIGURED[provider]);
  }
  return false;
}

function directMessage(job: MemberJob): DirectMessage {
  return {
    title: job.text.title,
    body: job.text.body,
    data: job.data,
    ttlSeconds: MEMBER_PUSH_TTL_S,
    collapseId: job.collapseId,
  };
}

async function sendMemberPushes(host: AlarmHost, jobs: readonly PushJob[], nowMs: number): Promise<void> {
  const memberJobs = jobs.filter((job) => job.kind === 'member');
  if (memberJobs.length === 0) return;
  const eventId = host.room.eventId;
  const push = host.config.push;
  const recipients = new Map<string, readonly Recipient[]>();
  const sends: { readonly native: NativeToken; readonly message: DirectMessage }[] = [];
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
    const devices = new Set<string>();
    for (const recipient of found) {
      // One push per device and job.
      if (devices.has(recipient.deviceId)) continue;
      devices.add(recipient.deviceId);
      if (canSend(push, recipient.native.provider)) {
        sends.push({ native: recipient.native, message: directMessage(job) });
      }
    }
  }
  if (sends.length > 0) await sendDirect(host, push, sends, nowMs);
}

/** APNs and FCM, at most 6 requests at a time; then the dead tokens go, and moved ones are noted. */
async function sendDirect(
  host: AlarmHost,
  push: PushConfig,
  sends: readonly { readonly native: NativeToken; readonly message: DirectMessage }[],
  nowMs: number,
): Promise<void> {
  const store = roomCredentials(host.room);
  const apns = push.apns === undefined ? undefined : new ApnsClient(push.apns, store, nowMs);
  const fcm = push.fcm === undefined ? undefined : new FcmClient(push.fcm, store, nowMs);
  const gone: { readonly token: string; readonly at?: number }[] = [];
  const moved: { readonly token: string; readonly environment: ApnsEnvironment }[] = [];
  await eachLimited(sends, DIRECT_CONCURRENCY, async ({ native, message }) => {
    const client = native.provider === 'apns' ? apns : fcm;
    if (client === undefined) return;
    const outcome = await client.send(native, message);
    if (outcome.kind === 'gone') {
      gone.push(outcome.at === undefined ? { token: native.token } : { token: native.token, at: outcome.at });
    } else if (outcome.kind === 'sent' && outcome.apnsEnvironment !== undefined) {
      moved.push({ token: native.token, environment: outcome.apnsEnvironment });
    }
  });
  await deleteNativeTokens(host.env.DB, gone);
  await moveApnsEnvironment(host.env.DB, moved);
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
