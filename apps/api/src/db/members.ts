import { z } from 'zod';

import {
  EventId as EventIdSchema,
  InvitationId as InvitationIdSchema,
  MemberId as MemberIdSchema,
} from '@comandes/contract';
import {
  BARRAKUDES_EMAIL_DOMAIN,
  type EventId,
  INVITATION_STATUSES,
  type InvitationId,
  MEMBER_KINDS,
  MEMBER_STATUSES,
  type MemberAccess,
  type MemberId,
  type MemberKind,
  memberKindForEmail,
  normalizeEmail,
} from '@comandes/domain';

import { newId } from '../auth/crypto.ts';
import { all, batch, bool, first, nullableText, orNull, placeholders, run, statement, toBool } from './sql.ts';

/** Members, the managers of each event, and invitations (D1). */

// The rules live in the domain, where the member picker uses them too.
export const BARRAKUDES_DOMAIN = BARRAKUDES_EMAIL_DOMAIN;
export { memberKindForEmail, normalizeEmail };

/**
 * `avatar_url` holds only vetted photo URLs (src/auth/access.ts), but it's cosmetic: a value that isn't an https URL
 * reads as none rather than failing the member's every read.
 */
export const avatarColumn = z
  .url({ protocol: /^https$/u })
  .nullable()
  .catch(null)
  .transform((value) => value ?? undefined);

const MemberRow = z
  .object({
    id: MemberIdSchema,
    email: z.string(),
    name: z.string(),
    short_name: z.string(),
    kind: z.enum(MEMBER_KINDS),
    admin: bool,
    status: z.enum(MEMBER_STATUSES),
    permanent_access: bool,
    pin_hash: nullableText,
    pin_failures: z.int().min(0),
    pin_locked: bool,
    pin_retry_at: nullableText,
    created_at: z.string(),
    updated_at: z.string(),
    last_sign_in_at: nullableText,
    avatar_url: avatarColumn,
  })
  .transform((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    shortName: row.short_name,
    kind: row.kind,
    admin: row.admin,
    status: row.status,
    permanentAccess: row.permanent_access,
    pinHash: row.pin_hash,
    pinFailures: row.pin_failures,
    pinLocked: row.pin_locked,
    pinRetryAt: row.pin_retry_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSignInAt: row.last_sign_in_at,
    avatarUrl: row.avatar_url,
  }));
export type MemberRecord = z.output<typeof MemberRow>;

const MEMBER_COLUMNS =
  'id, email, name, short_name, kind, admin, status, permanent_access, pin_hash, pin_failures, pin_locked, ' +
  'pin_retry_at, created_at, updated_at, last_sign_in_at, avatar_url';

export function getMember(db: D1Database, id: MemberId): Promise<MemberRecord | undefined> {
  return first(db, MemberRow, `SELECT ${MEMBER_COLUMNS} FROM members WHERE id = ?`, [id]);
}

export function getMemberByEmail(db: D1Database, email: string): Promise<MemberRecord | undefined> {
  return first(db, MemberRow, `SELECT ${MEMBER_COLUMNS} FROM members WHERE email = ?`, [normalizeEmail(email)]);
}

export function getMembers(db: D1Database, ids: readonly MemberId[]): Promise<MemberRecord[]> {
  if (ids.length === 0) return Promise.resolve([]);
  return all(db, MemberRow, `SELECT ${MEMBER_COLUMNS} FROM members WHERE id IN (${placeholders(ids.length)})`, ids);
}

export interface MemberPage {
  readonly items: MemberRecord[];
  readonly nextCursor?: string;
}

export async function listMembers(
  db: D1Database,
  options: { readonly status?: 'active' | 'disabled'; readonly cursor?: string; readonly limit: number },
): Promise<MemberPage> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.status !== undefined) {
    where.push('status = ?');
    params.push(options.status);
  }
  if (options.cursor !== undefined) {
    where.push('id > ?');
    params.push(options.cursor);
  }
  const sql = `SELECT ${MEMBER_COLUMNS} FROM members ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} ORDER BY id LIMIT ?`;
  const rows = await all(db, MemberRow, sql, [...params, options.limit + 1]);
  const items = rows.slice(0, options.limit);
  const last = items.at(-1);
  return rows.length > options.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
}

