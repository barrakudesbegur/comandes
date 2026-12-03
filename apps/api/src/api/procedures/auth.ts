import type { z } from 'zod';

import type { DeviceInput } from '@comandes/contract';
import { type EventId, isToken, type MemberId } from '@comandes/domain';

import { exchangeAccessCode } from '../../auth/access.ts';
import { type SessionLookup, sessionByHash, sessionUsable } from '../../auth/caller.ts';
import { hashToken, token } from '../../auth/crypto.ts';
import { REVIEW_ACCOUNT_EMAIL, REVIEW_ACCOUNT_NAME, reviewCredentialsMatch } from '../../auth/review.ts';
import {
  clearedCookies,
  CSRF_HEADER,
  type IssuedTokens,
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
import { isRemembered, remember } from '../../db/idempotency.ts';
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
import { callRoom, roomFor } from '../../room/stub.ts';
import { type ApiContext, nowIso } from '../context.ts';
import { os } from '../orpc.ts';
import { requireWorksAt } from '../streams.ts';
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
  identity: { readonly email: string; readonly name?: string; readonly avatarUrl?: string },
  deviceInput: z.output<typeof DeviceInput>,
  options: {
    readonly trustAnyEmail?: boolean;
    readonly admin?: boolean;
    readonly method: 'access' | 'devLogin' | 'reviewLogin';
  },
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
  await recordSignIn(db, member.id, now, true, identity.avatarUrl);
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
  const signedIn = {
    ...member,
    pinFailures: 0,
    pinLocked: false,
    pinRetryAt: undefined,
    avatarUrl: identity.avatarUrl ?? member.avatarUrl,
  };
  return sessionView(tokens, signedIn, device, transport);
}

/** Closes the live sockets of an ended session or device, in every open event's room. */
/**
 * Tells an event's member sockets that its shared devices changed (one enrolled or revoked), so a manager's «Gent»
 * on another phone shows it at once. Best effort: a room that can't be reached only means a refetch on focus.
 */
export async function announceDevices(
  env: Env,
  eventId: EventId,
  type: 'device.enrolled' | 'device.revoked',
): Promise<void> {
  try {
    await callRoom(env, eventId, 'live.announce', { type, resource: 'devices' }, { caller: { kind: 'system' } });
  } catch (error) {
    console.warn('Could not announce a device change', error);
  }
}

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
  return {
    issuer: access.issuer,
    clientId: access.clientId,
    reviewSignIn: ctx.config.reviewSignInPassword !== undefined,
  };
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

/**
 * `POST /auth/review-session`: the app stores' reviewer (ADR 0009, src/auth/review.ts). Off without a review
 * password. Past the password, it's an ordinary sign-in: the account must be invited to an event, as any external
 * member, and the sign-in is audited as `reviewLogin`.
 */
export const createReviewSession = os.auth.createReviewSession.handler(async ({ context: ctx, input }) => {
  const expected = ctx.config.reviewSignInPassword;
  if (expected === undefined) throw new ApiProblem('notFound');
  const db = ctx.env.DB;
  const { body } = input;
  if (!(await reviewCredentialsMatch(ctx.config.sessionPepper, expected, body))) {
    await audit(
      db,
      {
        action: 'session.signedIn',
        outcome: 'denied',
        actor: { kind: 'system' },
        requestId: ctx.requestId,
        reason: 'reviewLoginWrongPassword',
      },
      nowIso(ctx),
    );
    throw new ApiProblem('unauthorized', {}, 'Wrong username or password.');
  }
  const existing = await getMemberByEmail(db, REVIEW_ACCOUNT_EMAIL);
  if (existing?.admin === true) throw new ApiProblem('forbidden', {}, 'The review account can’t be an admin.');
  return signIn(ctx, { email: REVIEW_ACCOUNT_EMAIL, name: REVIEW_ACCOUNT_NAME }, body.device, {
    method: 'reviewLogin',
  });
});

/** How long a refresh retried with the same `Idempotency-Key` still counts as that same refresh, past the grace. */
export const REFRESH_RETRY_WINDOW_MS = 10 * 60 * 1000;

/**
 * `POST /auth/refresh`: rotates the session's tokens. A retry after a lost response must never end the session:
 * - the same refresh token again, within 60 s of its rotation (`REFRESH_REUSE_GRACE_MS`), rotates again;
 * - so does the same request again with the same `Idempotency-Key`, for 10 minutes: the client's retries (up to four
 *   attempts of 20 s) can outlast the grace. The key is remembered without the tokens, which are never stored;
 * - two refreshes racing with one token: the loser is the winner's retry, and rotates again.
 * Any other reuse of a rotated refresh token means it was copied, and ends the session.
 */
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
  // The caller skips the access cookie here (it has usually expired), so the cookie's CSRF rule is checked here.
  if (input.body?.refreshToken === undefined && ctx.request.headers.get(CSRF_HEADER) !== '1') {
    throw new ApiProblem('forbidden', {}, 'Cookie-authenticated requests must send `Comandes-CSRF: 1`.');
  }
  const hash = await hashToken(ctx.config.sessionPepper, presented);
  const now = nowIso(ctx);
  const keyHeader = ctx.request.headers.get('idempotency-key') ?? undefined;
  const remembered = (sessionId: string) =>
    keyHeader === undefined ? undefined : { scope: `refresh:${sessionId}`, header: keyHeader, requestHash: hash };
  const respond = (tokens: Omit<IssuedTokens, 'session'>, found: SessionLookup) => {
    if (found.session.transport === 'cookie') {
      for (const cookie of sessionCookies(tokens)) ctx.resHeaders.append('set-cookie', cookie);
    }
    return sessionView(tokens, found.account, found.device, found.session.transport);
  };

  const lookup = await sessionByHash(db, 'refresh_hash', hash);
  if (lookup !== undefined) {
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
    if (tokens !== undefined) {
      const request = remembered(lookup.session.id);
      if (request !== undefined) {
        await remember(db, request, new Date(ctx.now.getTime() + REFRESH_RETRY_WINDOW_MS).toISOString(), now);
      }
      return respond(tokens, lookup);
    }
    // Another refresh with this token rotated it a moment ago: this one is its twin, a retry (below).
  }

  // A refresh token that already rotated away: a retry after a lost response, or a copy.
  const reused = await sessionByPreviousRefreshHash(db, hash);
  if (reused !== undefined && reused.revokedAt === undefined) {
    const rotatedAt = reused.rotatedAt === undefined ? 0 : Date.parse(reused.rotatedAt);
    const request = remembered(reused.id);
    const retry =
      ctx.now.getTime() - rotatedAt <= REFRESH_REUSE_GRACE_MS ||
      (request !== undefined && (await isRemembered(db, request, now)));
    if (retry) {
      // Rotate again, so the client gets tokens it can use. The lost response's tokens stop working.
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
        if (tokens !== undefined) return respond(tokens, current);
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
    await requireWorksAt(ctx.env.DB, credential.device, credential.account, eventId);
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
