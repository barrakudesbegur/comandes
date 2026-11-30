/**
 * The collaborators' mutations («Col·laboradors»), registered at startup (src/features/mutations.ts imports this file).
 * Each one changes the list on screen at once, rolls back if the API refuses, and carries its Idempotency-Key and, on
 * a shared device, the manager's one-use approval.
 *
 * They run in their own scope, one after another: a ± burst and an edit made after it reach the server in order.
 */
import { MutationObserver, type QueryClient } from '@tanstack/react-query';

import type { CollaboratorId, CollaboratorKind, EventId } from '@comandes/domain';

import {
  defineMutation,
  errorMessage,
  keys,
  newIdempotencyKey,
  queryClient,
  takeSnapshot,
  upsertCollaborator,
  type ApiError,
  type Collaborator,
} from '@/api';
import type { MutationVariables, QuerySnapshot } from '@/api/mutation-core';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui/toast-store';

import { backend } from '../data/backend.ts';
import { guarded, type Guard } from '../guard.tsx';
import { putCollaborator, newCollaborator, withChange, type CollaboratorChange } from './model.ts';
import { collaboratorStrings as s } from './strings.ts';

interface InEvent extends Guard {
  readonly eventId: EventId;
}

const SCOPE = 'collaborators';

async function changeList(
  client: QueryClient,
  eventId: EventId,
  change: (list: readonly Collaborator[]) => Collaborator[],
): Promise<QuerySnapshot> {
  const key = keys.event.collaborators(eventId);
  await client.cancelQueries({ queryKey: key });
  const snapshot = takeSnapshot(client, key);
  client.setQueryData<Collaborator[]>(key, (list) => (list === undefined ? undefined : change(list)));
  return snapshot;
}

/**
 * After a refusal the snapshot is back, but give-aways may have moved `used` meanwhile: read the list again. A version
 * conflict (another manager changed them since) or a name taken says so with the warning haptic.
 */
function refused(error: ApiError, eventId: EventId, conflictMessage: string): string | null {
  void queryClient.invalidateQueries({ queryKey: keys.event.collaborators(eventId) });
  if (error.is('versionConflict') || error.is('conflict')) {
    haptics.warning();
    toast.error(error.is('versionConflict') ? s.conflict : conflictMessage);
    return null;
  }
  return errorMessage(error);
}

// Adding one ---------------------------------------------------------------------------------------------------------

export interface CreateCollaboratorInput extends InEvent {
  /** The id it shows under until the server answers with its own. */
  readonly localId: CollaboratorId;
  readonly name: string;
  readonly kind: CollaboratorKind;
  readonly allowance?: number;
  readonly note?: string;
}

export const createCollaborator = defineMutation({
  key: ['manage', 'collaborators', 'create'],
  run: async (input: CreateCollaboratorInput, { idempotencyKey }) =>
    await backend.collaborators.create(
      {
        params: { eventId: input.eventId },
        body: {
          name: input.name,
          kind: input.kind,
          ...(input.allowance === undefined ? {} : { allowance: input.allowance }),
          ...(input.note === undefined ? {} : { note: input.note }),
        },
      },
      guarded(idempotencyKey, input),
    ),
  optimistic: (client, input) => {
    const created = newCollaborator(
      input.localId,
      {
        name: input.name,
        kind: input.kind,
        ...(input.allowance === undefined ? {} : { allowance: input.allowance }),
        ...(input.note === undefined ? {} : { note: input.note }),
      },
      new Date().toISOString(),
    );
    return changeList(client, input.eventId, (list) => putCollaborator(list, created));
  },
  onSuccess: (client, created, input) => {
    client.setQueryData<Collaborator[]>(keys.event.collaborators(input.eventId), (list) =>
      putCollaborator(
        (list ?? []).filter((candidate) => candidate.id !== input.localId),
        created,
      ),
    );
  },
  errorMessage: (error, input) => refused(error, input.eventId, s.nameTaken),
  scope: SCOPE,
});

// Changing one ---------------------------------------------------------------------------------------------------------

export interface UpdateCollaboratorInput extends InEvent {
  readonly collaboratorId: CollaboratorId;
  readonly change: CollaboratorChange;
  /**
   * The version the manager saw when editing in the sheet (`If-Match`): another manager's change since makes it
   * `versionConflict`. Left out for a ± burst, which sends the value reached.
   */
  readonly version?: number;
}

export const updateCollaborator = defineMutation({
  key: ['manage', 'collaborators', 'update'],
  run: async (input: UpdateCollaboratorInput, { idempotencyKey }) =>
    await backend.collaborators.update(
      { params: { eventId: input.eventId, collaboratorId: input.collaboratorId }, body: input.change },
      { ...guarded(idempotencyKey, input), ...(input.version === undefined ? {} : { ifMatch: input.version }) },
    ),
  optimistic: (client, input) => {
    const at = new Date().toISOString();
    return changeList(client, input.eventId, (list) =>
      list.map((candidate) =>
        candidate.id === input.collaboratorId ? withChange(candidate, input.change, at) : candidate,
      ),
    );
  },
  onSuccess: (client, collaborator, input) => {
    upsertCollaborator(client, input.eventId, collaborator);
  },
  errorMessage: (error, input) => refused(error, input.eventId, s.nameTaken),
  scope: SCOPE,
});

/**
 * Sends a ± burst from outside a component's render (the burst's timer, or the screen closing): the same registered
 * mutation, its defaults (optimistic copy, rollback, persistence) found by its key.
 */
export function sendAllowance(input: UpdateCollaboratorInput): void {
  const observer = new MutationObserver<
    Collaborator,
    ApiError,
    MutationVariables<UpdateCollaboratorInput>,
    QuerySnapshot | undefined
  >(queryClient, { mutationKey: updateCollaborator.key });
  // The definition's `onError` already rolled back and said so; nothing else waits for it.
  observer.mutate({ input, idempotencyKey: newIdempotencyKey() }).catch(() => undefined);
}

// Removing one ---------------------------------------------------------------------------------------------------------

export interface DeleteCollaboratorInput extends InEvent {
  readonly collaboratorId: CollaboratorId;
}

export const deleteCollaborator = defineMutation({
  key: ['manage', 'collaborators', 'delete'],
  run: async (input: DeleteCollaboratorInput, { idempotencyKey }) => {
    await backend.collaborators.delete(
      { params: { eventId: input.eventId, collaboratorId: input.collaboratorId } },
      guarded(idempotencyKey, input),
    );
    return null;
  },
  optimistic: (client, input) =>
    changeList(client, input.eventId, (list) => list.filter((candidate) => candidate.id !== input.collaboratorId)),
  errorMessage: (error, input) => refused(error, input.eventId, s.removeBlocked),
  scope: SCOPE,
});
