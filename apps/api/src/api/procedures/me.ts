import {
  type Action,
  ACTION_RULES,
  APPROVAL_TTL_MS,
  authorize,
  canWorkAt,
  type EventId,
  type EventStatus,
  isWeakPin,
  type MemberId,
} from '@comandes/domain';

import { hashPin, hashToken, token } from '../../auth/crypto.ts';
import { verifyPin } from '../../auth/pins.ts';
import { issueSession, sessionCookies } from '../../auth/sessions.ts';
import { audit } from '../../db/audit.ts';
import {
  type DevicePushTokenInput,
  getDevice,
  insertApproval,
  insertDevice,
  listDevices,
  revokeDevice,
  revokeSession,
  upsertDevicePushToken,
} from '../../db/devices.ts';
import { getEvent, listEvents } from '../../db/events.ts';
import { getMember, isManager, managedEventIds, memberAccess, setPinHash } from '../../db/members.ts';
import { getOrganization, putOrganization } from '../../db/organization.ts';
import { ApiProblem } from '../../http/problem.ts';
import { limit } from '../../http/rate-limit.ts';
import { sendTestPush } from '../../integrations/push/test-push.ts';
import { queryRoom } from '../../room/stub.ts';
import { type ApiContext, auditActor, authorizeMember, nowIso, once, requireMember } from '../context.ts';
import { os } from '../orpc.ts';
import { deviceView, memberProfile, organizationView, sessionDevice, sessionView } from '../views.ts';
import { announceDevices, disconnectEverywhere } from './auth.ts';
import { syncRoom } from './events.ts';

/** The signed-in member, approvals with a manager's PIN, devices, and the organization. */

const STATUS_ORDER: Readonly<Record<EventStatus, number>> = { open: 0, draft: 1, closed: 2 };

export const getMe = os.me.get.handler(async ({ context: ctx }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  const [access, events, managed] = await Promise.all([
    memberAccess(ctx.env.DB, actor.member),
    listEvents(ctx.env.DB),
    managedEventIds(ctx.env.DB, actor.member.id),
  ]);
  const workable = events
    .filter((event) => canWorkAt(access, event.id))
    .filter((event) => !actor.shared || event.id === actor.device.eventId)
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  return {
    member: memberProfile(actor.member),
    device: sessionDevice(actor.device),
    events: workable.map((event) => ({
      id: event.id,
      slug: event.slug,
      name: event.name,
      status: event.status,
      ...(event.startsAt === undefined ? {} : { startsAt: event.startsAt }),
      manager: access.admin || managed.has(event.id),
    })),
  };
});

export const setPin = os.me.setPin.handler(async ({ context: ctx, input }) => {
  const actor = await requireMember(ctx);
  if (actor.shared) throw new ApiProblem('forbidden', {}, 'Set your PIN from your own phone.');
  const { pin } = input.body;
  if (isWeakPin(pin)) throw new ApiProblem('validation', { issues: [{ path: ['pin'], message: 'Too easy to guess' }] });
  await setPinHash(ctx.env.DB, actor.member.id, await hashPin(ctx.config.pinPepper, actor.member.id, pin), nowIso(ctx));
  await audit(
    ctx.env.DB,
    {
      action: 'pin.set',
      actor: { kind: 'member', memberId: actor.member.id, identification: 'session' },
      deviceId: actor.device.id,
      requestId: ctx.requestId,
    },
    nowIso(ctx),
  );
});

/** An APNs device token: hex (expo-notifications sends it lowercase). */
const APNS_TOKEN = /^[0-9a-f]{64,200}$/u;

/**
 * Stores this device's own APNs or FCM token (ADR 0016). The member is the signed-in one on a personal device, and
 * nobody on a shared one: a shared device's pushes are its station's.
 */
export const setPushToken = os.me.setPushToken.handler(async ({ context: ctx, input }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  const { device } = input.body;
  const token = device.provider === 'apns' ? device.token.toLowerCase() : device.token;
  // It goes into APNs's URL path, so only hex gets that far.
  if (device.provider === 'apns' && !APNS_TOKEN.test(token)) {
    throw new ApiProblem('validation', { issues: [{ path: ['device', 'token'], message: 'Not an APNs token' }] });
  }
  const native: DevicePushTokenInput = {
    deviceId: actor.device.id,
    ...(actor.shared ? {} : { memberId: actor.member.id }),
    provider: device.provider,
    token,
    appId: device.appId,
    ...(device.provider === 'apns' && device.apnsEnvironment !== undefined
      ? { apnsEnvironment: device.apnsEnvironment }
      : {}),
  };
  await upsertDevicePushToken(ctx.env.DB, native, nowIso(ctx));
});

/**
 * A test push to this device only (its own token, ADR 0016), so a member can check from their profile that pushes
 * reach their phone. Once per Idempotency-Key, so a retried tap never sends twice; the rate limit (one push every 10 s
 * per device) counts only a push that goes out, and a replay doesn't count again.
 */
