import type { GiveAwayReason, OrderStatus } from './enums.ts';
import type { CollaboratorId, MemberId } from './ids.ts';
import { cents, type Cents } from './money.ts';
import type { Timestamp } from './order.ts';
import type { SelectionIssue } from './problems.ts';

/**
 * Collaborators (domain.md › Collaborator): who helps make an event happen without being a member, such as the DJ,
 * the band, the stage crew or the town hall. Managers keep a list per event, each with an optional allowance of free
 * drinks, and a give-away can name one (`reason: 'collaborator'`). What each one was given is worked out from the
 * event's orders whenever it's needed, so a give-away writes nothing besides its order.
 */

export const COLLABORATOR_KINDS = ['dj', 'band', 'crew', 'townHall', 'other'] as const;
export type CollaboratorKind = (typeof COLLABORATOR_KINDS)[number];

export const MAX_COLLABORATOR_NAME_LENGTH = 40;
export const MAX_COLLABORATOR_NOTE_LENGTH = 140;
/** The most free drinks an allowance can hold. */
export const MAX_ALLOWANCE = 999;

export interface Collaborator {
  readonly id: CollaboratorId;
  /** «DJ Pau», «Els Catarres», «Muntatge», «Ajuntament». Unique in the event, case aside. */
  readonly name: string;
  readonly kind: CollaboratorKind;
  /** How many free drinks (units) they may have. Absent: no limit. */
  readonly allowance?: number;
  readonly note?: string;
  readonly version: number;
  readonly createdAt: Timestamp;
  readonly updatedAt: Timestamp;
}

/** The «A qui?» choices, in the order the charge sheet shows them. `prize` and `invitation` aren't offered anymore. */
export const GIVE_AWAY_RECIPIENTS = [
  'collaborator',
  'member',
  'customer',
  'other',
] as const satisfies readonly GiveAwayReason[];
export type GiveAwayRecipient = (typeof GIVE_AWAY_RECIPIENTS)[number];

/** Who a give-away went to, as an input names it. */
export interface GiveAwayTarget {
  readonly reason: GiveAwayReason;
  readonly note?: string;
  /** Required with `collaborator`, and only then. */
  readonly collaboratorId?: CollaboratorId;
  /** Only with `member`: whose own drink it was. Optional, since earlier give-aways named nobody. */
  readonly recipientMemberId?: MemberId;
}

/**
 * What's wrong with a give-away's reason and recipient, if anything:
 * - `other` needs a note;
 * - `collaborator` needs a collaborator, and one the event has (when `exists` is given);
 * - a collaborator goes only with `collaborator`, a recipient member only with `member`.
 */
export function giveAwayIssue(
  giveAway: GiveAwayTarget,
  exists?: (id: CollaboratorId) => boolean,
):
  | Extract<
      SelectionIssue,
      | 'giveAwayNoteRequired'
      | 'giveAwayCollaboratorRequired'
      | 'giveAwayCollaboratorUnknown'
      | 'giveAwayRecipientMismatch'
    >
  | undefined {
  const { reason, collaboratorId, recipientMemberId } = giveAway;
  if (reason === 'other' && (giveAway.note?.trim() ?? '') === '') return 'giveAwayNoteRequired';
  if (collaboratorId !== undefined && reason !== 'collaborator') return 'giveAwayRecipientMismatch';
  if (recipientMemberId !== undefined && reason !== 'member') return 'giveAwayRecipientMismatch';
  if (reason !== 'collaborator') return undefined;
  if (collaboratorId === undefined) return 'giveAwayCollaboratorRequired';
  if (exists !== undefined && !exists(collaboratorId)) return 'giveAwayCollaboratorUnknown';
  return undefined;
}

// What each collaborator was given ---------------------------------------------------------------------------------

/** An order as the usage count reads it. */
export interface UsageOrder {
  readonly status: OrderStatus;
  readonly lines: readonly {
    readonly quantity: number;
    readonly totalCents: number;
    readonly removed?: unknown;
    readonly giveAway?: { readonly reason: GiveAwayReason; readonly collaboratorId?: CollaboratorId };
  }[];
}

