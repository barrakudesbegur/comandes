import { z } from 'zod';

import { AuditEntryId, MemberId, StationId } from '@comandes/contract';
import { encodeUlid, type EventLogEntryType, isId } from '@comandes/domain';

import { defineCommand, defineQuery, type QueryContext } from '../framework.ts';
import { EventLog } from '../log.ts';
import type { RoomState } from '../state.ts';
import type { LogEntry } from '../types.ts';

/**
 * Reads the platform needs from a room: a station (to enroll a shared device for it), and the event log as the
 * event's audit trail (`GET /audit?eventId=`) and as «Fet al teu nom» (`GET /me/activity`).
 */

/**
 * Tells the event's member sockets that something the Worker keeps in D1 changed (a shared device enrolled or
 * revoked), so the screens listing it fetch it again (`changed`). System only; nothing else is written.
 */
export const announce = defineCommand({
  input: z.object({ type: z.enum(['device.enrolled', 'device.revoked']), resource: z.enum(['devices']) }),
  access: { callers: [] },
  run(ctx, input) {
    ctx.emit({
      type: input.type,
      members: { type: 'changed', resource: input.resource, change: ctx.change(input.type) },
    });
    return null;
  },
});

export const station = defineQuery({
  input: z.object({ stationId: StationId }),
  access: { callers: [] },
  run(ctx, input) {
    return ctx.room.stations().get(input.stationId);
  },
});

/** A stable, sortable id for a log entry seen as an audit entry: its time, the event and its seq. */
function entryId(prefix: 'aud' | 'req', eventId: string, entry: LogEntry): string {
  let hash = 0x811c9dc5;
  for (const char of eventId) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  const random = new Uint8Array(10);
  new DataView(random.buffer).setUint32(0, hash);
  new DataView(random.buffer).setUint32(6, entry.seq);
  return `${prefix}_${encodeUlid(Date.parse(entry.at), random)}`;
}

const SUMMARIES: Partial<Record<EventLogEntryType, string>> = {
  'order.created': 'Comanda creada',
  'order.placed': 'Comanda feta',
  'order.ticket_ready': 'Marcada llesta',
  'order.ticket_unready': 'Desfet «Llest»',
  'order.ready': 'Comanda llesta',
  'order.taken': 'M’ho emporto',
  'order.handed_over': 'Comanda lliurada',
  'order.cancelled': 'Comanda cancel·lada',
  'order.line_removed': 'Línia treta',
  'order.line_given_away': 'Invitació',
  'payment.created': 'Cobrament',
  'payment.updated': 'Cobrament actualitzat',
  'refund.created': 'Devolució',
  'cash_box.updated': 'Caixa',
  'menu.entry_updated': 'Carta canviada',
  'customer_ordering.paused': 'Comandes de clients aturades',
  'customer_ordering.resumed': 'Comandes de clients represes',
};

function readLog(room: RoomState, ctx: QueryContext): readonly LogEntry[] {
  return new EventLog(ctx.sql, room).since(0, 100_000).entries;
}

export const activity = defineQuery({
  input: z.object({ memberId: MemberId, cursor: z.string().exactOptional(), limit: z.int().min(1).max(200) }),
  access: { callers: [] },
  run(ctx, input) {
    const eventId = ctx.room.eventId;
    const items = readLog(ctx.room, ctx)
      .filter(
        (entry) =>
          entry.actor.kind === 'member' &&
          entry.actor.memberId === input.memberId &&
          entry.actor.identification === 'selected',
      )
      .map((entry) => {
        const id = AuditEntryId.parse(entryId('aud', eventId, entry));
        return {
          id,
          at: entry.at,
          eventId,
          action: entry.audit?.action ?? entry.type,
          ...(entry.audit?.target === undefined ? {} : { target: entry.audit.target }),
          summary: SUMMARIES[entry.type] ?? entry.type,
          ...(entry.actor.kind === 'member' && entry.actor.deviceId !== undefined
            ? { deviceId: entry.actor.deviceId }
            : {}),
          identification: 'selected' as const,
        };
      })
      .filter((item) => input.cursor === undefined || item.id < input.cursor)
      .sort((a, b) => (a.id < b.id ? 1 : -1));
    return { items: items.slice(0, input.limit) };
  },
});

export const audit = defineQuery({
  input: z.object({
    memberId: MemberId.exactOptional(),
    cursor: z.string().exactOptional(),
    limit: z.int().min(1).max(200),
  }),
  access: { callers: [] },
  run(ctx, input) {
    const eventId = ctx.room.eventId;
    return readLog(ctx.room, ctx)
      .filter((entry) => entry.audit !== undefined)
      .filter(
        (entry) =>
          input.memberId === undefined ||
          (entry.actor.kind === 'member' &&
            (entry.actor.memberId === input.memberId || entry.actor.approverId === input.memberId)),
      )
      .map((entry) => {
        const requestId: string = entry.requestId ?? entryId('req', eventId, entry);
        if (!isId('request', requestId)) throw new Error('A made-up request id is malformed');
        const { actor } = entry;
        return {
          id: AuditEntryId.parse(entryId('aud', eventId, entry)),
          at: entry.at,
          action: entry.audit?.action ?? entry.type,
          outcome: 'succeeded' as const,
          actor:
            actor.kind === 'member'
              ? { kind: 'member' as const, memberId: actor.memberId, identification: actor.identification }
              : actor,
          ...(actor.kind === 'member' && actor.approverId !== undefined ? { approverId: actor.approverId } : {}),
          ...(entry.audit?.target === undefined ? {} : { target: entry.audit.target }),
          ...(entry.audit?.reason === undefined ? {} : { reason: entry.audit.reason }),
          eventId,
          ...(actor.kind === 'member' && actor.deviceId !== undefined ? { deviceId: actor.deviceId } : {}),
          requestId,
        };
      })
      .filter((item) => input.cursor === undefined || item.id < input.cursor)
      .sort((a, b) => (a.id < b.id ? 1 : -1))
      .slice(0, input.limit);
  },
});
