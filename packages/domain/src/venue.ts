import type { TableShape } from './enums.ts';
import type { AreaId, LandmarkId, MemberId, TableId } from './ids.ts';
import type { ValidationIssue } from './problems.ts';
import { err, ok, type Result } from './result.ts';

/**
 * The venue map (domain.md › Venue map): one document per event, saved whole with `If-Match`. Positions and sizes are
 * in map units (one unit is about 10 cm); rotation is in degrees, clockwise.
 */
export interface VenueTable {
  /** Kept when the map is copied, so printed QR links keep working. Never changes. */
  readonly id: TableId;
  /** Short and unique within the event: a number, a word or an emoji. Can change. */
  readonly label: string;
  readonly shape: TableShape;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly areaId?: AreaId;
}

export interface Landmark {
  readonly id: LandmarkId;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly icon?: string;
}

export interface Area {
  readonly id: AreaId;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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
