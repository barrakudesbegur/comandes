import {
  allowanceState,
  checkAllowance,
  sameCollaboratorName,
  type CollaboratorId,
  type CollaboratorKind,
  type GiveAwayInput,
  type GiveAwayRecipient,
  type MemberId,
} from '@comandes/domain';

import type { Collaborator } from '@/api/types';

import { s } from '../strings.ts';

/**
 * «Invitació» › «A qui?» (domain.md › Collaborator): who a give-away goes to. Pure, so the charge sheet only draws
 * it; unit tested in test/selling-give-away.test.ts.
 *
 * - **Col·laborador**: one of the event's collaborators, or a new one added right here («+ Nou»: a name and a kind).
 *   An allowance shows «Queden N», and going past it warns without stopping anything.
 * - **Membre**: a member's own drink, picked from the roster (me first).
 * - **Client**: a compensation (a mistake, a wait), with an optional note.
 * - **Altres**: a short note says why.
 */
export interface GiveAwayDraft {
  readonly to?: GiveAwayRecipient;
  readonly collaboratorId?: CollaboratorId;
  /** «+ Nou» is open: the collaborator to add with the give-away. */
  readonly adding?: { readonly name: string; readonly kind: CollaboratorKind };
  readonly memberId?: MemberId;
  readonly note: string;
}

export type GiveAwayEvent =
  /** `memberId`: who «Membre» starts on (me, or the acting member on a tablet). */
  | { readonly type: 'giveAwayTo'; readonly to: GiveAwayRecipient; readonly memberId?: MemberId }
  | { readonly type: 'giveAwayCollaborator'; readonly collaboratorId: CollaboratorId }
  | { readonly type: 'giveAwayAdd' }
  | { readonly type: 'giveAwayAddName'; readonly name: string }
  | { readonly type: 'giveAwayAddKind'; readonly kind: CollaboratorKind }
  | { readonly type: 'giveAwayMember'; readonly memberId: MemberId }
  | { readonly type: 'giveAwayNote'; readonly note: string };

export const EMPTY_GIVE_AWAY: GiveAwayDraft = { note: '' };

export const MAX_GIVE_AWAY_NOTE = 200;

/** The «+ Nou» kind picked first: most collaborators added at the bar are crew or musicians. */
const NEW_KIND: CollaboratorKind = 'other';

export function giveAwayReducer(draft: GiveAwayDraft, event: GiveAwayEvent): GiveAwayDraft {
  switch (event.type) {
    case 'giveAwayTo': {
      if (draft.to === event.to) return draft;
      const { collaboratorId: _c, adding: _a, memberId: _m, to: _t, ...rest } = draft;
      if (event.to === 'member' && event.memberId !== undefined) {
        return { ...rest, to: event.to, memberId: event.memberId };
      }
      return { ...rest, to: event.to };
    }
    case 'giveAwayCollaborator': {
      const { adding: _adding, ...rest } = draft;
      return { ...rest, to: 'collaborator', collaboratorId: event.collaboratorId };
    }
    case 'giveAwayAdd': {
      const { collaboratorId: _collaboratorId, ...rest } = draft;
      return { ...rest, to: 'collaborator', adding: draft.adding ?? { name: '', kind: NEW_KIND } };
    }
    case 'giveAwayAddName':
      return draft.adding === undefined ? draft : { ...draft, adding: { ...draft.adding, name: event.name } };
    case 'giveAwayAddKind':
      return draft.adding === undefined ? draft : { ...draft, adding: { ...draft.adding, kind: event.kind } };
    case 'giveAwayMember':
      return { ...draft, to: 'member', memberId: event.memberId };
    case 'giveAwayNote':
      return { ...draft, note: event.note.slice(0, MAX_GIVE_AWAY_NOTE) };
  }
}

/** What «Invitar» sends: the give-away, and a collaborator to add first when «+ Nou» is open. */
export interface GiveAwayChoice {
  readonly giveAway: GiveAwayInput;
  readonly newCollaborator?: { readonly name: string; readonly kind: CollaboratorKind };
}