export interface NewMember {
  readonly email: string;
  readonly name: string;
  readonly shortName?: string;
  readonly kind?: MemberKind;
  readonly admin?: boolean;
  readonly permanentAccess?: boolean;
}

/** The name shown on a shared device's picker: the first word of the name. */
export function defaultShortName(name: string): string {
  return name.trim().split(/\s+/u)[0] ?? name;
}

export async function createMember(db: D1Database, input: NewMember, now: string): Promise<MemberRecord> {
  const id = newId('member');
  const email = normalizeEmail(input.email);
  await run(
    db,
    `INSERT INTO members (id, email, name, short_name, kind, admin, status, permanent_access, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    [
      id,
      email,
      input.name,
      input.shortName ?? defaultShortName(input.name),
      input.kind ?? memberKindForEmail(email),
      toBool(input.admin ?? false),
      toBool(input.permanentAccess ?? false),
      now,
      now,
    ],
  );
  const member = await getMember(db, id);
  if (member === undefined) throw new Error('The member just created is missing');
  return member;
}

export interface MemberPatch {
  readonly name?: string;
  readonly shortName?: string;
  readonly admin?: boolean;
  readonly status?: 'active' | 'disabled';
  readonly permanentAccess?: boolean;
}

export async function updateMember(db: D1Database, id: MemberId, patch: MemberPatch, now: string): Promise<void> {
  const sets: string[] = [];
  const params: (string | number)[] = [];
  const add = (column: string, value: string | number) => {
    sets.push(`${column} = ?`);
    params.push(value);
  };
  if (patch.name !== undefined) add('name', patch.name);
  if (patch.shortName !== undefined) add('short_name', patch.shortName);
  if (patch.admin !== undefined) add('admin', toBool(patch.admin));
  if (patch.status !== undefined) add('status', patch.status);
  if (patch.permanentAccess !== undefined) add('permanent_access', toBool(patch.permanentAccess));
  if (sets.length === 0) return;
  add('updated_at', now);
  await run(db, `UPDATE members SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
}

/**
 * A sign-in on the member's own phone clears a PIN lock (domain.md › Who may do what). A Google sign-in brings their
 * profile photo, which replaces the one stored; a sign-in without one (an email code) keeps it.
 */
export async function recordSignIn(
  db: D1Database,
  id: MemberId,
  now: string,
  personal: boolean,
  avatarUrl?: string,
): Promise<void> {
  await run(
    db,
    personal
      ? `UPDATE members SET last_sign_in_at = ?, avatar_url = coalesce(?, avatar_url), pin_failures = 0, pin_locked = 0,
           pin_retry_at = NULL WHERE id = ?`
      : `UPDATE members SET last_sign_in_at = ?, avatar_url = coalesce(?, avatar_url) WHERE id = ?`,
    [now, orNull(avatarUrl), id],
  );
}

export async function setPinState(
  db: D1Database,
  id: MemberId,
  state: { readonly failures: number; readonly locked: boolean; readonly retryAt?: string },
): Promise<void> {
  await run(db, 'UPDATE members SET pin_failures = ?, pin_locked = ?, pin_retry_at = ? WHERE id = ?', [
    state.failures,
    toBool(state.locked),
    orNull(state.retryAt),
    id,
  ]);
}

/**
 * Claims one PIN attempt, atomically, before the PIN is checked: it counts the attempt and starts the wait before the
 * next one (`retryAts[n - 1]` after the n-th attempt in a row), but only while the PIN is set, not locked, and no wait
 * is running. So two attempts can never be checked at once, however many arrive together. Returns the attempts in a
 * row, this one included, or `undefined` when it can't be tried now. A right PIN then resets the count
 * (`setPinState`).
 */
export async function claimPinAttempt(
  db: D1Database,
  id: MemberId,
  now: string,
  retryAts: readonly [string, string, string, string],
): Promise<number | undefined> {
  const row = await first(
    db,
    z.object({ pin_failures: z.int().min(1) }),
    `UPDATE members SET pin_failures = pin_failures + 1,
       pin_retry_at = CASE pin_failures WHEN 0 THEN ? WHEN 1 THEN ? WHEN 2 THEN ? ELSE ? END
     WHERE id = ? AND pin_hash IS NOT NULL AND pin_locked = 0 AND (pin_retry_at IS NULL OR pin_retry_at <= ?)
     RETURNING pin_failures`,
    [...retryAts, id, now],
  );
  return row?.pin_failures;
}

export async function setPinHash(db: D1Database, id: MemberId, pinHash: string, now: string): Promise<void> {
  await run(
    db,
    'UPDATE members SET pin_hash = ?, pin_failures = 0, pin_locked = 0, pin_retry_at = NULL, updated_at = ? WHERE id = ?',
    [pinHash, now, id],
  );
}

// Managers ------------------------------------------------------------------------------------------------------

const ManagerRow = z.object({
  event_id: EventIdSchema,
  member_id: MemberIdSchema,
  granted_by: nullableText,
  granted_at: z.string(),
});

export async function isManager(db: D1Database, eventId: EventId, memberId: MemberId): Promise<boolean> {
  const row = await first(db, ManagerRow, 'SELECT * FROM event_managers WHERE event_id = ? AND member_id = ?', [
    eventId,
    memberId,
  ]);
  return row !== undefined;
}

export async function managerIds(db: D1Database, eventId: EventId): Promise<MemberId[]> {
  const rows = await all(db, ManagerRow, 'SELECT * FROM event_managers WHERE event_id = ? ORDER BY granted_at', [
    eventId,
  ]);
  return rows.map((row) => row.member_id);
}

export async function managedEventIds(db: D1Database, memberId: MemberId): Promise<Set<EventId>> {
  const rows = await all(db, ManagerRow, 'SELECT * FROM event_managers WHERE member_id = ?', [memberId]);
  return new Set(rows.map((row) => row.event_id));
}

export async function grantManager(
  db: D1Database,
  eventId: EventId,
  memberId: MemberId,
  grantedBy: MemberId | undefined,
  now: string,
): Promise<void> {
  await run(
    db,
    'INSERT INTO event_managers (event_id, member_id, granted_by, granted_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    [eventId, memberId, orNull(grantedBy), now],
  );
}

export async function revokeManager(db: D1Database, eventId: EventId, memberId: MemberId): Promise<void> {
  await run(db, 'DELETE FROM event_managers WHERE event_id = ? AND member_id = ?', [eventId, memberId]);
}

// Invitations -----------------------------------------------------------------------------------------------------

const InvitationRow = z
  .object({
    id: InvitationIdSchema,
    email: z.string(),
    name: nullableText,
    invited_by: MemberIdSchema,
    permanent: bool,
    status: z.enum(INVITATION_STATUSES),
    member_id: MemberIdSchema.nullable().transform((value) => value ?? undefined),
    created_at: z.string(),
    accepted_at: nullableText,
    ended_at: nullableText,
    event_ids: z
      .string()
      .nullable()
      .transform((value) => (value === null || value === '' ? [] : value.split(',')))
      .pipe(z.array(EventIdSchema)),
  })
  .transform((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    invitedBy: row.invited_by,
    permanent: row.permanent,
    status: row.status,
    memberId: row.member_id,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    endedAt: row.ended_at,
    eventIds: row.event_ids,
  }));
