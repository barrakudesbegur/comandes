import { describe, expect, it } from 'vitest';

import { exampleId } from '@comandes/contract';
import { normalizeTableId, type AreaId, type LandmarkId, type TableId } from '@comandes/domain';

import {
  type Draft,
  type NewIds,
  addTable,
  align,
  bandFor,
  distribute,
  duplicate,
  fitView,
  hitTest,
  itemsInRect,
  labelTaken,
  landmarkBounds,
  moveItems,
  nextLabel,
  normalizeRotation,
  push,
  redo,
  removeItems,
  replacePresent,
  resizeLandmark,
  signedRotation,
  sizeIndex,
  snap,
  startHistory,
  tableBounds,
  toMap,
  undo,
  zoomAt,
} from '../src/features/manage/map/geometry.ts';

function tableId(code: string): TableId {
  const id = normalizeTableId(code);
  if (id === undefined) throw new Error(`Bad table id ${code}`);
  return id;
}

const carpa: AreaId = exampleId('area', 1);
const fora: AreaId = exampleId('area', 2);
const barra: LandmarkId = exampleId('landmark', 1);

const one = {
  id: tableId('aaaaa'),
  label: '1',
  shape: 'round' as const,
  x: 80,
  y: 130,
  width: 50,
  height: 50,
  rotation: 0,
  areaId: carpa,
};
const cactus = {
  id: tableId('ccccc'),
  label: '🌵',
  shape: 'rect' as const,
  x: 300,
  y: 200,
  width: 76,
  height: 44,
  rotation: 0,
  areaId: carpa,
};

const map: Draft = {
  width: 700,
  height: 690,
  areas: [
    { id: carpa, label: 'Carpa', x: 16, y: 16, width: 520, height: 460 },
    { id: fora, label: 'Zona descoberta', x: 16, y: 496, width: 520, height: 178 },
  ],
  landmarks: [{ id: barra, label: 'Barra', x: 276, y: 440, icon: 'bar' }],
  tables: [one, { ...one, id: tableId('bbbbb'), label: '2', x: 160, y: 140 }, cactus],
};

const t = (index: number) => ({ kind: 'table' as const, id: map.tables[index]?.id ?? '' });

function ids(): NewIds {
  let n = 0;
  const codes = ['ddddd', 'eeeee', 'fffff', 'ggggg'];
  return {
    table: (taken) => {
      let id: TableId;
      do {
        id = tableId(codes[n] ?? 'zzzzz');
        n += 1;
      } while (taken.has(id));
      return id;
    },
    landmark: () => exampleId('landmark', 9),
    area: () => exampleId('area', 9),
  };
}

describe('snapping', () => {
  it('rounds to the 10-unit step, and to any step given', () => {
    expect(snap(84)).toBe(80);
    expect(snap(85)).toBe(90);
    expect(snap(-14)).toBe(-10);
    expect(snap(33, 20)).toBe(40);
  });

  it('snaps what is dragged, keeps it on the map, and moves tables into the area they land in', () => {
    const moved = moveItems(map, [t(0)], 3, 377);
    const table = moved.tables[0];
    expect(table).toMatchObject({ x: 80, y: 510, areaId: fora });
    const off = moveItems(map, [t(0)], -500, -500);
    expect(off.tables[0]).toMatchObject({ x: 25, y: 25 });
    // Untouched things are the same objects, so React keeps them.
    expect(moved.tables[1]).toBe(map.tables[1]);
  });

  it('takes a table out of its area when it is dragged outside every area', () => {
    const moved = moveItems(map, [t(1)], 450, 0);
    expect(moved.tables[1]?.x).toBe(610);
    expect(moved.tables[1]?.areaId).toBeUndefined();
  });
});

describe('aligning and distributing', () => {
  it('lines tables up on the left edge of the box around them', () => {
    const aligned = align(map, [t(0), t(2)], 'left');
    const left = (index: number) => {
      const table = aligned.tables[index];
      return table === undefined ? Number.NaN : tableBounds(table).x;
    };
    expect(left(0)).toBe(55);
    expect(left(2)).toBe(55);
    expect(aligned.tables[2]?.x).toBe(93);
  });

  it('centres them on one horizontal line', () => {
    const aligned = align(map, [t(0), t(1), t(2)], 'middle');
    const centres = aligned.tables.map((table) => table.y);
    expect(new Set(centres).size).toBe(1);
  });

  it('needs two things to align and three to distribute', () => {
    expect(align(map, [t(0)], 'left')).toBe(map);
    expect(distribute(map, [t(0), t(1)], 'x')).toBe(map);
  });

  it('spaces centres evenly between the first and the last', () => {
    const spread = distribute(map, [t(2), t(0), t(1)], 'x');
    expect(spread.tables.map((table) => table.x)).toEqual([80, 190, 300]);
  });
});

