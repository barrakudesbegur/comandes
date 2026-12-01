import { describe, expect, it } from 'vitest';

import { VenueMap } from '@comandes/contract';
import { newTableId, normalizeTableId, validateVenueMap, type VenueMapContent } from '@comandes/domain';

import { newId, randomBytes } from '../src/auth/crypto.ts';
import { quinaVenueMap, type VenueIds } from '../src/seed/quina-venue.ts';
import { person } from './event-fixtures.ts';
import { call, createEvent, expectStatus, field } from './helpers.ts';

/** New ids as the script makes them, counting how many it asked for. */
function counting() {
  const made = { tables: 0, landmarks: 0 };
  const ids: VenueIds = {
    table: (taken) => {
      made.tables += 1;
      return newTableId(randomBytes, taken);
    },
    landmark: () => {
      made.landmarks += 1;
      return newId('landmark');
    },
  };
  return { ids, made };
}

describe('the Quina venue', () => {
  it('is five long tables of five, A to E from the left and 1 to 5 from the stage, under the prizes and the stage', () => {
    const { map, added, kept, removedTables, unchanged } = quinaVenueMap(undefined, counting().ids);
    expect(validateVenueMap(map).ok).toBe(true);
    expect([map.width, map.height]).toEqual([360, 388]);
    expect(map.tables.map((table) => table.label)).toEqual(
      ['A', 'B', 'C', 'D', 'E'].flatMap((column) => [1, 2, 3, 4, 5].map((row) => `${column}${String(row)}`)),
    );
    expect(new Set(map.tables.map((table) => table.id)).size).toBe(25);
    expect(map.tables[0]).toMatchObject({
      label: 'A1',
      shape: 'rect',
      x: 40,
      y: 90,
      width: 56,
      height: 52,
      rotation: 0,
    });
    expect(map.tables.find((table) => table.label === 'C3')).toMatchObject({ x: 180, y: 194 });
    expect(map.tables.at(-1)).toMatchObject({ label: 'E5', x: 320, y: 298 });
    // A long table is its five tables end to end: the same x, each 52 tall and 52 apart.
    const a = map.tables.filter((table) => table.label.startsWith('A'));
    expect(new Set(a.map((table) => table.x))).toEqual(new Set([40]));
    expect(a.map((table) => table.y)).toEqual([90, 142, 194, 246, 298]);
    expect(map.landmarks.map(({ id: _id, ...landmark }) => landmark)).toEqual([
      { label: 'Premis', x: 92, y: 28, width: 168, height: 40, icon: 'prizes' },
      { label: 'Escenari', x: 268, y: 28, width: 168, height: 40, icon: 'stage' },
      { label: 'Barra', x: 180, y: 360, width: 344, height: 40, icon: 'bar' },
    ]);
    expect(map.areas).toEqual([]);
    expect([added.length, kept.length, removedTables, unchanged]).toEqual([25, 0, [], false]);
  });

  it('keeps the ids of the tables and landmarks it finds by label, and says which tables it would take off', () => {
    const first = quinaVenueMap(undefined, counting().ids).map;
    const a1 = first.tables[0];
    const strayId = normalizeTableId('zz9yx');
    if (a1 === undefined || strayId === undefined) throw new Error('No A1');
    const stray = { ...a1, id: strayId, label: '🌵' };
    const current: VenueMapContent = {
      ...first,
      tables: [{ ...a1, label: ' a1 ', x: 10 }, stray],
      areas: [{ id: newId('area'), label: 'Carpa', x: 0, y: 0, width: 100, height: 100 }],
    };
    const { ids, made } = counting();
    const plan = quinaVenueMap(current, ids);
    expect(plan.map.tables[0]).toMatchObject({ id: a1.id, label: 'A1', x: 40 });
    expect(plan.map.tables.some((table) => table.id === stray.id)).toBe(false);
    expect(plan.map.landmarks.map((landmark) => landmark.id)).toEqual(first.landmarks.map((landmark) => landmark.id));
    expect(plan.kept).toEqual(['A1']);
    expect(plan.added).toHaveLength(24);
    expect(made).toEqual({ tables: 24, landmarks: 0 });
    expect(plan.removedTables).toEqual([{ id: stray.id, label: '🌵' }]);
    expect(plan.removedOthers).toEqual(['Carpa']);
    expect(plan.unchanged).toBe(false);
  });

  it('saves through the API once, and a rerun over the saved map changes nothing and keeps every id', async () => {
    const owner = await person({ admin: true });
    const event = await createEvent(owner, 'Quina Musical');
    const read = async () => {
      const result = await call(`/events/${event.id}/venue-map`, { headers: owner.auth });
      expectStatus(result, 200);
      return VenueMap.parse(result.body);
    };
    const put = (map: VenueMapContent, version: number) =>
      call(`/events/${event.id}/venue-map`, {
        method: 'PUT',
        headers: { ...owner.auth, 'if-match': `"${String(version)}"` },
        json: map,
      });

    const { version: before, ...empty } = await read();
    const first = quinaVenueMap(empty, counting().ids);
    const saved = await put(first.map, before);
    expectStatus(saved, 200);
    expect(field(saved.body, 'version')).toBe(before + 1);

    const { version, ...content } = await read();
    const { ids, made } = counting();
    const again = quinaVenueMap(content, ids);
    expect(again.unchanged).toBe(true);
    expect(made).toEqual({ tables: 0, landmarks: 0 });
    expect(again.map).toEqual(first.map);
    // Saving it anyway writes nothing: the version stays.
    const resaved = await put(again.map, version);
    expectStatus(resaved, 200);
    expect(field(resaved.body, 'version')).toBe(version);

    // What quina's table picker reads: 25 tables by label, and the map with the bands.
    const tables = await call(`/events/${event.id}/tables`, { headers: owner.auth });
    expect(field(tables.body, 'tables')).toHaveLength(25);
    expect(field(tables.body, 'map', 'landmarks', 1)).toMatchObject({ label: 'Escenari', width: 168, height: 40 });
  });
});