export interface CollaboratorUse {
  /** Units given away to them. */
  readonly units: number;
  /** Those units at the menu price they were ordered at. */
  readonly valueCents: Cents;
}

/** Orders whose give-aways were handed over, or will be: placed, ready or handed over. */
const GIVING_STATUSES: ReadonlySet<OrderStatus> = new Set(['placed', 'ready', 'handedOver']);

/**
 * Units and value given away to each collaborator: the give-away lines naming them, on orders that were placed and not
 * cancelled, leaving out removed lines. A collaborator nothing was given to isn't in the map.
 */
export function collaboratorUsage(orders: Iterable<UsageOrder>): Map<CollaboratorId, CollaboratorUse> {
  const usage = new Map<CollaboratorId, { units: number; valueCents: number }>();
  for (const order of orders) {
    if (!GIVING_STATUSES.has(order.status)) continue;
    for (const line of order.lines) {
      const id = line.giveAway?.collaboratorId;
      if (id === undefined || line.removed !== undefined) continue;
      const row = usage.get(id) ?? { units: 0, valueCents: 0 };
      row.units += line.quantity;
      row.valueCents += line.totalCents;
      usage.set(id, row);
    }
  }
  return new Map([...usage].map(([id, row]) => [id, { units: row.units, valueCents: cents(row.valueCents) }]));
}

/** The collaborators whose usage differs between two versions of one order (either may be missing). */
export function collaboratorsTouched(before: UsageOrder | undefined, after: UsageOrder | undefined): CollaboratorId[] {
  const was = collaboratorUsage(before === undefined ? [] : [before]);
  const now = collaboratorUsage(after === undefined ? [] : [after]);
  const ids = new Set([...was.keys(), ...now.keys()]);
  return [...ids].filter((id) => was.get(id)?.units !== now.get(id)?.units);
}

// Allowances -------------------------------------------------------------------------------------------------------

export interface AllowanceState {
  /** Free drinks left, never below 0. Absent without an allowance. */
  readonly left?: number;
  /** Units given past the allowance. */
  readonly over: number;
  /** Nothing left: the next give-away goes past it. False without an allowance. */
  readonly usedUp: boolean;
}

/** Where a collaborator stands: «Queden 3», «Esgotada», or past it. */
export function allowanceState(allowance: number | undefined, used: number): AllowanceState {
  if (allowance === undefined) return { over: 0, usedUp: false };
  return { left: Math.max(0, allowance - used), over: Math.max(0, used - allowance), usedUp: used >= allowance };
}

/**
 * What giving `adding` more units does to an allowance. It's a warning, never a refusal: the bar can always give,
 * and the report shows who went past.
 * - `unlimited`: no allowance;
 * - `within`: it fits, with `leftAfter` still free;
 * - `over`: it goes past by `overBy` units.
 */
export type AllowanceCheck =
  | { readonly kind: 'unlimited' }
  | { readonly kind: 'within'; readonly leftAfter: number }
  | { readonly kind: 'over'; readonly overBy: number };

export function checkAllowance(allowance: number | undefined, used: number, adding: number): AllowanceCheck {
  if (allowance === undefined) return { kind: 'unlimited' };
  const after = used + adding;
  return after <= allowance
    ? { kind: 'within', leftAfter: allowance - after }
    : { kind: 'over', overBy: after - Math.max(allowance, used) };
}

/** A ± on an allowance: never below 0 nor above the maximum. */
export function adjustedAllowance(allowance: number, delta: number): number {
  return Math.min(MAX_ALLOWANCE, Math.max(0, allowance + delta));
}

/** Two names are the same collaborator when they match with case and accents aside («dj pau» is «DJ Pau»). */
export function sameCollaboratorName(a: string, b: string): boolean {
  return a.trim().localeCompare(b.trim(), 'ca', { sensitivity: 'base' }) === 0;
}
