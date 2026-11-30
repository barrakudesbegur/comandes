import { etag, versionFromIfMatch } from '@comandes/contract';

import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { getMember } from '../../db/members.ts';
import { ApiProblem } from '../../http/problem.ts';
import { queryRoom } from '../../room/stub.ts';

/** The venue map (with its version as `ETag` / `If-Match`), the public tables, and assigned tables. */

export const listTables = os.venue.listTables.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'venue.listTables', {}, await roomCaller(ctx, eventId));
});

export const getMap = os.venue.getMap.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const map = await queryRoom(ctx.env, eventId, 'venue.getMap', {}, await roomCaller(ctx, eventId));
  return { headers: { etag: etag(map.version) }, body: map };
});

export const putMap = os.venue.putMap.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { value } = await runInRoom(
    ctx,
    eventId,
    'venue.putMap',
    { ifMatch: versionFromIfMatch(input.headers['if-match']), map: input.body },
    { approvalAction: 'venueMap.edit' },
  );
  return { headers: { etag: etag(value.version) }, body: value };
});

export const getAssignments = os.venue.getAssignments.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'venue.getAssignments', {}, await roomCaller(ctx, eventId));
});

/** The member must exist and be active; the room checks the tables and the manager's role. */
export const putAssignment = os.venue.putAssignment.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const member = await getMember(ctx.env.DB, input.body.memberId);
  if (member?.status !== 'active') throw new ApiProblem('notFound', {}, 'No such member.');
  const { value } = await runInRoom(ctx, eventId, 'venue.putAssignment', input.body, {
    approvalAction: 'assignments.edit',
  });
  return value;
});

export const VENUE_PROCEDURES = { listTables, getMap, putMap, getAssignments, putAssignment };
