import { z } from 'zod';

import { canWorkAt, type EventId, isToken, parseId } from '@comandes/domain';

import type { Caller } from '../auth/caller.ts';
import { hashToken } from '../auth/crypto.ts';
import { type DeviceRecord, type StreamKind, streamTicket } from '../db/devices.ts';
import { getEvent } from '../db/events.ts';
import { type MemberRecord, memberAccess } from '../db/members.ts';
import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import { type StreamSubject, SUBJECT_HEADER } from '../room/event-room.ts';
import { roomFor } from '../room/stub.ts';

/**
 * The live channels, served straight from the event's room (not through oRPC, so the room's streaming response and
 * its WebSocket pass through untouched):
 * - `GET /v1/events/{eventId}/stream`: the public SSE stream. Anyone may listen.
 * - `GET /v1/events/{eventId}/customers/me/stream`: a customer's SSE stream (customer token, or `?ticket=`), or a
 *   pay token's, with just its one order.
 * - `GET /v1/events/{eventId}/live`: the member WebSocket (session, or `?ticket=`).
 * `Last-Event-ID` or `?lastEventId=` resumes from a seq.
 */

const TicketSubject = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('member'), memberId: z.string(), sessionId: z.string(), deviceId: z.string() }),
  z.object({ kind: z.literal('customer'), tokenHash: z.string() }),
  z.object({ kind: z.literal('pay'), tokenHash: z.string() }),
]);

async function ticketSubject(
  db: D1Database,
  config: Config,
  url: URL,
  eventId: EventId,
  stream: StreamKind,
): Promise<z.output<typeof TicketSubject> | undefined> {
  const value = url.searchParams.get('ticket');
  if (value === null) return undefined;
  if (!isToken('streamTicket', value)) throw new ApiProblem('unauthorized', {}, 'Not a stream ticket.');
  const ticket = await streamTicket(db, await hashToken(config.sessionPepper, value), new Date().toISOString());
  if (ticket?.eventId !== eventId || ticket.stream !== stream) {
    throw new ApiProblem('unauthorized', {}, 'The ticket has expired or is for another stream. Get a new one.');
  }
  const subject = TicketSubject.safeParse(ticket.subject);
  if (!subject.success) throw new ApiProblem('unauthorized');
  return subject.data;
}

function forward(
  env: Env,
  eventId: EventId,
  request: Request,
  path: string,
  subject: StreamSubject,
  websocket: boolean,
): Promise<Response> {
  const url = new URL(request.url);
  const target = new URL(`https://room${path}`);
  const lastEventId = request.headers.get('last-event-id') ?? url.searchParams.get('lastEventId');
  if (lastEventId !== null) target.searchParams.set('lastEventId', lastEventId);
  const headers = new Headers({ [SUBJECT_HEADER]: JSON.stringify(subject) });
  if (websocket) headers.set('upgrade', 'websocket');
  return roomFor(env, eventId).fetch(new Request(target, { headers, signal: request.signal }));
}

/**
 * The live channel is for members who can work at the event (or admins), as REST is: a shared device only at its own
 * event, a personal one only for a member who may work there (domain › canWorkAt).
 */
export async function requireWorksAt(
  db: D1Database,
  device: Pick<DeviceRecord, 'kind' | 'eventId'>,
  account: MemberRecord,
  eventId: EventId,
): Promise<void> {
  if (device.kind === 'shared') {
    if (device.eventId !== eventId) throw new ApiProblem('forbidden');
    return;
  }
  if (!canWorkAt(await memberAccess(db, account), eventId)) {
    throw new ApiProblem('forbidden', {}, 'This member can’t work at this event.');
  }
}

export async function openStream(
  env: Env,
  config: Config,
  request: Request,
  caller: Caller,
  rawEventId: string,
  which: 'public' | 'customer' | 'live',
): Promise<Response> {
  const eventId = parseId('event', rawEventId);
  if (eventId === undefined || (await getEvent(env.DB, eventId)) === undefined) throw new ApiProblem('notFound');
  const url = new URL(request.url);
  switch (which) {
    case 'public':
      return forward(env, eventId, request, '/stream/public', { kind: 'public' }, false);
    case 'customer': {
      // A customer token streams that customer's orders; a pay token just its one order.
      const fromTicket = await ticketSubject(env.DB, config, url, eventId, 'customerOrders');
      const { credential } = caller;
      let subject: StreamSubject | undefined;
      if (fromTicket?.kind === 'customer' || fromTicket?.kind === 'pay') subject = fromTicket;
      else if (credential.kind === 'customer') subject = { kind: 'customer', tokenHash: credential.tokenHash };
      else if (credential.kind === 'pay') subject = { kind: 'pay', tokenHash: credential.tokenHash };
      if (subject === undefined) {
        throw new ApiProblem('unauthorized', {}, 'A customer token, a pay token or a ticket is needed.');
      }
      return forward(env, eventId, request, '/stream/customer', subject, false);
    }
    case 'live': {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        throw new ApiProblem('validation', { issues: [{ path: ['upgrade'], message: 'Open it as a WebSocket' }] });
      }
      const fromTicket = await ticketSubject(env.DB, config, url, eventId, 'live');
      let subject: StreamSubject | undefined;
      if (fromTicket?.kind === 'member') subject = fromTicket;
      else if (caller.credential.kind === 'session') {
        const { device, session, account } = caller.credential;
        await requireWorksAt(env.DB, device, account, eventId);
        subject = { kind: 'member', memberId: account.id, sessionId: session.id, deviceId: device.id };
      }
      if (subject === undefined) throw new ApiProblem('unauthorized', {}, 'A member session or a ticket is needed.');
      return forward(env, eventId, request, '/live', subject, true);
    }
  }
}