export const sendTestPushProcedure = os.me.sendTestPush.handler(async ({ context: ctx }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  return once(
    ctx,
    'sendTestPush',
    {},
    () =>
      sendTestPush(ctx.env.DB, ctx.config.push, actor.device.id, ctx.now.getTime(), () =>
        limit(ctx.env, 'RL_PUSH_TEST', `push-test:${actor.device.id}`),
      ),
    { required: true },
  );
});

export const listActivity = os.me.listActivity.handler(async ({ context: ctx, input }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  // «Fet al teu nom» on a shared device with nobody picked is nobody's: never the enrolling account's.
  if (!actor.named) return { items: [] };
  const eventIds =
    input.query.eventId === undefined
      ? (await listEvents(ctx.env.DB)).filter((event) => event.status !== 'closed').map((event) => event.id)
      : [input.query.eventId];
  const pages = await Promise.all(
    eventIds.map((eventId) =>
      queryRoom(
        ctx.env,
        eventId,
        'log.activity',
        {
          memberId: actor.member.id,
          limit: input.query.limit,
          ...(input.query.cursor === undefined ? {} : { cursor: input.query.cursor }),
        },
        { kind: 'system' },
      ).catch(() => ({ items: [] })),
    ),
  );
  const items = pages
    .flatMap((page) => page.items)
    .sort((a, b) => (a.id < b.id ? 1 : -1))
    .slice(0, input.query.limit);
  const last = items.at(-1);
  return items.length === input.query.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
});

// Approvals ---------------------------------------------------------------------------------------------------------

export const createApproval = os.approvals.create.handler(async ({ context: ctx, input }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  await limit(ctx.env, 'RL_AUTH', `approval:${actor.device.id}`);
  const { memberId, pin, action, eventId, targetId } = input.body;
  // Per approver too: a new device per Access sign-in would get round a per-device limit.
  await limit(ctx.env, 'RL_AUTH', `pin:${memberId}`);
  return once(
    ctx,
    'createApproval',
    { memberId, pinHash: await hashToken(ctx.config.sessionPepper, pin), action, eventId, targetId },
    async () => {
      const approver = await getMember(ctx.env.DB, memberId);
      if (approver?.status !== 'active') throw new ApiProblem('forbidden', {}, 'That member can’t approve.');
      await verifyPin(ctx.env.DB, ctx.config.pinPepper, approver, pin, {
        now: ctx.now,
        requestId: ctx.requestId,
        deviceId: actor.device.id,
      });
      await requireApproverMay(ctx, approver.id, action, eventId);
      const approval = token('approval');
      const expiresAt = new Date(ctx.now.getTime() + APPROVAL_TTL_MS).toISOString();
      await insertApproval(
        ctx.env.DB,
        {
          hash: await hashToken(ctx.config.sessionPepper, approval),
          approverId: approver.id,
          action,
          ...(eventId === undefined ? {} : { eventId }),
          ...(targetId === undefined ? {} : { targetId }),
          deviceId: actor.device.id,
          expiresAt,
        },
        nowIso(ctx),
      );
      await audit(
        ctx.env.DB,
        {
          action: 'approval.granted',
          actor: { kind: 'member', memberId: approver.id, identification: 'pin' },
          approverId: approver.id,
          deviceId: actor.device.id,
          requestId: ctx.requestId,
          reason: action,
          ...(eventId === undefined ? {} : { eventId }),
          ...(targetId === undefined ? {} : { target: { kind: 'target', id: targetId } }),
        },
        nowIso(ctx),
      );
      return { approval, approverId: approver.id, action, expiresAt };
    },
    { required: true },
  );
});

/** The approver must hold the action's level themselves (as if on their own phone): a manager of the event, or an admin. */
async function requireApproverMay(
  ctx: ApiContext,
  approverId: MemberId,
  action: Action,
  eventId: EventId | undefined,
): Promise<void> {
  const approver = await getMember(ctx.env.DB, approverId);
  if (approver === undefined) throw new ApiProblem('forbidden');
  const event = eventId === undefined ? undefined : await getEvent(ctx.env.DB, eventId);
  if (eventId !== undefined && event === undefined) throw new ApiProblem('notFound');
  const rule = ACTION_RULES[action];
  const result = authorize({
    action,
    member: await memberAccess(ctx.env.DB, approver),
    device: { kind: 'personal' },
    ...(event === undefined ? {} : { event: { id: event.id, status: event.status } }),
    isManager: event === undefined ? false : await isManager(ctx.env.DB, event.id, approver.id),
  });
  if (!result.ok && result.error.code !== 'eventNotOpen') {
    throw new ApiProblem(
      'forbidden',
      { action },
      rule.level === 'admin' ? 'Only an admin can approve that.' : 'Only a manager of this event can approve that.',
    );
  }
}

// Devices -----------------------------------------------------------------------------------------------------------

