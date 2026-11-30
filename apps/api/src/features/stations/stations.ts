import { z } from 'zod';

import { StationId as StationIdSchema, StationInput } from '@comandes/contract';

import { newId } from '../../auth/crypto.ts';
import { ApiProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../../room/framework.ts';
import type { StationDoc } from '../../room/state.ts';
import { cashBoxHasMovements } from '../cash/boxes.ts';
import { stationHasOrders } from '../orders/store.ts';

/**
 * Stations (domain.md › Station): where orders are prepared, such as «Barra». Each has a cash box, for the cash taken
 * on its shared devices: the box's id is fixed when the station is made, and the box gets a row of its own only once
 * it's used (W2a's cash boxes), so adding a station writes its row and the log row. Which station prepares an entry
 * is the entry's `stationId` (menu management). A station that `prepares: false` (such as «Cartrons») hands its
 * products out as they are: its tickets start ready (orders/create.ts), from the next order on.
 */

type StationType = 'station.created' | 'station.updated' | 'station.removed';

function emitStation(
  ctx: CommandContext<unknown>,
  type: StationType,
  stationId: string,
  audit: { readonly before?: unknown; readonly after?: unknown },
): void {
  ctx.emit({
    type,
    members: { type: 'changed', resource: 'stations', change: ctx.change(type) },
    audit: { action: 'station.edit', target: { kind: 'station', id: stationId }, ...audit },
  });
}

function byOrder(a: StationDoc, b: StationDoc): number {
  return a.sortOrder === b.sortOrder ? a.name.localeCompare(b.name, 'ca') : a.sortOrder - b.sortOrder;
}

export const list = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return { items: [...ctx.room.stations().values()].sort(byOrder) };
  },
});

export const create = defineCommand({
  input: StationInput,
  access: { callers: ['member'], action: 'station.edit' },
  idempotent: true,
  run(ctx, input) {
    const stations = [...ctx.room.stations().values()];
    const station: StationDoc = {
      id: newId('station'),
      name: input.name,
      sortOrder: input.sortOrder ?? Math.max(0, ...stations.map((other) => other.sortOrder)) + 1,
      prepares: input.prepares ?? true,
      cashBoxId: newId('cashBox'),
      createdAt: ctx.now,
    };
    ctx.room.putStation(station);
    emitStation(ctx, 'station.created', station.id, { after: { name: station.name } });
    return station;
  },
});

export const update = defineCommand({
  input: z.object({ stationId: StationIdSchema, patch: StationInput.partial() }),
  access: { callers: ['member'], action: 'station.edit', target: (input) => input.stationId },
  run(ctx, input) {
    const before = ctx.room.stations().get(input.stationId);
    if (before === undefined) throw new ApiProblem('notFound', {}, 'No such station.');
    const next: StationDoc = {
      ...before,
      ...(input.patch.name === undefined ? {} : { name: input.patch.name }),
      ...(input.patch.sortOrder === undefined ? {} : { sortOrder: input.patch.sortOrder }),
      ...(input.patch.prepares === undefined ? {} : { prepares: input.patch.prepares }),
    };
    if (next.name === before.name && next.sortOrder === before.sortOrder && next.prepares === before.prepares) {
      return before;
    }
    ctx.room.putStation(next);
    emitStation(ctx, 'station.updated', next.id, {
      before: { name: before.name, sortOrder: before.sortOrder, prepares: before.prepares },
      after: { name: next.name, sortOrder: next.sortOrder, prepares: next.prepares },
    });
    return next;
  },
});

/**
 * Only a station nothing depends on: no menu entry goes to it, no order was prepared there, and its cash box was never
 * used (`conflict` otherwise). The Worker also refuses while a shared device is enrolled for it.
 */
export const remove = defineCommand({
  input: z.object({ stationId: StationIdSchema }),
  access: { callers: ['member'], action: 'station.edit', target: (input) => input.stationId },
  run(ctx, input) {
    const station = ctx.room.stations().get(input.stationId);
    if (station === undefined) throw new ApiProblem('notFound', {}, 'No such station.');
    const entries = [...ctx.room.entries().values()].filter((entry) => entry.stationId === station.id);
    if (entries.length > 0) {
      throw new ApiProblem('conflict', {}, 'Some menu entries go to this station: move them first.');
    }
    if (stationHasOrders(ctx.room, station.id)) {
      throw new ApiProblem('conflict', {}, 'Orders were prepared at this station.');
    }
    if (cashBoxHasMovements(ctx.room, station.cashBoxId)) {
      throw new ApiProblem('conflict', {}, 'This station’s cash box has been used.');
    }
    ctx.room.removeStation(station.id);
    emitStation(ctx, 'station.removed', station.id, { before: { name: station.name } });
    return null;
  },
});

export const STATION_COMMANDS = {
  'stations.create': create,
  'stations.update': update,
  'stations.delete': remove,
};

export const STATION_QUERIES = { 'stations.list': list };
