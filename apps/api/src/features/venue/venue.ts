import { z } from 'zod';

import { AssignmentInput, TableId as TableIdSchema, type VenueMap, VenueMapInput } from '@comandes/contract';
import { type MemberId, type TableId, validateVenueMap } from '@comandes/domain';

import { ApiProblem, validationProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery, type QueryContext } from '../../room/framework.ts';
import { docColumn, type RoomSql } from '../../room/sql.ts';

/**
 * The venue map (domain.md › Venue map) and assigned tables.
 *
 * The map is one document (`venue_map`, a single row): tables, landmarks and areas, saved whole with `If-Match`.
 * - A stale version gets `versionConflict`, so two editors never overwrite each other.
 * - Table ids are 5-character codes kept forever: they survive copying the map to another event (W1's `copy-from`
 *   keeps them), so a printed QR keeps working. An id that was removed is retired and can't come back as another
 *   table at this event; the retired ids are kept in the same row, so a save is still one row.
 * - A room with no map yet answers an empty one at version 1.
 *
 * Assigned tables are one row per member (`assignments`): the tables they deliver to. Ready deliveries for those
 * tables are announced to them (W2a, with the domain's `deliveryAudience`).
 *
 * Rows written: a map save is the map row and the log row; an assignment is that member's row and the log row.
 * Saving what's already there writes nothing. A map save goes out to members (`changed: venueMap`) and on the public
 * stream (`venue_map.updated` with the new version), so a table picker knows to fetch `GET /tables` again.
 */

type VenueMapContent = z.output<typeof VenueMapInput>;
export type VenueMapView = z.output<typeof VenueMap>;

/** The stored document: the map, plus the table ids it no longer has (never to be reused). */
const VenueDoc = VenueMapInput.extend({ retiredTableIds: z.array(TableIdSchema).exactOptional() });
type VenueDoc = z.output<typeof VenueDoc>;

const VenueRow = z.object({ version: z.int().min(1), doc: docColumn(VenueDoc) });

/** About 40 m × 25 m, in map units of 10 cm. */
export const EMPTY_VENUE_MAP: VenueMapContent = { width: 400, height: 250, tables: [], landmarks: [], areas: [] };

export function readVenue(sql: RoomSql): { readonly version: number; readonly doc: VenueDoc } {
  return sql.one(VenueRow, 'SELECT version, doc FROM venue_map WHERE id = 1') ?? { version: 1, doc: EMPTY_VENUE_MAP };
}

function mapView(version: number, doc: VenueDoc): VenueMapView {
  const { retiredTableIds: _retired, ...content } = doc;
  return { ...content, version };
}

/** The ids of the tables the event has now. */
export function tableIds(sql: RoomSql): ReadonlySet<TableId> {
  return new Set(readVenue(sql).doc.tables.map((table) => table.id));
}

// The map ------------------------------------------------------------------------------------------------------------

export const getMap = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    const { version, doc } = readVenue(ctx.sql);
    return mapView(version, doc);
  },
});

function byLabel(a: { readonly label: string }, b: { readonly label: string }): number {
  return a.label.localeCompare(b.label, 'ca', { numeric: true });
}

/**
 * `GET /tables`: for pickers and for showing a saved table id's label, and the map to draw a picker on (where each
 * table, landmark and area is; labels stay in `tables`). Customers, apps, servers and members.
 */
export const listTables = defineQuery({
  input: z.object({}),
  access: { callers: ['member', 'customer', 'client', 'secret', 'pay'] },
  run(ctx: QueryContext) {
    const { version, doc } = readVenue(ctx.sql);
    return {
      tables: doc.tables
        .map((table) => ({
          id: table.id,
          label: table.label,
          ...(table.areaId === undefined ? {} : { areaId: table.areaId }),
        }))
        .sort(byLabel),
      areas: doc.areas.map((area) => ({ id: area.id, label: area.label })).sort(byLabel),
      version,
      map: {
        width: doc.width,
        height: doc.height,
        tables: doc.tables.map(({ id, shape, x, y, width, height, rotation }) => ({
          id,
          shape,
          x,
          y,
          width,
          height,
          rotation,
        })),
        landmarks: doc.landmarks,
        areas: doc.areas,
      },
    };
  },
});

/** The venue map's version, without reading the map: for the public stream's snapshot. */
export function venueMapVersion(sql: RoomSql): number {
  return sql.one(z.object({ version: z.int().min(1) }), 'SELECT version FROM venue_map WHERE id = 1')?.version ?? 1;
}

