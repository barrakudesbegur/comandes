import type { LandmarkId, TableId } from './ids.ts';
import { labelKey, type VenueMapContent } from './venue.ts';

/**
 * The Quina Musical's venue, as the user described it on 1 Dec 2026: the stage area along the top, split into the
 * prizes («Premis», left) and the stage («Escenari», right); the bar («Barra») along the whole bottom; and between
 * them five long tables of five tables each. A long table is just tables touching end to end (the same x, width and
 * rotation 0), so the map has 25 tables, labelled like a matrix: columns A to E from the left, rows 1 to 5 from the
 * top (row 1 nearest the stage). Sized so every table stays 44 px or more on a 360 px phone without scrolling sideways.
 *
 * `apps/api/scripts/quina-venue.ts` saves it to an event through the API; `quinaVenueMap` builds it over the map the
 * event already has, so a rerun keeps every id. Here in the domain (it was the API's seed) so the member app's dev
 * fake serves this very map, not a copy that could drift.
 */

export const QUINA_VENUE = {
  width: 360,
  height: 388,
  /** The long tables, left to right: each column's letter and its centre x. */
  columns: [
    { letter: 'A', x: 40 },
    { letter: 'B', x: 110 },
    { letter: 'C', x: 180 },
    { letter: 'D', x: 250 },
    { letter: 'E', x: 320 },
  ],
  /** Top to bottom: each row's centre y. */
  rows: [90, 142, 194, 246, 298],
  table: { shape: 'rect', width: 56, height: 52, rotation: 0 },
  landmarks: [
    { label: 'Premis', x: 92, y: 28, width: 168, height: 40, icon: 'prizes' },
    { label: 'Escenari', x: 268, y: 28, width: 168, height: 40, icon: 'stage' },
    { label: 'Barra', x: 180, y: 360, width: 344, height: 40, icon: 'bar' },
  ],
} as const;

/** Where new ids come from: a table's is a fresh 5-character code not in `taken`. */
export interface VenueIds {
  readonly table: (taken: ReadonlySet<string>) => TableId;
  readonly landmark: () => LandmarkId;
}

export interface QuinaVenuePlan {
  readonly map: VenueMapContent;
  /** The labels of the tables that keep the id they had. */
  readonly kept: readonly string[];
  /** The labels of the tables that get a new id. */
  readonly added: readonly string[];
  /** Tables of the current map that this one doesn't have: saving retires their ids, so their QR codes stop working. */
  readonly removedTables: readonly { readonly id: TableId; readonly label: string }[];
  /** Landmarks and areas of the current map that this one doesn't have. */
  readonly removedOthers: readonly string[];
  /** The current map is this one already: saving would change nothing. */
  readonly unchanged: boolean;
}

/**
 * The Quina venue map, built over `current` (the event's map now, if any): a table whose label is already on the map
 * keeps its id (labels compared as the domain does, case and spaces aside), and so does a landmark; everything else
 * gets a new id, never one the current map uses. Tables come column by column (A1…A5, then B1…), landmarks in
 * QUINA_VENUE's order. No areas.
 */
export function quinaVenueMap(current: VenueMapContent | undefined, ids: VenueIds): QuinaVenuePlan {
  const tablesByLabel = new Map((current?.tables ?? []).map((table) => [labelKey(table.label), table]));
  const landmarksByLabel = new Map((current?.landmarks ?? []).map((item) => [labelKey(item.label), item]));
  const taken = new Set<string>((current?.tables ?? []).map((table) => table.id));
  const kept: string[] = [];
  const added: string[] = [];
  const { shape, width, height, rotation } = QUINA_VENUE.table;
  const tables = QUINA_VENUE.columns.flatMap(({ letter, x }) =>
    QUINA_VENUE.rows.map((y, row) => {
      const label = `${letter}${String(row + 1)}`;
      const existing = tablesByLabel.get(labelKey(label));
      let id: TableId;
      if (existing === undefined) {
        id = ids.table(taken);
        taken.add(id);
        added.push(label);
      } else {
        id = existing.id;
        kept.push(label);
      }
      return { id, label, shape, x, y, width, height, rotation };
    }),
  );
  const landmarks = QUINA_VENUE.landmarks.map((landmark) => ({
    id: landmarksByLabel.get(labelKey(landmark.label))?.id ?? ids.landmark(),
    label: landmark.label,
    x: landmark.x,
    y: landmark.y,
    width: landmark.width,
    height: landmark.height,
    icon: landmark.icon,
  }));
  const map: VenueMapContent = {
    width: QUINA_VENUE.width,
    height: QUINA_VENUE.height,
    tables,
    landmarks,
    areas: [],
  };
  const keptIds = new Set(tables.map((table) => table.id));
  const keptLandmarks = new Set(landmarks.map((landmark) => landmark.id));
  return {
    map,
    kept,
    added,
    removedTables: (current?.tables ?? [])
      .filter((table) => !keptIds.has(table.id))
      .map((table) => ({ id: table.id, label: table.label })),
    removedOthers: [
      ...(current?.landmarks ?? []).filter((item) => !keptLandmarks.has(item.id)).map((item) => item.label),
      ...(current?.areas ?? []).map((area) => area.label),
    ],
    unchanged: current !== undefined && sameMap(current, map),
  };
}

/** The same content, whatever the key order: what the API compares before writing anything. */
function sameMap(a: VenueMapContent, b: VenueMapContent): boolean {
  return canonical(a) === canonical(b);
}

function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === 'object' && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([x], [y]) => x.localeCompare(y)))
      : inner,
  );
}