export type InvitationRecord = z.output<typeof InvitationRow>;

const INVITATION_SELECT = `SELECT i.*, (SELECT group_concat(event_id) FROM invitation_events e WHERE e.invitation_id = i.id) AS event_ids
  FROM invitations i`;

export function getInvitation(db: D1Database, id: InvitationId): Promise<InvitationRecord | undefined> {
  return first(db, InvitationRow, `${INVITATION_SELECT} WHERE i.id = ?`, [id]);
}

export function invitationsForEmail(db: D1Database, email: string): Promise<InvitationRecord[]> {
  return all(db, InvitationRow, `${INVITATION_SELECT} WHERE i.email = ? ORDER BY i.id`, [normalizeEmail(email)]);
}

export async function listInvitations(
  db: D1Database,
  options: { readonly eventId?: EventId; readonly status?: string; readonly cursor?: string; readonly limit: number },
): Promise<{ readonly items: InvitationRecord[]; readonly nextCursor?: string }> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.eventId !== undefined) {
    where.push('EXISTS (SELECT 1 FROM invitation_events e WHERE e.invitation_id = i.id AND e.event_id = ?)');
    params.push(options.eventId);
  }
  if (options.status !== undefined) {
    where.push('i.status = ?');
    params.push(options.status);
  }
  if (options.cursor !== undefined) {
    where.push('i.id > ?');
    params.push(options.cursor);
  }
  const sql = `${INVITATION_SELECT} ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} ORDER BY i.id LIMIT ?`;
  const rows = await all(db, InvitationRow, sql, [...params, options.limit + 1]);
  const items = rows.slice(0, options.limit);
  const last = items.at(-1);
  return rows.length > options.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
}

