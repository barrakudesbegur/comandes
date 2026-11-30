import { versionFromIfMatch } from '@comandes/contract';

import { roomCaller, runInRoom } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { queryRoom } from '../../room/stub.ts';

/**
 * Collaborators' procedures: each runs one room command, which authorizes against the room's own status. Adding one
 * with a name and a kind is everyday work; an allowance, a change or a removal is `collaborator.edit` (a manager, or a
 * manager's PIN approval on a shared device). Members who can work at the event read them.
 */

export const list = os.collaborators.list.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'collaborators.list', {}, await roomCaller(ctx, eventId));
});

export const create = os.collaborators.create.handler(async ({ context: ctx, input }) => {
  const { value } = await runInRoom(
    ctx,
    input.params.eventId,
    'collaborators.create',
    input.body,
    input.body.allowance === undefined ? {} : { approvalAction: 'collaborator.edit' },
  );
  return value;
});

export const update = os.collaborators.update.handler(async ({ context: ctx, input }) => {
  const { eventId, collaboratorId } = input.params;
  const header = input.headers['if-match'];
  const { value } = await runInRoom(
    ctx,
    eventId,
    'collaborators.update',
    { collaboratorId, ...(header === undefined ? {} : { ifMatch: versionFromIfMatch(header) }), patch: input.body },
    { approvalAction: 'collaborator.edit' },
  );
  return value;
});

export const remove = os.collaborators.delete.handler(async ({ context: ctx, input }) => {
  const { eventId, collaboratorId } = input.params;
  await runInRoom(ctx, eventId, 'collaborators.delete', { collaboratorId }, { approvalAction: 'collaborator.edit' });
});

export const COLLABORATOR_PROCEDURES = { list, create, update, delete: remove };
