import { collaboratorsTouched, type CollaboratorUse, collaboratorUsage, type UsageOrder } from '@comandes/domain';

import type { CommandContext } from '../../room/framework.ts';
import type { CollaboratorDoc, RoomState } from '../../room/state.ts';
import { type CollaboratorView, memberViews } from '../../room/views.ts';
import { orders } from '../orders/store.ts';

/**
 * How collaborators are shown: the stored one plus what they were given (`used`), counted from the orders the room
 * keeps in memory (domain › collaboratorUsage). Nothing is stored per give-away, so an order that gives a drink to the
 * DJ writes only its own row; members hear about it in the same log row, as `collaborator.updated`.
 */

export type { CollaboratorView };

/** Units and value given away to each collaborator, over every order of the event. */
export function usageOf(room: RoomState): Map<CollaboratorDoc['id'], CollaboratorUse> {
  return collaboratorUsage(orders(room).values());
}

export function collaboratorView(
  doc: CollaboratorDoc,
  usage: ReadonlyMap<CollaboratorDoc['id'], CollaboratorUse>,
): CollaboratorView {
  return { ...doc, used: usage.get(doc.id)?.units ?? 0 };
}

/** The event's collaborators, by name, with what they were given. */
export function collaboratorViews(room: RoomState): CollaboratorView[] {
  const usage = usageOf(room);
  return [...room.collaborators().values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'ca'))
    .map((doc) => collaboratorView(doc, usage));
}

/**
 * After an order changed: tells members about each collaborator whose count it moved (a give-away to the DJ, the
 * order cancelled, the line removed). In the order's own log row, so it costs no row.
 */
export function emitCollaboratorUse(
  ctx: CommandContext<unknown>,
  before: UsageOrder | undefined,
  after: UsageOrder | undefined,
): void {
  const touched = collaboratorsTouched(before, after);
  if (touched.length === 0) return;
  const usage = usageOf(ctx.room);
  for (const id of touched) {
    const doc = ctx.room.collaborator(id);
    if (doc === undefined) continue;
    ctx.emit({
      type: 'collaborator.updated',
      members: { type: 'collaborator.updated', collaborator: collaboratorView(doc, usage) },
    });
  }
}

memberViews.collaborators = collaboratorViews;
