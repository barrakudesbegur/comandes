import { idempotencyKeyValue } from '@comandes/contract';
import {
  type Action,
  type ApiClientId,
  approvalCovers,
  type Authorized,
  authorize,
  type CustomerId,
  type EventId,
  isAction,
  isId,
  isToken,
  type MemberAccess,
  parseId,
  type RequestId,
  UNNAMED_MEMBER_ID,
} from '@comandes/domain';

import type { Caller } from '../auth/caller.ts';
import { hashToken } from '../auth/crypto.ts';
import { proofFor } from '../auth/customer-proofs.ts';
import { CUSTOMER_WEB_CLIENT_ID } from '../db/api-clients.ts';
import { audit } from '../db/audit.ts';
import { type DeviceRecord, getApproval, releaseApproval, type SessionRecord, useApproval } from '../db/devices.ts';
import { type EventRecord, getEvent } from '../db/events.ts';
import { idempotent } from '../db/idempotency.ts';
import { getMember, isManager, type MemberRecord, memberAccess } from '../db/members.ts';
import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import type { CommandName } from '../room/handlers/index.ts';
import { callRoom, type CommandInput, type CommandOutput, type RoomResult } from '../room/stub.ts';
import type { ApprovalGrant, RoomCaller } from '../room/types.ts';