/**
 * The give-away once «A qui?» is answered, or undefined while it isn't: a collaborator picked or named, a member
 * picked, a customer, or a note for «Altres». A new collaborator whose name is already on the list is that one.
 */
export function giveAwayChoice(
  draft: GiveAwayDraft,
  collaborators: readonly Collaborator[] = [],
): GiveAwayChoice | undefined {
  const note = draft.note.trim();
  const withNote = note === '' ? {} : { note };
  switch (draft.to) {
    case 'collaborator': {
      if (draft.adding !== undefined) {
        const name = draft.adding.name.trim();
        if (name === '') return undefined;
        const existing = collaborators.find((candidate) => sameCollaboratorName(candidate.name, name));
        if (existing !== undefined) {
          return { giveAway: { reason: 'collaborator', collaboratorId: existing.id, ...withNote } };
        }
        return {
          giveAway: { reason: 'collaborator', ...withNote },
          newCollaborator: { name, kind: draft.adding.kind },
        };
      }
      if (draft.collaboratorId === undefined) return undefined;
      return { giveAway: { reason: 'collaborator', collaboratorId: draft.collaboratorId, ...withNote } };
    }
    case 'member':
      if (draft.memberId === undefined) return undefined;
      return { giveAway: { reason: 'member', recipientMemberId: draft.memberId, ...withNote } };
    case 'customer':
      return { giveAway: { reason: 'customer', ...withNote } };
    case 'other':
      return note === '' ? undefined : { giveAway: { reason: 'other', note } };
    default:
      return undefined;
  }
}

// What a collaborator's row says ---------------------------------------------------------------------------------

export interface AllowanceLine {
  readonly text: string;
  readonly tone: 'secondary' | 'warn';
}

/** «Queden 3», «Sense límit», «No en queden», «2 de més». */
export function allowanceLine(collaborator: Pick<Collaborator, 'allowance' | 'used'>): AllowanceLine {
  const state = allowanceState(collaborator.allowance, collaborator.used);
  if (state.left === undefined) return { text: s.giveAway.unlimited, tone: 'secondary' };
  if (state.over > 0) return { text: s.giveAway.over(state.over), tone: 'warn' };
  if (state.usedUp) return { text: s.giveAway.usedUp, tone: 'warn' };
  return { text: s.giveAway.left(state.left), tone: 'secondary' };
}

/**
 * The warning under «Invitar» when giving `units` more goes past the picked collaborator's allowance: it never stops
 * the give-away, it only says so (with the warning haptic when picked).
 */
export function allowanceWarning(
  collaborator: Pick<Collaborator, 'allowance' | 'used' | 'name'> | undefined,
  units: number,
): string | undefined {
  if (collaborator === undefined) return undefined;
  const check = checkAllowance(collaborator.allowance, collaborator.used, units);
  if (check.kind !== 'over') return undefined;
  return collaborator.allowance !== undefined && collaborator.used >= collaborator.allowance
    ? s.giveAway.alreadyUsedUp(collaborator.name, collaborator.allowance)
    : s.giveAway.goesOver(collaborator.name, check.overBy);
}

/** The collaborator a draft points at, as the list has it now. */
export function pickedCollaborator(
  draft: GiveAwayDraft,
  collaborators: readonly Collaborator[],
): Collaborator | undefined {
  return draft.collaboratorId === undefined
    ? undefined
    : collaborators.find((candidate) => candidate.id === draft.collaboratorId);
}

/** Who it went to, for «Fet!»: «DJ Pau», «Membre: Laia», «Client», or the note. */
export function givenToLabel(
  choice: GiveAwayChoice,
  names: { readonly collaborator?: string; readonly member?: string },
): string {
  const { giveAway } = choice;
  switch (giveAway.reason) {
    case 'collaborator':
      return choice.newCollaborator?.name ?? names.collaborator ?? s.giveAway.to.collaborator;
    case 'member':
      return names.member === undefined ? s.giveAway.to.member : s.giveAway.memberDetail(names.member);
    case 'customer':
      return s.giveAway.to.customer;
    default:
      return giveAway.note ?? s.giveAway.to.other;
  }
}
