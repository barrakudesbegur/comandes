import { useSyncExternalStore } from 'react';
import { z } from 'zod';

import { MemberId, StationId } from '@comandes/contract';
import type { EventId, MemberId as MemberIdValue, StationId as StationIdValue } from '@comandes/domain';

import { setActingMember } from '@/api';
import { readJson, storage, storageKeys, writeJson } from '@/platform/storage';

import { pruneStrikes, toggleStrike } from './strikes.ts';

/**
 * What the bar view remembers on this device, in its storage (checked with Zod on every read):
 * - the acting member of a shared device (domain.md › Who may do what): picked with one tap, sent with every change
 *   as `Comandes-Acting-Member`, kept across restarts until someone else picks their name or «Ningú» frees the device
 *   (nobody picked is a normal state: a change then asks «Qui ets?» first, acting-gate.ts);
 * - the station a personal tablet works at (a shared device's comes with its session);
 * - the lines struck through, per station.
 */

type Listener = () => void;

function createSignal() {
  const listeners = new Set<Listener>();
  return {
    subscribe: (listener: Listener): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (): void => {
      for (const listener of listeners) listener();
    },
  };
}

// The acting member ------------------------------------------------------------------------------------------------

const ActingSchema = z.object({
  memberId: MemberId,
  shortName: z.string().min(1).max(40),
  pickedAt: z.string(),
  // Absent in picks stored before the idle rule (idle.ts): `pickedAt` stands in.
  activeAt: z.string().exactOptional(),
});

export interface ActingMember {
  readonly memberId: MemberIdValue;
  readonly shortName: string;
  readonly pickedAt: string;
  /** When the tablet was last touched (or busy) with this member picked: idle.ts judges a cold start by it. */
  readonly activeAt?: string;
}

const actingSignal = createSignal();
const actingCache = new Map<EventId, ActingMember | null>();

function readActing(eventId: EventId): ActingMember | undefined {
  const cached = actingCache.get(eventId);
  if (cached !== undefined) return cached ?? undefined;
  const stored = readJson(storageKeys.barActing(eventId), ActingSchema);
  actingCache.set(eventId, stored ?? null);
  return stored;
}

/** Picks who is using the shared device: every change from now on goes in their name. */
export function pickActingMember(
  eventId: EventId,
  member: { readonly id: MemberIdValue; readonly shortName: string },
  now: Date = new Date(),
): ActingMember {
  const acting: ActingMember = { memberId: member.id, shortName: member.shortName, pickedAt: now.toISOString() };
  writeJson(storageKeys.barActing(eventId), acting);
  actingCache.set(eventId, acting);
  setActingMember(acting.memberId);
  actingSignal.emit();
  return acting;
}

/** The acting member now, outside React (a tap that needs one: acting-gate.ts). */
export function currentActingMember(eventId: EventId): ActingMember | undefined {
  return readActing(eventId);
}

/**
 * Notes when the tablet was last active with this pick (idle-watch.ts), so a cold start can tell how long it was left.
 * Quiet: nothing on screen changes.
 */
export function markActingActive(eventId: EventId, at: number): void {
  const acting = readActing(eventId);
  if (acting === undefined) return;
  const next: ActingMember = { ...acting, activeAt: new Date(at).toISOString() };
  writeJson(storageKeys.barActing(eventId), next);
  actingCache.set(eventId, next);
}

/**
 * Forgets the acting member: «Ningú» on the name picker, five minutes untouched (idle.ts), or the device stopped being
 * shared.
 */
export function clearActingMember(eventId: EventId): void {
  storage.remove(storageKeys.barActing(eventId));
  actingCache.set(eventId, null);
  setActingMember(undefined);
  actingSignal.emit();
}

/**
 * Puts the stored acting member back into the API client after a restart, on a shared device; on a personal one,
 * clears it (the session's member acts).
 */
export function restoreActingMember(eventId: EventId, shared: boolean): ActingMember | undefined {
  const acting = shared ? readActing(eventId) : undefined;
  setActingMember(acting?.memberId);
  return acting;
}

/** The acting member of a shared device at this event, or undefined when nobody picked their name yet (or no event). */
export function useActingMember(eventId: EventId | undefined): ActingMember | undefined {
  const read = (): ActingMember | undefined => (eventId === undefined ? undefined : readActing(eventId));
  return useSyncExternalStore(actingSignal.subscribe, read, read);
}

// The station of a personal tablet ---------------------------------------------------------------------------------

const stationSignal = createSignal();
const stationCache = new Map<EventId, StationIdValue | null>();

function readStation(eventId: EventId): StationIdValue | undefined {
  const cached = stationCache.get(eventId);
  if (cached !== undefined) return cached ?? undefined;
  const stored = readJson(storageKeys.barStation(eventId), StationId);
  stationCache.set(eventId, stored ?? null);
  return stored;
}

export function chooseStation(eventId: EventId, stationId: StationIdValue | undefined): void {
  if (stationId === undefined) storage.remove(storageKeys.barStation(eventId));
  else writeJson(storageKeys.barStation(eventId), stationId);
  stationCache.set(eventId, stationId ?? null);
  stationSignal.emit();
}

export function useChosenStation(eventId: EventId): StationIdValue | undefined {
  const read = (): StationIdValue | undefined => readStation(eventId);
  return useSyncExternalStore(stationSignal.subscribe, read, read);
}

// Struck lines -----------------------------------------------------------------------------------------------------

const StruckSchema = z.array(z.string().min(1).max(80)).max(1000);
const strikeSignal = createSignal();
const strikeCache = new Map<string, ReadonlySet<string>>();
const EMPTY: ReadonlySet<string> = new Set();

function readStruck(key: string): ReadonlySet<string> {
  const cached = strikeCache.get(key);
  if (cached !== undefined) return cached;
  const stored = readJson(key, StruckSchema);
  const set: ReadonlySet<string> = stored === undefined ? EMPTY : new Set(stored);
  strikeCache.set(key, set);
  return set;
}

function writeStruck(key: string, set: ReadonlySet<string>): void {
  strikeCache.set(key, set);
  if (set.size === 0) storage.remove(key);
  else writeJson(key, [...set]);
  strikeSignal.emit();
}

export interface Strikes {
  readonly struck: ReadonlySet<string>;
  readonly toggle: (lineKey: string) => void;
  /** Forgets the strikes of lines that left the queue. */
  readonly prune: (live: ReadonlySet<string>) => void;
}

export function useStrikes(eventId: EventId, stationId: StationIdValue | undefined): Strikes {
  const key = storageKeys.barStruck(eventId, stationId ?? 'none');
  const read = (): ReadonlySet<string> => readStruck(key);
  const struck = useSyncExternalStore(strikeSignal.subscribe, read, read);
  return {
    struck,
    toggle: (lineKey) => {
      writeStruck(key, toggleStrike(readStruck(key), lineKey));
    },
    prune: (live) => {
      const current = readStruck(key);
      const next = pruneStrikes(current, live);
      if (next !== current) writeStruck(key, next);
    },
  };
}