/** What every oRPC procedure gets. */
export interface ApiContext {
  readonly env: Env;
  readonly config: Config;
  readonly request: Request;
  readonly requestId: RequestId;
  readonly caller: Caller;
  readonly now: Date;
  /** Headers to add to the response (cookies, Location). */
  readonly resHeaders: Headers;
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

export function nowIso(ctx: ApiContext): string {
  return ctx.now.toISOString();
}

// Members ------------------------------------------------------------------------------------------------------------

export interface MemberActor {
  readonly session: SessionRecord;
  readonly device: DeviceRecord;
  /** Who acts: the session's member, or on a shared device the acting member it names. */
  readonly member: MemberRecord;
  /** The session's account: the member, or the manager who enrolled the shared device. */
  readonly account: MemberRecord;
  readonly shared: boolean;
  /**
   * Whether `member` is someone acting: always on a personal device; on a shared one, only when it named its acting
   * member. Unnamed, `member` is the device's account, which must never lend it its own views (`NOBODY`).
   */
  readonly named: boolean;
}

const ACTING_MEMBER_HEADER = 'comandes-acting-member';
const APPROVAL_HEADER = 'comandes-approval';

/**
 * The member behind a request. On a shared device that's the acting member (`Comandes-Acting-Member`), who must be
 * able to work at the device's event; without one, `requireActing: false` falls back to the device's account.
 */
export async function requireMember(
  ctx: ApiContext,
  options: { readonly requireActing?: boolean; readonly station?: boolean } = {},
): Promise<MemberActor> {
  const { credential } = ctx.caller;
  if (credential.kind !== 'session') throw new ApiProblem('unauthorized', {}, 'A member session is needed.');
  const shared = credential.device.kind === 'shared';
  if (!shared) {
    return {
      session: credential.session,
      device: credential.device,
      member: credential.account,
      account: credential.account,
      shared,
      named: true,
    };
  }
  const acting = ctx.request.headers.get(ACTING_MEMBER_HEADER);
  const station = options.station === true && credential.device.stationId !== undefined && acting === UNNAMED_MEMBER_ID;
  if (acting === null || station) {
    if (options.requireActing === false || station) {
      return {
        session: credential.session,
        device: credential.device,
        member: credential.account,
        account: credential.account,
        shared,
        named: false,
      };
    }
    throw new ApiProblem('forbidden', {}, 'A shared device must name the acting member (`Comandes-Acting-Member`).');
  }
  if (!isId('member', acting)) {
    throw new ApiProblem('validation', { issues: [{ path: ['comandes-acting-member'], message: 'Not a member id' }] });
  }
  const member = await getMember(ctx.env.DB, acting);
  const eventId = credential.device.eventId;
  if (member?.status !== 'active' || eventId === undefined) {
    throw new ApiProblem('forbidden', {}, 'That member can’t act here.');
  }
  const access = await memberAccess(ctx.env.DB, member);
  if (!(
    access.admin ||
    access.kind === 'barrakudes' ||
    access.invitedTo === 'permanent' ||
    (access.invitedTo?.includes(eventId) ?? false)
  )) {
    throw new ApiProblem('forbidden', {}, 'That member can’t work at this event.');
  }
  return {
    session: credential.session,
    device: credential.device,
    member,
    account: credential.account,
    shared,
    named: true,
  };
}

/**
 * Who reads for a shared device with nobody picked: nobody in particular. Not an admin, not a manager, a barrakudes
 * member (so it reads the event as any member does), with an id no member has (a ULID at time zero, which is never
 * generated): it sees no member's own box and no «mine». The enrolling account (an admin, often) lends it nothing.
 */
export const NOBODY: MemberAccess = { id: UNNAMED_MEMBER_ID, kind: 'barrakudes', status: 'active', admin: false };

/** The approval a request carries, checked against D1 (not yet used, not expired, made on this device). */
async function approvalFromHeader(
  ctx: ApiContext,
  actor: MemberActor,
  target: {
    readonly action: Action;
    readonly eventId?: EventId;
    readonly targetId?: string;
    readonly anyTarget?: boolean;
  },
): Promise<ApprovalGrant | undefined> {
  const header = ctx.request.headers.get(APPROVAL_HEADER);
  if (header === null) return undefined;
  if (!isToken('approval', header)) {
    throw new ApiProblem('validation', { issues: [{ path: ['comandes-approval'], message: 'Not an approval token' }] });
  }
  const hash = await hashToken(ctx.config.sessionPepper, header);
  const approval = await getApproval(ctx.env.DB, hash);
  if (approval === undefined || approval.usedAt !== undefined || approval.deviceId !== actor.device.id) {
    return undefined;
  }
  if (!isAction(approval.action)) return undefined;
  const covers = approvalCovers(
    {
      approverId: approval.approverId,
      action: approval.action,
      ...(approval.eventId === undefined ? {} : { eventId: approval.eventId }),
      ...(approval.targetId === undefined ? {} : { targetId: approval.targetId }),
      expiresAt: approval.expiresAt,
    },
    {
      action: target.action,
      now: nowIso(ctx),
      ...(target.eventId === undefined ? {} : { eventId: target.eventId }),
      // In a room, the room compares the approval's target with the command's (`access.target`).
      ...(target.anyTarget === true
        ? approval.targetId === undefined
          ? {}
          : { targetId: approval.targetId }
        : target.targetId === undefined
          ? {}
          : { targetId: target.targetId }),
    },
  );
  if (!covers) return undefined;
  const approver = await getMember(ctx.env.DB, approval.approverId);
  if (approver?.status !== 'active') return undefined;
  const approverIsManager =
    target.eventId === undefined ? false : await isManager(ctx.env.DB, target.eventId, approver.id);
  return {
    approverId: approver.id,
    approverIsManager,
    approverIsAdmin: approver.admin,
    action: approval.action,
    ...(approval.targetId === undefined ? {} : { targetId: approval.targetId }),
    hash,
  };
}

export interface AuthorizedMember {
  readonly actor: MemberActor;
  readonly access: MemberAccess;
  readonly authorized: Authorized;
  readonly event?: EventRecord;
}

/**
 * Authorizes a member action that the Worker carries out itself (D1: members, the catalog, events, API clients),
 * with the domain's `authorize()`. Event-scoped work in a room is authorized by the room instead (`roomCaller`).
 * Denials are audited; an approval that was needed is used up. `requireActing: false` lets a shared device act as
 * its own account when it names no member (only for what a tablet needs before anyone has picked a name).
 */
export async function authorizeMember(
  ctx: ApiContext,
  action: Action,
  options: { readonly eventId?: EventId; readonly targetId?: string } = {},
  actorOptions: { readonly requireActing?: boolean } = {},
): Promise<AuthorizedMember> {
  const actor = await requireMember(ctx, actorOptions);
  const access = await memberAccess(ctx.env.DB, actor.member);
  let event: EventRecord | undefined;
  if (options.eventId !== undefined) {
    event = await getEvent(ctx.env.DB, options.eventId);
    if (event === undefined) throw new ApiProblem('notFound');
  }
  const manager = event === undefined ? false : await isManager(ctx.env.DB, event.id, actor.member.id);
  const approval = await approvalFromHeader(ctx, actor, { action, ...options });
  const result = authorize({
    action,
    member: access,
    device: { kind: actor.device.kind },
    ...(event === undefined ? {} : { event: { id: event.id, status: event.status } }),
    isManager: manager,
    ...(approval === undefined ? {} : { approval }),
  });
  if (!result.ok) {
    ctx.waitUntil(
      audit(
        ctx.env.DB,
        {
          action: 'request.denied',
          outcome: 'denied',
          actor: { kind: 'member', memberId: actor.member.id, identification: actor.shared ? 'selected' : 'session' },
          requestId: ctx.requestId,
          deviceId: actor.device.id,
          ...(event === undefined ? {} : { eventId: event.id }),
          reason: action,
        },
        nowIso(ctx),
      ),
    );
    const { code, ...data } = result.error;
    throw new ApiProblem(code, data);
  }
  if (result.value.approverId !== undefined && approval !== undefined) {
    if (!(await useApproval(ctx.env.DB, approval.hash, nowIso(ctx)))) {
      throw new ApiProblem('approvalRequired', { action });
    }
  }
  return { actor, access, authorized: result.value, ...(event === undefined ? {} : { event }) };
}

/** The audit actor of an authorized member action. */
export function auditActor(authorized: AuthorizedMember) {
  return {
    kind: 'member' as const,
    memberId: authorized.authorized.memberId,
    identification: authorized.authorized.identification,
  };
}

// Rooms --------------------------------------------------------------------------------------------------------------

/**
 * The caller as an event's room sees it. For a member: what the domain's permission check needs (their access,
 * whether they manage this event, an approval the request carries). The room decides with its own status.
 *
 * Reading isn't acting: a shared device reads its own event (`GET`) without naming anyone, so its bar view works
 * while nobody has picked their name. It then reads as `NOBODY`: what any member at the event sees, and nothing that's
 * the enrolling account's (an admin's every box, their own box, their «mine»). Routine bar work can also use this
 * identity. The session, device, event scope and the room's permissions are still checked.
 */
const BAR_COMMANDS = new Set<CommandName>([
  'orders.markTicketReady',
  'orders.undoTicketReady',
  'orders.dispatch',
  'orders.handOver',
  'orders.hold',
  'orders.release',
  'orders.create',
  'payments.create',
  'payments.createPayLink',
]);

export async function roomCaller(
  ctx: ApiContext,
  eventId: EventId,
  approvalAction?: Action,
  options: { readonly command?: CommandName } = {},
): Promise<RoomCaller> {
  const { caller } = ctx;
  const { credential } = caller;
  switch (credential.kind) {
    case 'session': {
      const reading = options.command === undefined && ctx.request.method === 'GET';
      const actor = await requireMember(ctx, {
        requireActing: !reading,
        station: options.command !== undefined && BAR_COMMANDS.has(options.command),
      });
      if (actor.shared && actor.device.eventId !== eventId) {
        throw new ApiProblem('forbidden', {}, 'This shared device belongs to another event.');
      }
      const [access, manager] = actor.named
        ? await Promise.all([memberAccess(ctx.env.DB, actor.member), isManager(ctx.env.DB, eventId, actor.member.id)])
        : [NOBODY, false];
      const approval =
        approvalAction === undefined
          ? undefined
          : await approvalFromHeader(ctx, actor, { action: approvalAction, eventId, anyTarget: true });
      return {
        kind: 'member',
        member: access,
        isManager: manager,
        device: {
          id: actor.device.id,
          kind: actor.device.kind,
          ...(actor.device.stationId === undefined ? {} : { stationId: actor.device.stationId }),
        },
        sessionId: actor.session.id,
        ...(approval === undefined ? {} : { approval }),
      };
    }
    case 'secret':
      return { kind: 'secret', apiClientId: credential.client.id, scopes: credential.client.scopes };
    case 'customer':
      return {
        kind: 'customer',
        tokenHash: credential.tokenHash,
        ip: caller.ip,
        ...(caller.client === undefined ? {} : { apiClientId: caller.client.id }),
      };
    case 'pay':
      return {
        kind: 'pay',
        tokenHash: credential.tokenHash,
        ...(caller.client === undefined ? {} : { apiClientId: caller.client.id }),
      };
    case 'none':
      if (caller.client === undefined) throw new ApiProblem('unauthorized', {}, 'Send `Comandes-Client` or sign in.');
      return { kind: 'client', apiClientId: caller.client.id, ip: caller.ip };
  }
}

/** The request's `Idempotency-Key`, unquoted, if it has one. */
export function idempotencyKeyOf(ctx: ApiContext): string | undefined {
  const header = ctx.request.headers.get('idempotency-key');
  return header === null ? undefined : idempotencyKeyValue(header);
}

/**
 * Runs a room command for this request: builds the room caller, passes the Idempotency-Key, and handles the approval
 * a shared device sent. The approval is claimed in D1 before the room runs (one atomic update), so two requests sent
 * at once can't both use it: the one that didn't get it goes to the room without it. It's given back if the room
 * didn't need it, replayed an earlier answer, or failed. This is what W2's procedures call.
 */
export async function runInRoom<N extends CommandName>(
  ctx: ApiContext,
  eventId: EventId,
  command: N,
  input: CommandInput<N>,
  options: { readonly approvalAction?: Action } = {},
): Promise<RoomResult<CommandOutput<N>>> {
  let caller = await roomCaller(ctx, eventId, options.approvalAction, { command });
  let claimed: { readonly hash: string; readonly at: string } | undefined;
  if (caller.kind === 'member' && caller.approval !== undefined) {
    const at = nowIso(ctx);
    if (await useApproval(ctx.env.DB, caller.approval.hash, at)) {
      claimed = { hash: caller.approval.hash, at };
    } else {
      const { approval: _usedElsewhere, ...withoutApproval } = caller;
      caller = withoutApproval;
    }
  }
  const key = idempotencyKeyOf(ctx);
  let result: RoomResult<CommandOutput<N>>;
  try {
    result = await callRoom(ctx.env, eventId, command, input, {
      caller,
      requestId: ctx.requestId,
      ...(key === undefined ? {} : { idempotencyKey: key }),
    });
  } catch (error) {
    if (claimed !== undefined) await releaseApproval(ctx.env.DB, claimed.hash, claimed.at);
    throw error;
  }
  if (claimed !== undefined && (!result.approvalUsed || result.replayed)) {
    await releaseApproval(ctx.env.DB, claimed.hash, claimed.at);
  }
  return result;
}

/**
 * Honours `Idempotency-Key` for work the Worker does itself (D1): the first request runs, a retry gets its output.
 * `required` for creates, as the contract says (`idempotencyKeyMissing`).
 */
export async function once<T>(
  ctx: ApiContext,
  operation: string,
  input: unknown,
  work: () => Promise<T>,
  options: { readonly required?: boolean } = {},
): Promise<T> {
  const header = ctx.request.headers.get('idempotency-key');
  if (header === null) {
    if (options.required === true) throw new ApiProblem('idempotencyKeyMissing');
    return work();
  }
  return idempotent(
    ctx.env.DB,
    {
      scope: `${idempotencyScopeOf(ctx)}:${operation}`,
      header,
      fingerprint: { operation, input },
      pepper: ctx.config.sessionPepper,
    },
    work,
  );
}

function idempotencyScopeOf(ctx: ApiContext): string {
  const { credential, client } = ctx.caller;
  switch (credential.kind) {
    case 'session':
      return `dev:${credential.device.id}`;
    case 'secret':
      return `sec:${credential.client.id}`;
    case 'customer':
      return `cus:${credential.tokenHash}`;
    case 'pay':
      return `pay:${credential.tokenHash}`;
    case 'none':
      // Anonymous callers of one app are many people: keep their keys apart by IP too (as the room does).
      return client === undefined ? `ip:${ctx.caller.ip}` : `cli:${client.id}:${ctx.caller.ip}`;
  }
}

/**
 * The `customerProof` for a customer, signed by the calling app (its `Comandes-Client` key, or `customer-web` for our
 * own app), or else by the app that issued the customer (src/auth/customer-proofs.ts).
 */
export async function proofForCaller(
  ctx: ApiContext,
  eventId: EventId,
  customerId: CustomerId,
  issuedBy?: ApiClientId,
): Promise<string> {
  const signer = ctx.caller.client?.id ?? issuedBy ?? parseId('apiClient', CUSTOMER_WEB_CLIENT_ID);
  if (signer === undefined) throw new Error('CUSTOMER_WEB_CLIENT_ID is not an api client id');
  return proofFor(ctx.env.DB, ctx.config.sessionPepper, signer, eventId, customerId);
}
