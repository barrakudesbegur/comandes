import { getRandomBytes } from 'expo-crypto';

import { createIdFactory, newTableId, type EventId } from '@comandes/domain';

import type { VenueMap } from '../data/types.ts';
import type { Draft, History, NewIds } from './geometry.ts';

/**
 * The map being edited, kept per event while the app runs, so leaving the builder (to check the menu, say) and
 * coming back keeps unsaved changes. Saving or discarding forgets it.
 */
export interface MapDraft {
  readonly history: History<Draft>;
  /** The saved map's version it started from: sent as `If-Match`. */
  readonly version: number;
  /** The saved map's content as loaded, to tell whether anything changed. */
  readonly base: Draft;
}

const drafts = new Map<EventId, MapDraft>();

export function readDraft(eventId: EventId): MapDraft | undefined {
  return drafts.get(eventId);
}

export function keepDraft(eventId: EventId, draft: MapDraft): void {
  drafts.set(eventId, draft);
}

export function forgetDraft(eventId: EventId): void {
  drafts.delete(eventId);
}

/** A saved map as an editable draft: its content without the version. */
export function toDraft(map: VenueMap): Draft {
  const { version: _version, ...content } = map;
  return content;
}

const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/** New ids for what the builder adds: tables get a fresh 5-character code that's never been used on this map. */
export const newIds: NewIds = {
  table: (taken) => newTableId((length) => getRandomBytes(length), taken),
  landmark: () => newId('landmark'),
  area: () => newId('area'),
};
