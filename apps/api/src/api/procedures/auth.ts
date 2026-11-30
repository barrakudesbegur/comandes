import type { z } from 'zod';

import type { DeviceInput } from '@comandes/contract';
import { type EventId, isToken, type MemberId } from '@comandes/domain';

import { exchangeAccessCode } from '../../auth/access.ts';
import { sessionByHash, sessionUsable } from '../../auth/caller.ts';
import { hashToken, token } from '../../auth/crypto.ts';
import {
  clearedCookies,
  issueSession,
  readCookie,
  REFRESH_COOKIE,
  REFRESH_REUSE_GRACE_MS,
  rerotateTokens,
  rotateTokens,
  sessionCookies,
  type Transport,
} from '../../auth/sessions.ts';
import { audit } from '../../db/audit.ts';
import {
  insertDevice,
  insertStreamTicket,
  revokeSession,
  sessionByPreviousRefreshHash,
  type StreamKind,
} from '../../db/devices.ts';
import { getEvent, listEvents } from '../../db/events.ts';
import {
  acceptInvitations,
  createMember,
  getMemberByEmail,
  invitationsForEmail,
  type MemberRecord,
  memberKindForEmail,
  normalizeEmail,
  recordSignIn,
  updateMember,
} from '../../db/members.ts';
import { ApiProblem } from '../../http/problem.ts';
import { roomFor } from '../../room/stub.ts';
import { type ApiContext, nowIso } from '../context.ts';
import { os } from '../orpc.ts';
import { sessionView } from '../views.ts';

/**
 * Sign-in (ADR 0005): Cloudflare Access at login only, then comandes' own sessions. See src/auth/sessions.ts for
 * the tokens and the two transports.
 */

export const STREAM_TICKET_TTL_MS = 60 * 1000;

function transportFor(ctx: ApiContext): Transport {
  const origin = ctx.caller.origin;
  return origin !== undefined && ctx.config.memberWebOrigins.includes(origin) ? 'cookie' : 'bearer';
}

function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? email;
  const words = local.split(/[._-]+/u).filter((word) => word !== '');
  const name = words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  return name === '' ? local : name;
}

/**
 * Who may sign in: an @barrakudesbegur.org address becomes a member at its first sign-in; any other address needs an
 * invitation that hasn't been revoked or expired (accepting it now), or to be a member already. A disabled member
 * can't. `trustAnyEmail` is the local dev login's.
 */
async function memberForSignIn(
  ctx: ApiContext,
  email: string,
  name: string | undefined,
  options: { readonly trustAnyEmail?: boolean } = {},
): Promise<MemberRecord> {
  const db = ctx.env.DB;
  const now = nowIso(ctx);
  const normalized = normalizeEmail(email);
  const kind = memberKindForEmail(normalized);
  let member = await getMemberByEmail(db, normalized);
  const invitations = kind === 'external' ? await invitationsForEmail(db, normalized) : [];
  const live = invitations.filter((invitation) => invitation.status === 'pending' || invitation.status === 'accepted');
  const refuse = async (reason: string): Promise<never> => {
    await audit(
      db,
      { action: 'session.signedIn', outcome: 'denied', actor: { kind: 'system' }, requestId: ctx.requestId, reason },
      now,
    );
    throw new ApiProblem('forbidden', {}, 'This account isn’t a member of comandes. Ask a member to invite you.');
  };
  if (member === undefined) {
    if (kind === 'external' && live.length === 0 && options.trustAnyEmail !== true) return refuse('notInvited');
    const invitedName = live.find((invitation) => invitation.name !== undefined)?.name;
    member = await createMember(
      db,
      { email: normalized, name: name ?? invitedName ?? nameFromEmail(normalized), kind },
      now,
    );
  } else if (
    member.kind === 'external' &&
    !member.admin &&
    !member.permanentAccess &&
    live.length === 0 &&
    options.trustAnyEmail !== true
  ) {
    return refuse('invitationEnded');
  }
  if (member.status !== 'active') return refuse('disabled');
  const pending = live.filter((invitation) => invitation.status === 'pending').map((invitation) => invitation.id);
  await acceptInvitations(db, pending, member.id, now);
  return member;
}

