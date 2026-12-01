import { z } from 'zod';

import { Category, MenuEntry, StockItem, VenueMap } from '@comandes/contract';

import { defineCommand, defineQuery } from '../framework.ts';
import { docColumn } from '../sql.ts';
import { StoredCollaborator, StoredStation } from '../state.ts';
import { entryView, eventView, menuView } from '../views.ts';

/**
 * An event's template: its stations, the menu (categories, entries and the stock items they're linked to) and the
 * venue map. Exported to copy an event (`POST /events/{id}/copy-from`, which gives entries, stations and stock items
 * new ids but keeps table ids, so printed QR codes keep working) and imported by the copy and by the seed. Importing
 * replaces what it names; stock items come in before the entries that link to them.
 */

export const Template = z.object({
  stations: z.array(StoredStation).exactOptional(),
  categories: z.array(Category).exactOptional(),
  entries: z.array(MenuEntry).exactOptional(),
  stockItems: z.array(StockItem).exactOptional(),
  venueMap: VenueMap.exactOptional(),
  collaborators: z.array(StoredCollaborator).exactOptional(),
});
export type Template = z.output<typeof Template>;

const VenueRow = z.object({ version: z.int(), doc: docColumn(VenueMap.omit({ version: true })) });

export const exportTemplate = defineQuery({
  input: z.object({}),
  access: { callers: [] },
  run(ctx): Template {
    const venue = ctx.sql.one(VenueRow, 'SELECT version, doc FROM venue_map WHERE id = 1');
    return {
      stations: [...ctx.room.stations().values()],
      categories: [...ctx.room.categories().values()],
      entries: [...ctx.room.entries().values()],
      stockItems: [...ctx.room.stockItems().values()],
      collaborators: [...ctx.room.collaborators().values()],
      ...(venue === undefined ? {} : { venueMap: { ...venue.doc, version: venue.version } }),
    };
  },
});

export const importTemplate = defineCommand({
  input: Template,
  access: { callers: [] },
  run(ctx, input) {
    for (const station of input.stations ?? []) {
      ctx.room.putStation(station);
      ctx.emit({
        type: 'station.created',
        members: { type: 'changed', resource: 'stations', change: ctx.change('station.created') },
        audit: { action: 'station.edit', target: { kind: 'station', id: station.id } },
      });
    }
    for (const category of input.categories ?? []) ctx.room.putCategory(category);
    for (const item of input.stockItems ?? []) {
      const existed = ctx.room.stockItem(item.id) !== undefined;
      ctx.room.putStockItem(item);
      ctx.emit({
        type: existed ? 'stock_item.updated' : 'stock_item.created',
        members: { type: 'stock_item.updated', stockItem: item },
        audit: { action: 'menu.edit', target: { kind: 'stockItem', id: item.id } },
      });
    }
    for (const entry of input.entries ?? []) {
      ctx.room.putEntry(entry);
      const view = entryView(ctx.room, entry);
      ctx.emit({
        type: 'menu.entry_created',
        members: { type: 'menu.entry_updated', entry: view },
        ...(entry.customerVisible ? { public: { type: 'menu.entry_updated', entry: view } } : {}),
        webhook: { type: 'menu.entry_updated', data: { entry: view } },
        audit: { action: 'menu.edit', target: { kind: 'menuEntry', id: entry.id } },
      });
    }
    for (const collaborator of input.collaborators ?? []) {
      const existed = ctx.room.collaborator(collaborator.id) !== undefined;
      ctx.room.putCollaborator(collaborator);
      ctx.emit({
        type: existed ? 'collaborator.updated' : 'collaborator.created',
        members: { type: 'collaborator.updated', collaborator: { ...collaborator, used: 0 } },
        audit: { action: 'collaborator.edit', target: { kind: 'collaborator', id: collaborator.id } },
      });
    }
    if (input.venueMap !== undefined) {
      const { version: _version, ...doc } = input.venueMap;
      const current = ctx.sql.one(z.object({ version: z.int() }), 'SELECT version FROM venue_map WHERE id = 1');
      // A room with no map shows an empty one at version 1, so an import lands at 2 and beats that copy's If-Match.
      const version = (current?.version ?? 1) + 1;
      ctx.sql.exec(
        'INSERT INTO venue_map (id, version, doc) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version, doc = excluded.doc',
        version,
        JSON.stringify(doc),
      );
      ctx.emit({
        type: 'venue_map.updated',
        members: { type: 'changed', resource: 'venueMap', change: ctx.change('venue_map.updated') },
        public: { type: 'venue_map.updated', version },
        audit: { action: 'venueMap.edit', target: { kind: 'venueMap', id: ctx.room.eventId } },
      });
    }
    return { event: eventView(ctx.room, ctx.config), menu: menuView(ctx.room, 'member') };
  },
});
