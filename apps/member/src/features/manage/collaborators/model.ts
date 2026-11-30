import {
  adjustedAllowance,
  allowanceState,
  MAX_ALLOWANCE,
  sameCollaboratorName,
  type CollaboratorId,
  type CollaboratorKind,
} from '@comandes/domain';

import type { Collaborator } from '@/api';

import { collaboratorStrings as s } from './strings.ts';

/**
 * The «Col·laboradors» screen's rules, free of React Native (unit tested in test/manage-collaborators.test.ts): how
 * an allowance reads, how a change looks before the server answers, and how a burst of ± taps becomes one change.
 */

// How an allowance reads ---------------------------------------------------------------------------------------------

export type AllowanceTone = 'ok' | 'warn' | 'bad' | 'neutral';

export interface AllowanceLabel {
  /** «Queden 3», «Esgotades», «2 de més», «Sense límit». */
  readonly text: string;
  readonly tone: AllowanceTone;
}

/**
 * What a collaborator has left, in a few words: free drinks left (warn at the last one), used up, or past it (by
 * how many). The bar can always give more: past the allowance is a warning, never a refusal.
 */
export function allowanceLabel(allowance: number | undefined, used: number): AllowanceLabel {
  const state = allowanceState(allowance, used);
  if (state.left === undefined) return { text: s.noLimit, tone: 'neutral' };
  if (state.over > 0) return { text: s.over(state.over), tone: 'bad' };
  if (state.usedUp) return { text: s.usedUp, tone: 'warn' };
  return { text: s.left(state.left), tone: state.left === 1 ? 'warn' : 'ok' };
}

// Changes before the server answers ----------------------------------------------------------------------------------

/** The patch a sheet or a ± sends: absolute values, `null` clears. */
export interface CollaboratorChange {
  readonly name?: string;
  readonly kind?: CollaboratorKind;
  readonly allowance?: number | null;
  readonly note?: string | null;
}

/**
 * A collaborator with a change applied, as the server will make it: its `version` goes up by one, so a give-away
 * announced meanwhile (same version, new `used`) doesn't undo the change on screen (live-apply.ts ›
 * `mergeCollaborator`). The same values again change nothing.
 */
export function withChange(collaborator: Collaborator, change: CollaboratorChange, at: string): Collaborator {
  const { allowance: _allowance, note: _note, ...rest } = collaborator;
  const allowance = change.allowance === undefined ? collaborator.allowance : (change.allowance ?? undefined);
  const note = change.note === undefined ? collaborator.note : (change.note ?? undefined);
  const next: Collaborator = {
    ...rest,
    name: change.name ?? collaborator.name,
    kind: change.kind ?? collaborator.kind,
    ...(allowance === undefined ? {} : { allowance }),
    ...(note === undefined ? {} : { note }),
  };
  const same =
    next.name === collaborator.name &&
    next.kind === collaborator.kind &&
    next.allowance === collaborator.allowance &&
    next.note === collaborator.note;
  return same ? collaborator : { ...next, version: collaborator.version + 1, updatedAt: at };
}

/** Only what differs from the collaborator now: what an edit sheet sends. Empty when nothing changed. */
export function changeFrom(collaborator: Collaborator, wanted: CollaboratorChange): CollaboratorChange {
  const nextAllowance = wanted.allowance === undefined ? collaborator.allowance : (wanted.allowance ?? undefined);
  const nextNote = wanted.note === undefined ? collaborator.note : (wanted.note ?? undefined);
  return {
    ...(wanted.name === undefined || wanted.name === collaborator.name ? {} : { name: wanted.name }),
    ...(wanted.kind === undefined || wanted.kind === collaborator.kind ? {} : { kind: wanted.kind }),
    ...(nextAllowance === collaborator.allowance ? {} : { allowance: nextAllowance ?? null }),
    ...(nextNote === collaborator.note ? {} : { note: nextNote ?? null }),
  };
}

export function isEmptyChange(change: CollaboratorChange): boolean {
  return Object.keys(change).length === 0;
}