export const putMap = defineCommand({
  input: z.object({ ifMatch: z.int().min(1), map: VenueMapInput }),
  access: { callers: ['member'], action: 'venueMap.edit' },
  run(ctx, input) {
    const current = readVenue(ctx.sql);
    if (input.ifMatch !== current.version) {
      throw new ApiProblem('versionConflict', { currentVersion: current.version });
    }
    const { map } = input;
    const checked = validateVenueMap(map);
    if (!checked.ok) throw validationProblem(checked.error);
    const retired = new Set<TableId>(current.doc.retiredTableIds ?? []);
    const reused = map.tables.flatMap((table, index) => (retired.has(table.id) ? [index] : []));
    if (reused.length > 0) {
      throw validationProblem(
        reused.map((index) => ({ path: ['tables', index, 'id'], message: 'That id belonged to a removed table' })),
      );
    }
    const { retiredTableIds: _retired, ...currentContent } = current.doc;
    if (JSON.stringify(currentContent) === JSON.stringify(map)) return mapView(current.version, current.doc);
    const kept = new Set(map.tables.map((table) => table.id));
    for (const table of current.doc.tables) if (!kept.has(table.id)) retired.add(table.id);
    const doc: VenueDoc = { ...map, ...(retired.size === 0 ? {} : { retiredTableIds: [...retired].sort() }) };
    const version = current.version + 1;
    ctx.sql.exec(
      'INSERT INTO venue_map (id, version, doc) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version, doc = excluded.doc',
      version,
      JSON.stringify(doc),
    );
    const before = current.doc.tables.map((table) => table.id);
    ctx.emit({
      type: 'venue_map.updated',
      members: { type: 'changed', resource: 'venueMap', change: ctx.change('venue_map.updated') },
      public: { type: 'venue_map.updated', version },
      audit: {
        action: 'venueMap.edit',
        target: { kind: 'venueMap', id: ctx.room.eventId },
        before: { version: current.version, tables: before.length },
        after: {
          version,
          tables: map.tables.length,
          landmarks: map.landmarks.length,
          areas: map.areas.length,
          removedTableIds: before.filter((id) => !kept.has(id)),
        },
      },
    });
    return mapView(version, doc);
  },
});

// Assigned tables ------------------------------------------------------------------------------------------------------

const AssignmentRow = z.object({ member_id: z.string(), table_ids: docColumn(z.array(TableIdSchema)) });

/** Every member's assigned tables, keeping only tables the map still has. */
export function readAssignments(sql: RoomSql): Map<MemberId, readonly TableId[]> {
  const tables = tableIds(sql);
  const result = new Map<MemberId, readonly TableId[]>();
  for (const row of sql.all(AssignmentRow, 'SELECT member_id, table_ids FROM assignments ORDER BY member_id')) {
    const memberId = AssignmentInput.shape.memberId.safeParse(row.member_id);
    if (!memberId.success) continue;
    const kept = row.table_ids.filter((id) => tables.has(id));
    if (kept.length > 0) result.set(memberId.data, kept);
  }
  return result;
}

function assignmentsView(sql: RoomSql) {
  return {
    assignments: [...readAssignments(sql)].map(([memberId, tableIdList]) => ({ memberId, tableIds: [...tableIdList] })),
  };
}

export const getAssignments = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return assignmentsView(ctx.sql);
  },
});

/** Replaces one member's tables (an empty list clears them). Unknown tables are refused with `unknownTable`. */
export const putAssignment = defineCommand({
  input: AssignmentInput,
  access: { callers: ['member'], action: 'assignments.edit', target: (input) => input.memberId },
  run(ctx: CommandContext<unknown>, input) {
    const tables = tableIds(ctx.sql);
    for (const tableId of input.tableIds) {
      if (!tables.has(tableId)) throw new ApiProblem('unknownTable', { tableId });
    }
    const next = [...new Set(input.tableIds)].sort();
    const row = ctx.sql.one(
      AssignmentRow,
      'SELECT member_id, table_ids FROM assignments WHERE member_id = ?',
      input.memberId,
    );
    const before = row?.table_ids.filter((id) => tables.has(id)).sort() ?? [];
    if (JSON.stringify(before) === JSON.stringify(next)) return assignmentsView(ctx.sql);
    if (next.length === 0) ctx.sql.exec('DELETE FROM assignments WHERE member_id = ?', input.memberId);
    else {
      ctx.sql.exec(
        'INSERT INTO assignments (member_id, table_ids) VALUES (?, ?) ON CONFLICT (member_id) DO UPDATE SET table_ids = excluded.table_ids',
        input.memberId,
        JSON.stringify(next),
      );
    }
    ctx.emit({
      type: 'assignments.updated',
      members: { type: 'changed', resource: 'assignments', change: ctx.change('assignments.updated') },
      audit: {
        action: 'assignments.edit',
        target: { kind: 'member', id: input.memberId },
        before: { tableIds: before },
        after: { tableIds: next },
      },
    });
    return assignmentsView(ctx.sql);
  },
});

export const VENUE_COMMANDS = { 'venue.putMap': putMap, 'venue.putAssignment': putAssignment };

export const VENUE_QUERIES = {
  'venue.getMap': getMap,
  'venue.listTables': listTables,
  'venue.getAssignments': getAssignments,
};