export async function createInvitation(
  db: D1Database,
  input: {
    readonly email: string;
    readonly name?: string;
    readonly invitedBy: MemberId;
    readonly eventIds: readonly EventId[];
    readonly permanent: boolean;
  },
  now: string,
): Promise<InvitationRecord> {
  const id = newId('invitation');
  await batch(db, [
    statement(
      db,
      'INSERT INTO invitations (id, email, name, invited_by, permanent, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, normalizeEmail(input.email), orNull(input.name), input.invitedBy, toBool(input.permanent), 'pending', now],
    ),
    ...input.eventIds.map((eventId) =>
      statement(db, 'INSERT INTO invitation_events (invitation_id, event_id) VALUES (?, ?)', [id, eventId]),
    ),
  ]);
  // Someone comandes already knows (an active member, from an earlier event) has nothing to accept: the member
  // picker adds them, and they can work at the event at once, without signing in again.
  const member = await getMemberByEmail(db, input.email);
  if (member?.status === 'active') await acceptInvitations(db, [id], member.id, now);
  const invitation = await getInvitation(db, id);
  if (invitation === undefined) throw new Error('The invitation just created is missing');
  return invitation;
}

export async function endInvitation(
  db: D1Database,
  id: InvitationId,
  status: 'revoked' | 'expired',
  by: MemberId | undefined,
  now: string,
): Promise<void> {
  await run(
    db,
    `UPDATE invitations SET status = ?, ended_at = ?, ended_by = ? WHERE id = ? AND status IN ('pending', 'accepted')`,
    [status, now, orNull(by), id],
  );
}

export async function acceptInvitations(
  db: D1Database,
  ids: readonly InvitationId[],
  memberId: MemberId,
  now: string,
): Promise<void> {
  if (ids.length === 0) return;
  await run(
    db,
    `UPDATE invitations SET status = 'accepted', accepted_at = ?, member_id = ? WHERE status = 'pending' AND id IN (${placeholders(ids.length)})`,
    [now, memberId, ...ids],
  );
}

/** What the domain's permission checks need about a member, including the events their invitations name. */
export async function memberAccess(db: D1Database, member: MemberRecord): Promise<MemberAccess> {
  if (member.kind === 'barrakudes' || member.admin) {
    return { id: member.id, kind: member.kind, status: member.status, admin: member.admin };
  }
  if (member.permanentAccess) {
    return { id: member.id, kind: member.kind, status: member.status, admin: member.admin, invitedTo: 'permanent' };
  }
  const invitations = (await invitationsForEmail(db, member.email)).filter(
    (invitation) => invitation.status === 'accepted',
  );
  if (invitations.some((invitation) => invitation.permanent)) {
    return { id: member.id, kind: member.kind, status: member.status, admin: member.admin, invitedTo: 'permanent' };
  }
  return {
    id: member.id,
    kind: member.kind,
    status: member.status,
    admin: member.admin,
    invitedTo: [...new Set(invitations.flatMap((invitation) => invitation.eventIds))],
  };
}

/** Invitations that name only this event and aren't permanent: they end when it closes (domain › Event lifecycle). */
export async function invitationsOnlyFor(db: D1Database, eventId: EventId): Promise<InvitationRecord[]> {
  const all = await listInvitations(db, { eventId, limit: 1000 });
  return all.items.filter(
    (invitation) =>
      !invitation.permanent &&
      (invitation.status === 'pending' || invitation.status === 'accepted') &&
      invitation.eventIds.length === 1 &&
      invitation.eventIds[0] === eventId,
  );
}

/** Whether an email still has an invitation that lets it sign in (pending or accepted), or permanent access. */
export async function stillInvited(db: D1Database, email: string): Promise<boolean> {
  const member = await getMemberByEmail(db, email);
  if (member?.permanentAccess === true || member?.admin === true) return true;
  return (await invitationsForEmail(db, email)).some(
    (invitation) => invitation.status === 'pending' || invitation.status === 'accepted',
  );
}