describe('duplicating', () => {
  it('copies tables with new ids, the next free labels and an offset', () => {
    const { draft, selection } = duplicate(map, [t(0), t(1)], ids());
    expect(draft.tables).toHaveLength(5);
    const copies = draft.tables.slice(3);
    expect(copies.map((table) => table.label)).toEqual(['3', '4']);
    expect(copies.map((table) => table.id)).toEqual(['ddddd', 'eeeee']);
    expect(copies[0]).toMatchObject({ x: 110, y: 160, shape: 'round', areaId: carpa });
    expect(selection).toEqual([
      { kind: 'table', id: 'ddddd' },
      { kind: 'table', id: 'eeeee' },
    ]);
  });

  it('never reuses an id, even one that is taken', () => {
    const taken: Draft = { ...map, tables: [...map.tables, { ...one, id: tableId('ddddd'), label: '9' }] };
    const { draft } = duplicate(taken, [t(0)], ids());
    expect(draft.tables.at(-1)?.id).toBe('eeeee');
  });

  it('never drops a new table on top of another', () => {
    const { draft } = addTable(map, 'round', { x: 82, y: 131 }, ids());
    const added = draft.tables.at(-1);
    expect(added?.label).toBe('3');
    expect(hitTest(map, { x: added?.x ?? 0, y: added?.y ?? 0 }, 0)?.kind).not.toBe('table');
    expect(Math.abs((added?.x ?? 0) - 82) + Math.abs((added?.y ?? 0) - 131)).toBeLessThan(120);
  });

  it('adds a new table snapped, with the first free label, in its area', () => {
    const { draft, ref } = addTable(map, 'rect', { x: 412, y: 563 }, ids());
    expect(ref).toEqual({ kind: 'table', id: 'ddddd' });
    expect(draft.tables.at(-1)).toMatchObject({ label: '3', x: 410, y: 560, width: 76, height: 44, areaId: fora });
  });
});

describe('labels', () => {
  it('finds the first free number and spots a taken label, ignoring case and spaces', () => {
    expect(nextLabel(map.tables)).toBe('3');
    expect(nextLabel([])).toBe('1');
    expect(labelTaken(map.tables, 'x', ' 🌵 ')).toBe(true);
    expect(labelTaken(map.tables, map.tables[2]?.id ?? '', '🌵')).toBe(false);
  });
});

describe('removing', () => {
  it('leaves the tables of a removed area without an area', () => {
    const next = removeItems(map, [{ kind: 'area', id: carpa }, t(1)]);
    expect(next.areas).toHaveLength(1);
    expect(next.tables).toHaveLength(2);
    expect(next.tables.every((table) => table.areaId === undefined)).toBe(true);
  });
});

describe('hit testing and the marquee', () => {
  it('finds tables over landmarks over areas, and respects rotation', () => {
    expect(hitTest(map, { x: 82, y: 128 })).toEqual(t(0));
    expect(hitTest(map, { x: 276, y: 440 })).toEqual({ kind: 'landmark', id: barra });
    expect(hitTest(map, { x: 500, y: 300 })).toEqual({ kind: 'area', id: carpa });
    expect(hitTest(map, { x: 690, y: 10 })).toBeUndefined();
    const turned: Draft = { ...map, tables: [{ ...cactus, rotation: 90 }] };
    expect(hitTest(turned, { x: 300, y: 232 }, 0)).toEqual(t(2));
    expect(hitTest(turned, { x: 334, y: 200 }, 0)?.kind).not.toBe('table');
  });

  it('picks what the marquee covers', () => {
    expect(itemsInRect(map, { x: 0, y: 100, width: 200, height: 100 })).toEqual([t(0), t(1)]);
  });
});