/** Creates a personal device and its session for a member who just proved who they are. */
export async function signIn(
  ctx: ApiContext,
  identity: { readonly email: string; readonly name?: string },
  deviceInput: z.output<typeof DeviceInput>,
  options: { readonly trustAnyEmail?: boolean; readonly admin?: boolean; readonly method: 'access' | 'devLogin' },
) {
  const db = ctx.env.DB;
  const now = nowIso(ctx);
  let member = await memberForSignIn(ctx, identity.email, identity.name, options);
  if (options.admin === true && !member.admin) {
    await updateMember(db, member.id, { admin: true }, now);
    member = { ...member, admin: true };
  }
  const device = await insertDevice(
    db,
    {
      kind: 'personal',
      platform: deviceInput.platform,
      ...(deviceInput.name === undefined ? {} : { name: deviceInput.name }),
      ...(deviceInput.appVersion === undefined ? {} : { appVersion: deviceInput.appVersion }),
      memberId: member.id,
    },
    now,
  );
  const transport = transportFor(ctx);
  const tokens = await issueSession(db, ctx.config.sessionPepper, { device, memberId: member.id, transport }, ctx.now);
  await recordSignIn(db, member.id, now, true);
  await audit(
    db,
    {
      action: 'session.signedIn',
      actor: { kind: 'member', memberId: member.id, identification: 'session' },
      deviceId: device.id,
      requestId: ctx.requestId,
      reason: options.method,
    },
    now,
  );
  if (transport === 'cookie') for (const cookie of sessionCookies(tokens)) ctx.resHeaders.append('set-cookie', cookie);
  const signedIn = { ...member, pinFailures: 0, pinLocked: false, pinRetryAt: undefined };
  return sessionView(tokens, signedIn, device, transport);
}

/** Closes the live sockets of an ended session or device, in every open event's room. */
export async function disconnectEverywhere(
  env: Env,
  target: { readonly sessionId?: string; readonly deviceId?: string },
): Promise<void> {
  const open = await listEvents(env.DB, { status: 'open' });
  await Promise.all(
    open.map(async (event) => {
      try {
        await roomFor(env, event.id).disconnect(target);
      } catch (error) {
        console.warn('Could not reach a room to close sockets', error);
      }
    }),
  );
}

export const getConfig = os.auth.getConfig.handler(({ context: ctx }) => {
  const access = ctx.config.access;
  if (access === undefined) throw new ApiProblem('featureDisabled', { feature: 'accessSignIn' });
  return { issuer: access.issuer, clientId: access.clientId };
});

export const createSession = os.auth.createSession.handler(async ({ context: ctx, input }) => {
  const access = ctx.config.access;
  if (access === undefined) throw new ApiProblem('featureDisabled', { feature: 'accessSignIn' });
  const { body } = input;
  const identity = await exchangeAccessCode(access, {
    code: body.code,
    codeVerifier: body.codeVerifier,
    redirectUri: body.redirectUri,
    ...(body.nonce === undefined ? {} : { nonce: body.nonce }),
  });
  return signIn(ctx, identity, body.device, { method: 'access' });
});

export const refresh = os.auth.refresh.handler(async ({ context: ctx, input }) => {
  const db = ctx.env.DB;
  const fromCookie =
    ctx.caller.origin !== undefined && ctx.config.memberWebOrigins.includes(ctx.caller.origin)
      ? readCookie(ctx.request, REFRESH_COOKIE)
      : undefined;
  const presented = input.body?.refreshToken ?? fromCookie;
  if (presented === undefined || !isToken('refresh', presented)) {
    throw new ApiProblem('unauthorized', {}, 'No refresh token.');
  }
  const hash = await hashToken(ctx.config.sessionPepper, presented);
  const now = nowIso(ctx);
  const lookup = await sessionByHash(db, 'refresh_hash', hash);
  if (lookup === undefined) {
    // A refresh token that already rotated away: within the grace period a lost response; after it, a copy.
    const reused = await sessionByPreviousRefreshHash(db, hash);
    if (reused !== undefined && reused.revokedAt === undefined) {
      const rotatedAt = reused.rotatedAt === undefined ? 0 : Date.parse(reused.rotatedAt);
      if (ctx.now.getTime() - rotatedAt <= REFRESH_REUSE_GRACE_MS) {
        // A retry whose first response was lost: rotate again, so the client gets tokens it can use.
        const current = await sessionByHash(db, 'id', reused.id);
        if (current !== undefined && sessionUsable(current, now, 'refresh')) {
          const tokens = await rerotateTokens(
            db,
            ctx.config.sessionPepper,
            {
              session: current.session,
              previousRefreshHash: hash,
              ...(current.device.expiresAt === undefined ? {} : { deviceExpiresAt: current.device.expiresAt }),
            },
            ctx.now,
          );
          if (tokens !== undefined) {
            if (current.session.transport === 'cookie') {
              for (const cookie of sessionCookies(tokens)) ctx.resHeaders.append('set-cookie', cookie);
            }
            return sessionView(tokens, current.account, current.device, current.session.transport);
          }
        }
      } else {
        await revokeSession(db, reused.id, 'refreshReused', now);
        ctx.waitUntil(disconnectEverywhere(ctx.env, { sessionId: reused.id }));
        await audit(
          db,
          {
            action: 'session.signedOut',
            outcome: 'denied',
            actor:
              reused.memberId === undefined
                ? { kind: 'system' }
                : { kind: 'member', memberId: reused.memberId, identification: 'session' },
            deviceId: reused.deviceId,
            requestId: ctx.requestId,
            reason: 'refreshTokenReused',
          },
          now,
        );
      }
    }
    throw new ApiProblem('unauthorized', {}, 'This refresh token was already used. Sign in again.');
  }
  if (!sessionUsable(lookup, now, 'refresh')) {
    throw new ApiProblem('unauthorized', {}, 'The session has ended. Sign in again.');
  }
  const tokens = await rotateTokens(
    db,
    ctx.config.sessionPepper,
    {
      session: lookup.session,
      oldRefreshHash: hash,
      ...(lookup.device.expiresAt === undefined ? {} : { deviceExpiresAt: lookup.device.expiresAt }),
    },
    ctx.now,
  );
  if (tokens === undefined) throw new ApiProblem('unauthorized', {}, 'This refresh token was already used.');
  if (lookup.session.transport === 'cookie') {
    for (const cookie of sessionCookies(tokens)) ctx.resHeaders.append('set-cookie', cookie);
  }
  return sessionView(tokens, lookup.account, lookup.device, lookup.session.transport);
});

