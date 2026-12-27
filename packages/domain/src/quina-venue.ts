import { isTableId, type LandmarkId, type TableId } from './ids.ts';
import { labelKey, type VenueMapContent } from './venue.ts';

/**
 * The Quina Musical's venue, as the user set it up on the day, 27 Dec 2026: the stage area along the top, split into the
 * prizes («Premis», left) and the stage («Escenari», right); the bar («Barra») along the whole bottom; and between them
 * six columns of tables touching end to end, A to F from the left. A table's number counts from the bar: 1 is the
 * nearest to it, and they grow towards the stage. Every column ends on the same line at the bar (`barEnd`), and they
 * reach as far as they have tables: 33 in all. C has two fewer than D because a projector stands at its stage end, so
 * nobody may sit there. F's tables are shorter, so more fit. Every table stays 44 px or more on a 360 px phone without
 * scrolling sideways.
 *
 * `apps/api/scripts/quina-venue.ts` saves it to an event through the API; `quinaVenueMap` builds it over the map the
 * event already has, so a rerun keeps every id. Here in the domain (it was the API's seed) so the member app's dev
 * fake serves this very map, not a copy that could drift.
 */

export const QUINA_VENUE = {
  width: 360,
  height: 485,
  /** The bottom edge of every column's table 1. */
  barEnd: 421,
  /** Left to right: each column's letter, its centre x, how many tables it has and how tall each one is. */
  columns: [
    { letter: 'A', x: 30, tables: 5, tableHeight: 59.5 },
    { letter: 'B', x: 90, tables: 5, tableHeight: 59.5 },
    { letter: 'C', x: 150, tables: 4, tableHeight: 59.5 },
    { letter: 'D', x: 210, tables: 6, tableHeight: 59.5 },
    { letter: 'E', x: 270, tables: 6, tableHeight: 59.5 },
    { letter: 'F', x: 330, tables: 7, tableHeight: 51 },
  ],
  /** What every table shares. */
  table: { shape: 'rect', width: 50, rotation: 0 },
  landmarks: [
    { label: 'Premis', x: 90, y: 28, width: 170, height: 40, icon: 'prizes' },
    { label: 'Escenari', x: 270, y: 28, width: 170, height: 40, icon: 'stage' },
    { label: 'Barra', x: 180, y: 457, width: 350, height: 40, icon: 'bar' },
  ],
} as const;

/**
 * The table ids of the QR cards printed on 27 Dec, by label: quina's `data/editions/2026.qr.json` has the same ones, and
 * its app takes a card's code to that comandes id, so a new table gets exactly the id its card points to. They're for
 * labels that aren't on the event's map yet: a table that's there keeps the id it has. Several are backup cards, for
 * tables that aren't placed, in case the room is rearranged. C5 is here because its first id is retired once C5 leaves
 * the map, and the API refuses a retired id.
 */
export const PRINTED_TABLE_IDS: Readonly<Record<string, string>> = {
  C5: 'ktjck',
  C6: '0j7d4',
  C7: 'a6p56',
  A6: 'vs878',
  A7: '59pam',
  B6: '94djn',
  B7: 'wpqhf',
  D6: '6bxp6',
  D7: 'm01j6',
  E6: 'vpgxf',
  E7: 'xpqkh',
  F1: 'yrjx6',
  F2: 'ztskg',
  F3: 'afjn7',
  F4: 'q2xcx',
  F5: 'e7ver',
  F6: 'wwzhw',
  F7: 'h63z2',
  G1: 'hsrz3',
  G2: 'q58cn',
  G3: 'z9kz2',
  G4: 'c2whr',
  G5: 'bs80w',
  G6: 'yw40a',
  G7: 'v2g8y',
};

/** The id on the printed card of a table that's new on the map: undefined with no card, or when its id is in `taken`. */
export function printedTableId(label: string, taken: ReadonlySet<string>): TableId | undefined {
  const id = PRINTED_TABLE_IDS[label];
  return isTableId(id) && !taken.has(id) ? id : undefined;
}

/** Where new ids come from. */
export interface VenueIds {
  /** The id of the new table `label`: a 5-character code not in `taken`. */
  readonly table: (taken: ReadonlySet<string>, label: string) => TableId;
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
 * gets a new id, never one the current map uses. Tables come column by column, from the bar (A1…A5, then B1…), landmarks
 * in QUINA_VENUE's order. No areas.
 */
export function quinaVenueMap(current: VenueMapContent | undefined, ids: VenueIds): QuinaVenuePlan {
  const tablesByLabel = new Map((current?.tables ?? []).map((table) => [labelKey(table.label), table]));
  const landmarksByLabel = new Map((current?.landmarks ?? []).map((item) => [labelKey(item.label), item]));
  const taken = new Set<string>((current?.tables ?? []).map((table) => table.id));
  const kept: string[] = [];
  const added: string[] = [];
  const { shape, width, rotation } = QUINA_VENUE.table;
  const tables = QUINA_VENUE.columns.flatMap(({ letter, x, tables: count, tableHeight: height }) =>
    Array.from({ length: count }, (_, row) => {
      const label = `${letter}${String(row + 1)}`;
      const y = QUINA_VENUE.barEnd - height / 2 - row * height;
      const existing = tablesByLabel.get(labelKey(label));
      let id: TableId;
      if (existing === undefined) {
        id = ids.table(taken, label);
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