describe('landmarks as bands', () => {
  const stage = { id: exampleId('landmark', 2), label: 'Escenari', x: 268, y: 28, width: 168, height: 40 };
  const venue: Draft = { ...map, width: 360, height: 388, landmarks: [...map.landmarks, stage] };
  const lmk = { kind: 'landmark' as const, id: stage.id };

  it('covers its band, so a tap anywhere on it picks it', () => {
    expect(landmarkBounds(stage)).toEqual({ x: 184, y: 8, width: 168, height: 40 });
    expect(hitTest(venue, { x: 190, y: 12 }, 0)).toEqual(lmk);
    expect(hitTest(venue, { x: 350, y: 44 }, 0)).toEqual(lmk);
  });

  it('becomes a band as wide as its pill, and a label again, keeping everything else', () => {
    const barraPill = landmarkBounds({ label: 'Barra', x: 276, y: 440 });
    expect(bandFor({ label: 'Barra', x: 276, y: 440 })).toEqual({
      width: Math.ceil(barraPill.width / 10) * 10,
      height: 40,
    });
    const banded = resizeLandmark(map, barra, { width: 344, height: 40 });
    expect(banded.landmarks[0]).toEqual({
      id: barra,
      label: 'Barra',
      x: 276,
      y: 440,
      icon: 'bar',
      width: 344,
      height: 40,
    });
    expect(resizeLandmark(banded, barra, undefined).landmarks[0]).toEqual(map.landmarks[0]);
  });

  it('never grows past the map or under the smallest band, and moves in to stay on it', () => {
    const wide = resizeLandmark(venue, stage.id, { width: 400, height: 5 }).landmarks[1];
    expect(wide).toMatchObject({ width: 360, height: 20, x: 180, y: 28 });
    const moved = moveItems(venue, [lmk], 200, -100).landmarks[1];
    // Its right end at the map's edge, its top at the top.
    expect(moved).toMatchObject({ x: 276, y: 20, width: 168, height: 40 });
  });

  it('keeps its size when duplicated', () => {
    const copy = duplicate(venue, [lmk], ids()).draft.landmarks.at(-1);
    expect(copy).toMatchObject({ label: 'Escenari', width: 168, height: 40 });
  });
});

describe('rotation and sizes', () => {
  it('keeps degrees in [0, 360) and reads them signed', () => {
    expect(normalizeRotation(-15)).toBe(345);
    expect(normalizeRotation(375)).toBe(15);
    expect(signedRotation(345)).toBe(-15);
    expect(signedRotation(180)).toBe(180);
  });

  it('knows which size chip a table is', () => {
    expect(sizeIndex({ shape: 'round', width: 60, height: 60 })).toBe(2);
    expect(sizeIndex({ shape: 'rect', width: 64, height: 44 })).toBe(0);
  });

  it('turns a rectangle’s box with it', () => {
    const box = tableBounds({ x: 100, y: 100, width: 80, height: 40, rotation: 90, shape: 'rect' });
    expect(box.width).toBeCloseTo(40);
    expect(box.height).toBeCloseTo(80);
  });
});

describe('the view', () => {
  it('fits the map in the canvas, and zooms about the pointer', () => {
    const view = fitView({ width: 700, height: 690 }, { width: 372, height: 400 });
    expect(view.scale).toBeCloseTo(340 / 700);
    const focal = { x: 200, y: 150 };
    const before = toMap(view, focal);
    const zoomed = zoomAt(view, 2, focal);
    const after = toMap(zoomed, focal);
    expect(after.x).toBeCloseTo(before.x);
    expect(after.y).toBeCloseTo(before.y);
    expect(zoomAt(view, 100, focal).scale).toBe(4);
  });
});

describe('undo', () => {
  it('undoes and redoes, and a new change drops what was undone', () => {
    const a = map;
    const b = moveItems(a, [t(0)], 20, 0);
    const c = moveItems(b, [t(0)], 20, 0);
    let history = push(push(startHistory(a), b), c);
    history = undo(history);
    expect(history.present).toBe(b);
    history = redo(history);
    expect(history.present).toBe(c);
    history = undo(undo(history));
    expect(history.present).toBe(a);
    expect(undo(history)).toBe(history);
    history = push(history, c);
    expect(history.future).toEqual([]);
  });

  it('makes a whole drag one step', () => {
    let history = startHistory(map);
    const start = history.present;
    history = replacePresent(history, moveItems(start, [t(0)], 10, 0));
    history = replacePresent(history, moveItems(start, [t(0)], 40, 0));
    history = push({ ...history, present: start }, history.present);
    expect(history.past).toEqual([map]);
    expect(undo(history).present).toBe(map);
  });
});