export const enrollShared = os.devices.enrollShared.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const who = await authorizeMember(ctx, 'device.enrollShared', { eventId });
  const { credential } = ctx.caller;
  if (credential.kind !== 'session') throw new ApiProblem('unauthorized');
  // Any member may enrol their own device; one that's a station's already isn't theirs to move.
  if (credential.device.kind === 'shared') {
    throw new ApiProblem('forbidden', { action: 'device.enrollShared' }, 'This device is a shared device already.');
  }
  const station = await queryRoom(
    ctx.env,
    eventId,
    'platform.station',
    { stationId: input.body.stationId },
    { kind: 'system' },
  );
  if (station === undefined) throw new ApiProblem('notFound', {}, 'No such station at this event.');
  const now = nowIso(ctx);
  const device = await insertDevice(
    ctx.env.DB,
    {
      kind: 'shared',
      platform: credential.device.platform,
      name: input.body.name,
      eventId,
      stationId: input.body.stationId,
      enrolledBy: who.actor.account.id,
      ...(credential.device.appVersion === undefined ? {} : { appVersion: credential.device.appVersion }),
    },
    now,
  );
  // The device now acts as a shared device: the member's own session on it ends.
  await revokeSession(ctx.env.DB, credential.session.id, 'enrolledAsShared', now);
  const tokens = await issueSession(
    ctx.env.DB,
    ctx.config.sessionPepper,
    { device, transport: credential.transport },
    ctx.now,
  );
  if (credential.transport === 'cookie') {
    for (const cookie of sessionCookies(tokens)) ctx.resHeaders.append('set-cookie', cookie);
  }
  await audit(
    ctx.env.DB,
    {
      action: 'device.enrollShared',
      actor: auditActor(who),
      eventId,
      deviceId: device.id,
      requestId: ctx.requestId,
      target: { kind: 'device', id: device.id },
    },
    now,
  );
  ctx.waitUntil(announceDevices(ctx.env, eventId, 'device.enrolled'));
  return { device: deviceView(device), session: sessionView(tokens, who.actor.account, device, credential.transport) };
});

export const list = os.devices.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.query;
  if (eventId === undefined) await authorizeMember(ctx, 'member.manage');
  else await authorizeMember(ctx, 'device.revoke', { eventId });
  const devices = await listDevices(ctx.env.DB, eventId === undefined ? {} : { eventId });
  const start =
    input.query.cursor === undefined
      ? 0
      : Math.max(0, devices.findIndex((device) => device.id === input.query.cursor) + 1);
  const page = devices.slice(start, start + input.query.limit);
  const last = page.at(-1);
  const items = page.map(deviceView);
  return start + input.query.limit < devices.length && last !== undefined ? { items, nextCursor: last.id } : { items };
});

export const revoke = os.devices.revoke.handler(async ({ context: ctx, input }) => {
  const device = await getDevice(ctx.env.DB, input.params.deviceId);
  if (device === undefined) throw new ApiProblem('notFound');
  const actor = await requireMember(ctx, { requireActing: false });
  const own = device.kind === 'personal' && device.memberId === actor.member.id && !actor.shared;
  const who = own
    ? undefined
    : await authorizeMember(
        ctx,
        device.eventId === undefined ? 'member.manage' : 'device.revoke',
        device.eventId === undefined ? {} : { eventId: device.eventId, targetId: device.id },
      );
  const now = nowIso(ctx);
  await revokeDevice(ctx.env.DB, device.id, actor.member.id, now);
  ctx.waitUntil(disconnectEverywhere(ctx.env, { deviceId: device.id }));
  if (device.eventId !== undefined) ctx.waitUntil(announceDevices(ctx.env, device.eventId, 'device.revoked'));
  await audit(
    ctx.env.DB,
    {
      action: 'device.revoke',
      actor:
        who === undefined ? { kind: 'member', memberId: actor.member.id, identification: 'session' } : auditActor(who),
      deviceId: device.id,
      requestId: ctx.requestId,
      target: { kind: 'device', id: device.id },
      ...(device.eventId === undefined ? {} : { eventId: device.eventId }),
    },
    now,
  );
});

// Organization ----------------------------------------------------------------------------------------------------

export const getOrganizationProcedure = os.organization.get.handler(async ({ context: ctx }) => {
  const organization = await getOrganization(ctx.env.DB);
  if (organization === undefined) throw new ApiProblem('notFound', {}, 'The organization isn’t filled in yet.');
  return organizationView(organization);
});

export const updateOrganization = os.organization.update.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'member.manage');
  return once(ctx, 'updateOrganization', input.body, async () => {
    const before = await getOrganization(ctx.env.DB);
    await putOrganization(ctx.env.DB, input.body, who.authorized.memberId, nowIso(ctx));
    const after = await getOrganization(ctx.env.DB);
    if (after === undefined) throw new ApiProblem('internal');
    // Every event that isn't closed shows the new seller at once.
    const events = (await listEvents(ctx.env.DB)).filter((event) => event.status !== 'closed');
    await Promise.all(events.map((event) => syncRoom(ctx, event)));
    await audit(
      ctx.env.DB,
      { action: 'organization.update', actor: auditActor(who), requestId: ctx.requestId, before, after },
      nowIso(ctx),
    );
    return organizationView(after);
  });
});

export const PROCEDURES = {
  approvals: { create: createApproval },
  devices: { list, revoke, enrollShared },
  organization: { get: getOrganizationProcedure, update: updateOrganization },
  me: { get: getMe, setPin, setPushToken, sendTestPush: sendTestPushProcedure, listActivity },
};
