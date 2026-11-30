import { z } from 'zod';

import { AuditEntryId, EventId as EventIdSchema } from '@comandes/contract';
import {
  AUDIT_OUTCOMES,
  type AuditActor,
  type AuditOutcome,
  type DeviceId,
  type EventId,
  IDENTIFICATIONS,
  type MemberId,
  redactSecrets,
  type RequestId,
} from '@comandes/domain';

import { newId } from '../auth/crypto.ts';
import { all, nullableJson, nullableText, orNull } from './sql.ts';

/**
 * The audit log of what spans events (D1): sign-ins, PIN failures, approvals, denied requests, members, invitations,
 * the catalog, events and API clients. What happens inside an event is in that event's log, with the same fields.
 * Entries are never changed or deleted; `before` and `after` are redacted of secrets.
 */

export interface AuditInput {
  readonly action: string;
  readonly outcome?: AuditOutcome;
  readonly actor: AuditActor;
  readonly approverId?: MemberId;
  readonly eventId?: EventId;
  readonly deviceId?: DeviceId;
  readonly requestId?: RequestId;
  readonly target?: { readonly kind: string; readonly id: string };
  readonly before?: unknown;
  readonly after?: unknown;
  readonly reason?: string;
}

function actorId(actor: AuditActor): string | null {
  switch (actor.kind) {
    case 'member':
      return actor.memberId;
    case 'customer':
      return actor.customerId;
    case 'apiClient':
      return actor.apiClientId;
    case 'system':
      return null;
  }
}

export function auditStatement(db: D1Database, input: AuditInput, now: string): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO audit_log (id, at, action, outcome, actor_kind, actor_id, identification, approver_id, event_id, device_id,
         request_id, target_kind, target_id, before, after, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      newId('auditEntry'),
      now,
      input.action,
      input.outcome ?? 'succeeded',
      input.actor.kind,
      actorId(input.actor),
      input.actor.kind === 'member' ? input.actor.identification : null,
      orNull(input.approverId),
      orNull(input.eventId),
      orNull(input.deviceId),
      orNull(input.requestId),
      orNull(input.target?.kind),
      orNull(input.target?.id),
      input.before === undefined ? null : JSON.stringify(redactSecrets(input.before)),
      input.after === undefined ? null : JSON.stringify(redactSecrets(input.after)),
      orNull(input.reason),
    );
}

export async function audit(db: D1Database, input: AuditInput, now: string): Promise<void> {
  await auditStatement(db, input, now).run();
}

const AuditRow = z
  .object({
    id: AuditEntryId,
    at: z.string(),
    action: z.string(),
    outcome: z.enum(AUDIT_OUTCOMES),
    actor_kind: z.enum(['member', 'customer', 'apiClient', 'system']),
    actor_id: nullableText,
    identification: z
      .enum(IDENTIFICATIONS)
      .nullable()
      .transform((value) => value ?? undefined),
    approver_id: nullableText,
    event_id: EventIdSchema.nullable().transform((value) => value ?? undefined),
    device_id: nullableText,
    request_id: nullableText,
    target_kind: nullableText,
    target_id: nullableText,
    before: nullableJson(z.unknown()),
    after: nullableJson(z.unknown()),
    reason: nullableText,
  })
  .transform((row) => ({
    id: row.id,
    at: row.at,
    action: row.action,
    outcome: row.outcome,
    actor: { kind: row.actor_kind, id: row.actor_id, identification: row.identification },
    approverId: row.approver_id,
    eventId: row.event_id,
    deviceId: row.device_id,
    requestId: row.request_id,
    target:
      row.target_kind === undefined || row.target_id === undefined
        ? undefined
        : { kind: row.target_kind, id: row.target_id },
    before: row.before,
    after: row.after,
    reason: row.reason,
  }));
export type AuditRecord = z.output<typeof AuditRow>;

/** Newest first. `cursor` is the id of the last entry of the previous page. */
export async function listAudit(
  db: D1Database,
  filter: {
    readonly eventId?: EventId;
    readonly memberId?: MemberId;
    readonly cursor?: string;
    readonly limit: number;
  },
): Promise<{ readonly items: AuditRecord[]; readonly nextCursor?: string }> {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.eventId !== undefined) {
    where.push('event_id = ?');
    params.push(filter.eventId);
  }
  if (filter.memberId !== undefined) {
    where.push('(actor_id = ? OR approver_id = ?)');
    params.push(filter.memberId, filter.memberId);
  }
  if (filter.cursor !== undefined) {
    where.push('id < ?');
    params.push(filter.cursor);
  }
  const rows = await all(
    db,
    AuditRow,
    `SELECT * FROM audit_log ${where.length === 0 ? '' : `WHERE ${where.join(' AND ')}`} ORDER BY id DESC LIMIT ?`,
    [...params, filter.limit + 1],
  );
  const items = rows.slice(0, filter.limit);
  const last = items.at(-1);
  return rows.length > filter.limit && last !== undefined ? { items, nextCursor: last.id } : { items };
}
