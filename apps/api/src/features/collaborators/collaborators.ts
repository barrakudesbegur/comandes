import { z } from 'zod';

import { CollaboratorId as CollaboratorIdSchema, CollaboratorInput, CollaboratorPatch } from '@comandes/contract';
import { type CollaboratorId, sameCollaboratorName } from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import type { CollaboratorDoc, RoomState } from '../../room/state.ts';
import { collaboratorView, collaboratorViews, type CollaboratorView, usageOf } from './view.ts';

/**
 * Collaborators (domain.md › Collaborator): who helps make the event happen without being a member, such as the DJ,
 * the band, the stage crew or the town hall, with an optional allowance of free drinks. A give-away names one by id
 * (orders/create.ts, orders/commands.ts); what each one was given is counted from the orders (view.ts).
 *
 * Who may change them: adding one with a name and a kind is everyday work (`collaborator.add`), so the charge sheet
 * can add the DJ while giving them a drink; an allowance, any change and removing one need a manager
 * (`collaborator.edit`).
 *
 * Rows written: one per collaborator changed, plus the log row (and the idempotency row for a new one).
 */

type CollaboratorType = 'collaborator.created' | 'collaborator.updated';

function announce(
  ctx: CommandContext<unknown>,
  type: CollaboratorType,
  view: CollaboratorView,
  audit: { readonly action: string; readonly before?: unknown; readonly after?: unknown },
): void {
  ctx.emit({
    type,
    members: { type: 'collaborator.updated', collaborator: view },
    audit: { target: { kind: 'collaborator', id: view.id }, ...audit },
  });
}

function requireCollaborator(room: RoomState, id: CollaboratorId): CollaboratorDoc {
  const doc = room.collaborator(id);
  if (doc === undefined) throw new ApiProblem('notFound', {}, 'No such collaborator.');
  return doc;
}

function checkNameFree(room: RoomState, name: string, except?: CollaboratorId): void {
  const taken = [...room.collaborators().values()].some(
    (other) => other.id !== except && sameCollaboratorName(other.name, name),
  );
  if (taken) throw new ApiProblem('conflict', {}, 'Another collaborator has that name.');
}

/** What the audit log keeps of one. */
function audited(doc: CollaboratorDoc) {
  return { name: doc.name, kind: doc.kind, allowance: doc.allowance };
}

// Commands ---------------------------------------------------------------------------------------------------------

export const create = defineCommand({
  input: CollaboratorInput,
  access: {
    callers: ['member'],
    action: (input) => (input.allowance === undefined ? 'collaborator.add' : 'collaborator.edit'),
  },
  idempotent: true,
  run(ctx, input) {
    checkNameFree(ctx.room, input.name);
    const doc: CollaboratorDoc = {
      id: newId('collaborator'),
      name: input.name,
      kind: input.kind,
      ...(input.allowance === undefined ? {} : { allowance: input.allowance }),
      ...(input.note === undefined ? {} : { note: input.note }),
      version: 1,
      createdAt: ctx.now,
      updatedAt: ctx.now,
    };
    ctx.room.putCollaborator(doc);
    const view = collaboratorView(doc, new Map());
    announce(ctx, 'collaborator.created', view, {
      action: input.allowance === undefined ? 'collaborator.add' : 'collaborator.edit',
      after: audited(doc),
    });
    return view;
  },
});

/** Absolute values. The same values again change nothing and write nothing. */
export const update = defineCommand({
  input: z.object({ collaboratorId: CollaboratorIdSchema, ifMatch: z.int().exactOptional(), patch: CollaboratorPatch }),
  access: { callers: ['member'], action: 'collaborator.edit', target: (input) => input.collaboratorId },
  run(ctx, input) {
    const before = requireCollaborator(ctx.room, input.collaboratorId);
    const { patch } = input;
    const { allowance: _allowance, note: _note, ...base } = before;
    const allowance = patch.allowance === undefined ? before.allowance : (patch.allowance ?? undefined);
    const note = patch.note === undefined ? before.note : (patch.note ?? undefined);
    const next: CollaboratorDoc = {
      ...base,
      name: patch.name ?? before.name,
      kind: patch.kind ?? before.kind,
      ...(allowance === undefined ? {} : { allowance }),
      ...(note === undefined ? {} : { note }),
    };
    const usage = usageOf(ctx.room);
    if (
      next.name === before.name &&
      next.kind === before.kind &&
      next.allowance === before.allowance &&
      next.note === before.note
    ) {
      return collaboratorView(before, usage);
    }
    if (input.ifMatch !== undefined && input.ifMatch !== before.version) {
      throw new ApiProblem('versionConflict', { currentVersion: before.version });
    }
    if (next.name !== before.name) checkNameFree(ctx.room, next.name, before.id);
    const stored: CollaboratorDoc = { ...next, version: before.version + 1, updatedAt: ctx.now };
    ctx.room.putCollaborator(stored);
    const view = collaboratorView(stored, usage);
    announce(ctx, 'collaborator.updated', view, {
      action: 'collaborator.edit',
      before: audited(before),
      after: audited(stored),
    });
    return view;
  },
});

/** Only a collaborator nothing was given to, so the report keeps everyone who got something. */
export const remove = defineCommand({
  input: z.object({ collaboratorId: CollaboratorIdSchema }),
  access: { callers: ['member'], action: 'collaborator.edit', target: (input) => input.collaboratorId },
  run(ctx, input) {
    const doc = requireCollaborator(ctx.room, input.collaboratorId);
    if ((usageOf(ctx.room).get(doc.id)?.units ?? 0) > 0) {
      throw new ApiProblem('conflict', {}, 'This collaborator was given something: they stay on the list.');
    }
    ctx.room.removeCollaborator(doc.id);
    ctx.emit({
      type: 'collaborator.removed',
      members: { type: 'collaborator.removed', collaboratorId: doc.id },
      audit: { action: 'collaborator.edit', target: { kind: 'collaborator', id: doc.id }, before: audited(doc) },
    });
    return null;
  },
});

// Queries ----------------------------------------------------------------------------------------------------------

export const list = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return { items: collaboratorViews(ctx.room) };
  },
});

export const COLLABORATOR_COMMANDS = {
  'collaborators.create': create,
  'collaborators.update': update,
  'collaborators.delete': remove,
};

export const COLLABORATOR_QUERIES = { 'collaborators.list': list };
