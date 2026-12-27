import { describe, expect, it } from 'vitest';

import { VenueMap } from '@comandes/contract';
import {
  isTableId,
  newTableId,
  normalizeTableId,
  PRINTED_TABLE_IDS,
  printedTableId,
  quinaVenueMap,
  validateVenueMap,
  type VenueIds,
  type VenueMapContent,
} from '@comandes/domain';

import { newId, randomBytes } from '../src/auth/crypto.ts';
import { person } from './event-fixtures.ts';
import { call, createEvent, expectStatus, field } from './helpers.ts';

/** New ids as the script makes them, counting how many it asked for. */
function counting() {
  const made = { tables: 0, landmarks: 0 };
  const ids: VenueIds = {
    table: (taken, label) => {
      made.tables += 1;
      return printedTableId(label, taken) ?? newTableId(randomBytes, taken);
    },
    landmark: () => {
      made.landmarks += 1;
      return newId('landmark');
    },
  };
  return { ids, made };
}

describe('the Quina venue', () => {
  it('is six columns, A to F from the left, numbered from the bar and all ending on one line there', () => {
    const { map, added, kept, removedTables, unchanged } = quinaVenueMap(undefined, counting().ids);
    expect(validateVenueMap(map).ok).toBe(true);
    expect([map.width, map.height]).toEqual([360, 485]);
    expect(map.tables.map((table) => table.label).join(' ')).toBe(
      'A1 A2 A3 A4 A5 B1 B2 B3 B4 B5 C1 C2 C3 C4 C5 D1 D2 D3 D4 D5 D6 E1 E2 E3 E4 E5 E6 F1 F2 F3 F4 F5 F6 F7',
    );
    expect(new Set(map.tables.map((table) => table.id)).size).toBe(34);
    expect(map.tables[0]).toMatchObject({
      label: 'A1',
      shape: 'rect',
      x: 30,
      y: 391.25,
      width: 50,
      height: 59.5,
      rotation: 0,
    });
    const column = (letter: string) => map.tables.filter((table) => table.label.startsWith(letter));
    // The tables of a column touch end to end, from the bar up. F's are shorter.
    expect(column('E').map((table) => table.y)).toEqual([391.25, 331.75, 272.25, 212.75, 153.25, 93.75]);
    expect(column('F').map((table) => table.y)).toEqual([395.5, 344.5, 293.5, 242.5, 191.5, 140.5, 89.5]);
    expect(new Set(column('F').map((table) => `${String(table.x)} ${String(table.height)}`))).toEqual(
      new Set(['330 51']),
    );
    // Every column starts on the same line at the bar; D, E and F reach the same one by the stage.
    const ends = ['A', 'B', 'C', 'D', 'E', 'F'].map((letter) => {
      const tables = column(letter);
      return [
        Math.max(...tables.map((table) => table.y + table.height / 2)),
        Math.min(...tables.map((table) => table.y - table.height / 2)),
      ];
    });
    expect(ends).toEqual([
      [421, 123.5],
      [421, 123.5],
      [421, 123.5],
      [421, 64],
      [421, 64],
      [421, 64],
    ]);
    expect(map.landmarks.map(({ id: _id, ...landmark }) => landmark)).toEqual([
      { label: 'Premis', x: 90, y: 28, width: 170, height: 40, icon: 'prizes' },
      { label: 'Escenari', x: 270, y: 28, width: 170, height: 40, icon: 'stage' },
      { label: 'Barra', x: 180, y: 457, width: 350, height: 40, icon: 'bar' },
    ]);
    expect(map.areas).toEqual([]);
    expect([added.length, kept.length, removedTables, unchanged]).toEqual([34, 0, [], false]);
  });

  it('restores only C5, using the printed id directly above C4 and level with B5 and D5', () => {
    const full = quinaVenueMap(undefined, counting().ids).map;
    const previous = { ...full, tables: full.tables.filter((table) => table.label !== 'C5') };
    const plan = quinaVenueMap(previous, counting().ids);
    expect(plan.added).toEqual(['C5']);
    expect(plan.kept).toHaveLength(33);
    expect(plan.removedTables).toEqual([]);
    expect(plan.removedOthers).toEqual([]);
    expect(plan.map).toEqual(full);
    expect(plan.map.tables.find((table) => table.label === 'C5')).toEqual({
      id: 'ktjck',
      label: 'C5',
      x: 150,
      y: 153.25,
      shape: 'rect',
      width: 50,
      height: 59.5,
      rotation: 0,
    });
  });

  it('gives a new table the id on its printed card, unless another table of the map has it already', () => {
    const printed = Object.values(PRINTED_TABLE_IDS);
    expect(printed.every((id) => isTableId(id))).toBe(true);
    expect(new Set(printed).size).toBe(printed.length);

    const fresh = quinaVenueMap(undefined, counting().ids).map;
    const idOf = (map: VenueMapContent, label: string) => map.tables.find((table) => table.label === label)?.id;
    expect(idOf(fresh, 'D6')).toBe('6bxp6');
    expect(idOf(fresh, 'F7')).toBe('h63z2');
    // A1 has no printed id here: it gets a fresh one.
    expect(printedTableId('A1', new Set())).toBeUndefined();

    const taken = normalizeTableId('yrjx6');
    const [a1] = fresh.tables;
    if (a1 === undefined || taken === undefined) throw new Error('No A1');
    const plan = quinaVenueMap({ ...fresh, tables: [{ ...a1, id: taken }] }, counting().ids);
    expect(idOf(plan.map, 'A1')).toBe('yrjx6');
    expect(idOf(plan.map, 'F1')).not.toBe('yrjx6');
    expect(idOf(plan.map, 'F2')).toBe('ztskg');
    expect(validateVenueMap(plan.map).ok).toBe(true);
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
    expect(plan.map.tables[0]).toMatchObject({ id: a1.id, label: 'A1', x: 30 });
    expect(plan.map.tables.some((table) => table.id === stray.id)).toBe(false);
    expect(plan.map.landmarks.map((landmark) => landmark.id)).toEqual(first.landmarks.map((landmark) => landmark.id));
    expect(plan.kept).toEqual(['A1']);
    expect(plan.added).toHaveLength(33);
    expect(made).toEqual({ tables: 33, landmarks: 0 });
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

    // What quina's table picker reads: 34 tables by label, and the map with the bands.
    const tables = await call(`/events/${event.id}/tables`, { headers: owner.auth });
    expect(field(tables.body, 'tables')).toHaveLength(34);
    expect(field(tables.body, 'map', 'landmarks', 1)).toMatchObject({ label: 'Escenari', width: 170, height: 40 });
  });
});