export const logout = os.auth.logout.handler(async ({ context: ctx }) => {
  const { credential } = ctx.caller;
  if (credential.kind !== 'session') throw new ApiProblem('unauthorized');
  const now = nowIso(ctx);
  await revokeSession(ctx.env.DB, credential.session.id, 'signedOut', now);
  ctx.waitUntil(disconnectEverywhere(ctx.env, { sessionId: credential.session.id }));
  await audit(
    ctx.env.DB,
    {
      action: 'session.signedOut',
      actor: { kind: 'member', memberId: credential.account.id, identification: 'session' },
      deviceId: credential.device.id,
      requestId: ctx.requestId,
    },
    now,
  );
  if (credential.transport === 'cookie') {
    for (const cookie of clearedCookies()) ctx.resHeaders.append('set-cookie', cookie);
  }
});

/** Who a stream ticket opens a stream for. */
export type TicketSubject =
  | { readonly kind: 'member'; readonly memberId: MemberId; readonly sessionId: string; readonly deviceId: string }
  | { readonly kind: 'customer'; readonly tokenHash: string }
  | { readonly kind: 'pay'; readonly tokenHash: string };

export const createStreamTicket = os.auth.createStreamTicket.handler(async ({ context: ctx, input }) => {
  const { eventId, stream } = input.body;
  const { credential } = ctx.caller;
  let subject: TicketSubject;
  if (credential.kind === 'session' && (stream === 'live' || stream === 'event')) {
    if (credential.device.kind === 'shared' && credential.device.eventId !== eventId) throw new ApiProblem('forbidden');
    subject = {
      kind: 'member',
      memberId: credential.account.id,
      sessionId: credential.session.id,
      deviceId: credential.device.id,
    };
  } else if (credential.kind === 'customer' && (stream === 'customerOrders' || stream === 'event')) {
    subject = { kind: 'customer', tokenHash: credential.tokenHash };
  } else if (credential.kind === 'pay' && stream === 'customerOrders') {
    subject = { kind: 'pay', tokenHash: credential.tokenHash };
  } else {
    throw new ApiProblem('forbidden', {}, 'These credentials can’t open that stream.');
  }
  if ((await getEvent(ctx.env.DB, eventId)) === undefined) throw new ApiProblem('notFound');
  return issueTicket(ctx, eventId, stream, subject);
});

export async function issueTicket(ctx: ApiContext, eventId: EventId, stream: StreamKind, subject: TicketSubject) {
  const ticket = token('streamTicket');
  const expiresAt = new Date(ctx.now.getTime() + STREAM_TICKET_TTL_MS).toISOString();
  await insertStreamTicket(
    ctx.env.DB,
    { hash: await hashToken(ctx.config.sessionPepper, ticket), eventId, stream, subject, expiresAt },
    nowIso(ctx),
  );
  return { ticket, expiresAt };
}