/** A new collaborator as the server will make it, until it answers. Nothing given yet. */
export function newCollaborator(
  id: CollaboratorId,
  input: {
    readonly name: string;
    readonly kind: CollaboratorKind;
    readonly allowance?: number;
    readonly note?: string;
  },
  at: string,
): Collaborator {
  return {
    id,
    name: input.name,
    kind: input.kind,
    ...(input.allowance === undefined ? {} : { allowance: input.allowance }),
    ...(input.note === undefined ? {} : { note: input.note }),
    used: 0,
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
}

/** The list with one collaborator replaced (or added), by name as the API sorts it. */
export function putCollaborator(list: readonly Collaborator[], collaborator: Collaborator): Collaborator[] {
  const next = [...list.filter((candidate) => candidate.id !== collaborator.id), collaborator];
  next.sort((a, b) => a.name.localeCompare(b.name, 'ca'));
  return next;
}

/** Whether another collaborator already has that name, with case and accents aside (as the API checks). */
export function nameTaken(list: readonly Collaborator[], name: string, except?: CollaboratorId): boolean {
  const trimmed = name.trim();
  return list.some((other) => other.id !== except && sameCollaboratorName(other.name, trimmed));
}

/** Only a collaborator nothing was given to can leave the list (the API answers `conflict` otherwise). */
export function canRemove(collaborator: Collaborator): boolean {
  return collaborator.used === 0;
}

// The allowance field ------------------------------------------------------------------------------------------------

/** What the allowance field holds: digits only, 0 to the maximum. Empty or anything else: undefined. */
export function parseAllowance(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/u.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return value <= MAX_ALLOWANCE ? value : undefined;
}

// A burst of ± taps --------------------------------------------------------------------------------------------------

/**
 * Taps on one collaborator's allowance not in the cache yet. Allowances are sent absolute (`PATCH { allowance }`), so a
 * burst is the last value reached:
 * - `target`: where the taps not handed over yet got to;
 * - `sending`: the value handed over to be sent. While its PIN is asked (`guarding`) it always shows; once sent it
 *   shows until the cache moves past `fromVersion` (the change's optimistic copy, or anything newer, has it then).
 */
export interface PendingAllowance {
  readonly target?: number;
  readonly sending?:
    | { readonly phase: 'guarding'; readonly value: number }
    | { readonly phase: 'sent'; readonly value: number; readonly fromVersion: number };
}

/** The allowance the screen shows: the taps' target, else the value being sent, else the cached one. */
export function shownAllowance(collaborator: Collaborator, pending: PendingAllowance | undefined): number | undefined {
  if (pending?.target !== undefined) return pending.target;
  const sending = pending?.sending;
  if (sending === undefined) return collaborator.allowance;
  if (sending.phase === 'guarding' || sending.fromVersion === collaborator.version) return sending.value;
  return collaborator.allowance;
}

/** How long after the last tap a burst is sent: a run of taps is one change, so a shared tablet asks one PIN. */
export const BURST_IDLE_MS = 1000;

/**
 * Gathers ± taps per collaborator and hands each burst over once taps stop for `idleMs`: one PATCH with the value
 * reached, one Idempotency-Key, and on a shared tablet one PIN. The screen shows `shownAllowance` meanwhile.
 *
 *     const burst = new AllowanceBurst({ onFlush: (id, allowance) => void send(id, allowance) });
 *     burst.tap(id, +1, shown);        // the allowance shown before the tap
 *     // …1 s later: onFlush(id, 5); then burst.sent(id, version) or burst.dropSending(id)
 *     burst.prune(list);               // whenever the cached list changes
 */
export class AllowanceBurst {
  private readonly idleMs: number;
  private readonly onFlush: (collaboratorId: CollaboratorId, allowance: number) => void;
  private readonly pending = new Map<CollaboratorId, PendingAllowance>();
  private readonly handles = new Map<CollaboratorId, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<() => void>();
  private snapshot: ReadonlyMap<CollaboratorId, PendingAllowance> = new Map();

  constructor(options: {
    readonly onFlush: (collaboratorId: CollaboratorId, allowance: number) => void;
    readonly idleMs?: number;
  }) {
    this.onFlush = options.onFlush;
    this.idleMs = options.idleMs ?? BURST_IDLE_MS;
  }

  /**
   * One tap of `step` (+1 or −1) on an allowance showing `shown` now. Returns the allowance it shows after, or
   * undefined when the tap changed nothing (already 0, or at the maximum).
   */
  tap(collaboratorId: CollaboratorId, step: number, shown: number): number | undefined {
    const next = adjustedAllowance(shown, step);
    if (next === shown) return undefined;
    const current = this.pending.get(collaboratorId);
    this.set(collaboratorId, { ...current, target: next });
    this.arm(collaboratorId);
    return next;
  }

  pendingFor(collaboratorId: CollaboratorId): PendingAllowance | undefined {
    return this.snapshot.get(collaboratorId);
  }

  /** The taps on every collaborator, as a stable value for `useSyncExternalStore`. */
  readonly read = (): ReadonlyMap<CollaboratorId, PendingAllowance> => this.snapshot;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Hands a collaborator's taps over now (or everyone's): leaving the screen, or opening the edit sheet. */
  flush(collaboratorId?: CollaboratorId): void {
    const ids = collaboratorId === undefined ? [...this.pending.keys()] : [collaboratorId];
    for (const id of ids) this.handOver(id);
  }

  /** The handed-over value went out as a change made on the collaborator at `fromVersion`. */
  sent(collaboratorId: CollaboratorId, fromVersion: number): void {
    const current = this.pending.get(collaboratorId);
    if (current?.sending?.phase !== 'guarding') return;
    this.set(collaboratorId, {
      ...(current.target === undefined ? {} : { target: current.target }),
      sending: { phase: 'sent', value: current.sending.value, fromVersion },
    });
    if (current.target !== undefined) this.arm(collaboratorId);
  }

  /** The handed-over value won't be sent (no PIN): the allowance goes back, unless more taps came since. */
  dropSending(collaboratorId: CollaboratorId): void {
    const current = this.pending.get(collaboratorId);
    if (current === undefined) return;
    this.set(collaboratorId, current.target === undefined ? undefined : { target: current.target });
    if (current.target !== undefined) this.arm(collaboratorId);
  }

  /**
   * Forgets sent values the cache has moved past (or whose collaborator is gone), so a rollback later shows the cache
   * as it is. Call it whenever the cached list changes.
   */
  prune(list: readonly Collaborator[]): void {
    const versions = new Map(list.map((collaborator) => [collaborator.id, collaborator.version]));
    for (const [id, current] of this.pending) {
      const sending = current.sending;
      if (sending?.phase !== 'sent' || versions.get(id) === sending.fromVersion) continue;
      this.set(id, current.target === undefined ? undefined : { target: current.target });
    }
  }

  /** Stops the timers. Taps not handed over are lost: call `flush()` first to keep them. */
  dispose(): void {
    for (const handle of this.handles.values()) clearTimeout(handle);
    this.handles.clear();
  }

  private handOver(collaboratorId: CollaboratorId): void {
    this.disarm(collaboratorId);
    const current = this.pending.get(collaboratorId);
    if (current?.target === undefined) return;
    // One change at a time per collaborator: while the last one's PIN is asked, taps keep collecting.
    if (current.sending?.phase === 'guarding') return;
    this.set(collaboratorId, { sending: { phase: 'guarding', value: current.target } });
    this.onFlush(collaboratorId, current.target);
  }

  private arm(collaboratorId: CollaboratorId): void {
    this.disarm(collaboratorId);
    this.handles.set(
      collaboratorId,
      setTimeout(() => {
        this.handles.delete(collaboratorId);
        this.handOver(collaboratorId);
      }, this.idleMs),
    );
  }

  private disarm(collaboratorId: CollaboratorId): void {
    const handle = this.handles.get(collaboratorId);
    if (handle === undefined) return;
    clearTimeout(handle);
    this.handles.delete(collaboratorId);
  }

  private set(collaboratorId: CollaboratorId, value: PendingAllowance | undefined): void {
    if (value === undefined) this.pending.delete(collaboratorId);
    else this.pending.set(collaboratorId, value);
    this.snapshot = new Map(this.pending);
    for (const listener of this.listeners) listener();
  }
}
