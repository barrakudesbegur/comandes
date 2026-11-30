import type { LandmarkIcon, TableShape } from './enums.ts';
import type { AreaId, LandmarkId, MemberId, TableId } from './ids.ts';
import type { ValidationIssue } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * The venue map (domain.md › Venue map): one document per event, saved whole with `If-Match`.
 *
 * Coordinates are map units, as on a screen: the map runs from its top-left corner (0, 0) to (`width`, `height`), x to
 * the right and y down. One unit draws as one pixel at zoom 1; there is no physical scale. Every app that draws the
 * map (the table picker, the map highlight, the map builder) follows this:
 * - a table's `x`, `y` is its centre, and it turns about its centre by `rotation` degrees, clockwise;
 * - an area's `x`, `y` is its top-left corner, and areas never turn;
 * - a landmark's `x`, `y` is its point: the centre of its label.
 */
export interface VenueTable {
  /** Kept when the map is copied, so printed QR links keep working. Never changes. */
  readonly id: TableId;
  /** Short and unique within the event: a number, a word or an emoji. Can change. */
  readonly label: string;
  readonly shape: TableShape;
  /** The centre. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Degrees, clockwise, about the centre. */
  readonly rotation: number;
  readonly areaId?: AreaId;
}

export interface Landmark {
  readonly id: LandmarkId;
  readonly label: string;
  /** The point it marks: the centre of its label. */
  readonly x: number;
  readonly y: number;
  /** Free text; `landmarkIcon` says which icon it shows. */
  readonly icon?: string;
}

export interface Area {
  readonly id: AreaId;
  readonly label: string;
  /** The top-left corner. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The words each icon answers to, in English (what the map builder saves) and in Catalan. */
const LANDMARK_ICON_WORDS: Readonly<Record<Exclude<LandmarkIcon, 'pin'>, readonly string[]>> = {
  bar: ['bar', 'barra'],
  stage: ['stage', 'escenari'],
  entrance: ['entrance', 'door', 'entrada', 'porta'],
  wc: ['wc', 'toilets', 'lavabo', 'lavabos'],
};

/**
 * Which icon a landmark shows: `bar`, `stage`, `entrance` or `wc` when its `icon` names one (in either language,
 * ignoring case and spaces), otherwise `pin`. Every app that draws the map shows the same one.
 */
export function landmarkIcon(icon: string | undefined): LandmarkIcon {
  const word = icon?.trim().toLocaleLowerCase('ca');
  if (word === undefined || word === '') return 'pin';
  for (const [kind, words] of Object.entries(LANDMARK_ICON_WORDS)) {
    if (words.includes(word) && isNamedIcon(kind)) return kind;
  }
  return 'pin';
}

function isNamedIcon(value: string): value is Exclude<LandmarkIcon, 'pin'> {
  return Object.hasOwn(LANDMARK_ICON_WORDS, value);
}

export interface VenueMapContent {
  readonly width: number;
  readonly height: number;
  readonly tables: readonly VenueTable[];
  readonly landmarks: readonly Landmark[];
  readonly areas: readonly Area[];
}

export interface VenueMap extends VenueMapContent {
  readonly version: number;
}

/** In UTF-16 code units, so an emoji counts as two (or more): about 12 characters of text, or a few emoji. */
export const MAX_TABLE_LABEL_LENGTH = 24;

/** Labels are compared ignoring case, accents' composition and surrounding spaces. */
export function labelKey(label: string): string {
  return label.normalize('NFC').trim().toLocaleLowerCase('ca');
}

/** Checks what a save must keep true: table ids and labels unique, labels short, areas referenced exist. */
export function validateVenueMap(map: VenueMapContent): Result<void, readonly ValidationIssue[]> {
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  const labels = new Map<string, number>();
  const areaIds = new Set(map.areas.map((area) => area.id));
  for (const [index, table] of map.tables.entries()) {
    if (ids.has(table.id)) issues.push({ path: ['tables', index, 'id'], message: 'Duplicate table id' });
    ids.add(table.id);
    const label = table.label.trim();
    if (label === '') issues.push({ path: ['tables', index, 'label'], message: 'Empty label' });
    if (label.length > MAX_TABLE_LABEL_LENGTH) {
      issues.push({
        path: ['tables', index, 'label'],
        message: `Longer than ${String(MAX_TABLE_LABEL_LENGTH)} characters`,
      });
    }
    const key = labelKey(label);
    const first = labels.get(key);
    if (first === undefined) labels.set(key, index);
    else issues.push({ path: ['tables', index, 'label'], message: `Same label as table ${String(first)}` });
    if (table.areaId !== undefined && !areaIds.has(table.areaId)) {
      issues.push({ path: ['tables', index, 'areaId'], message: 'Unknown area' });
    }
    if (table.width <= 0 || table.height <= 0) {
      issues.push({ path: ['tables', index], message: 'Size must be positive' });
    }
  }
  const otherIds = new Set<string>();
  for (const [key, list] of [
    ['landmarks', map.landmarks],
    ['areas', map.areas],
  ] as const) {
    for (const [index, item] of list.entries()) {
      if (otherIds.has(item.id)) issues.push({ path: [key, index, 'id'], message: 'Duplicate id' });
      otherIds.add(item.id);
    }
  }
  return issues.length === 0 ? ok(undefined) : err(issues);
}

/** Copying a map to another event keeps every id, so QR codes printed once keep working. It starts at version 1. */
export function copyVenueMap(map: VenueMapContent): VenueMap {
  return { ...map, version: 1 };
}

export function findTable(map: Pick<VenueMapContent, 'tables'>, tableId: TableId): VenueTable | undefined {
  return map.tables.find((table) => table.id === tableId);
}

/** Pairs of member and table: the tables a member delivers to. Changeable at any time by a manager. */
export interface Assignment {
  readonly memberId: MemberId;
  readonly tableId: TableId;
}

/** Replaces one member's assigned tables, leaving everyone else's alone. Order: other members first, then theirs. */
export function replaceAssignments(
  assignments: readonly Assignment[],
  memberId: MemberId,
  tableIds: readonly TableId[],
): readonly Assignment[] {
  const others = assignments.filter((assignment) => assignment.memberId !== memberId);
  return [...others, ...[...new Set(tableIds)].map((tableId) => ({ memberId, tableId }))];
}

/**
 * Who hears about a ready delivery: the members assigned to its table, or everyone working the event if nobody is.
 * Deliveries to a free-text place have no table, so they go to everyone.
 */
export function deliveryAudience(
  assignments: readonly Assignment[],
  tableId: TableId | undefined,
): { readonly kind: 'assigned'; readonly memberIds: readonly MemberId[] } | { readonly kind: 'everyone' } {
  if (tableId === undefined) return { kind: 'everyone' };
  const memberIds = assignments.filter((assignment) => assignment.tableId === tableId).map((a) => a.memberId);
  return memberIds.length === 0 ? { kind: 'everyone' } : { kind: 'assigned', memberIds: [...new Set(memberIds)] };
}
