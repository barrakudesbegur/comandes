import { describe, expect, it } from 'vitest';

import { QUINA_VENUE } from '@comandes/domain';

import {
  areaLabelSpot,
  fitMap,
  MIN_TABLE_POINTS,
  tableFootprint,
} from '../src/features/selling/checkout/map-layout.ts';

const quina = {
  mapWidth: QUINA_VENUE.width,
  mapHeight: QUINA_VENUE.height,
  smallestTable: Math.min(QUINA_VENUE.table.width, ...QUINA_VENUE.columns.map((column) => column.tableHeight)),
};

describe('fitting the map', () => {
  it('fits the Quina map to a 360 pt phone, every table a finger wide, with no scrolling', () => {
    const fit = fitMap({ ...quina, available: 360, maxHeight: 800 * 0.6 });
    expect(fit.scrolls).toBe(false);
    // 485 units tall, so the height's cap (480 pt) takes 1 % off the width.
    expect(fit.height).toBeCloseTo(480);
    expect(fit.width).toBeGreaterThan(355);
    expect(quina.smallestTable * fit.scale).toBeGreaterThanOrEqual(MIN_TABLE_POINTS);
  });

  it('keeps every table a finger wide on a short phone, past the height’s cap but with no scrolling', () => {
    const fit = fitMap({ ...quina, available: 360, maxHeight: 640 * 0.6 });
    expect(quina.smallestTable * fit.scale).toBeCloseTo(MIN_TABLE_POINTS);
    expect(fit.width).toBeLessThan(360);
    expect(fit.scrolls).toBe(false);
  });

  it('fits a wider phone too, and caps the height on a tablet', () => {
    expect(fitMap({ ...quina, available: 357, maxHeight: 511 }).scrolls).toBe(false);
    const tablet = fitMap({ ...quina, available: 800, maxHeight: 500 });
    expect(tablet.height).toBeCloseTo(500);
    expect(tablet.width).toBeLessThan(800);
    expect(tablet.scrolls).toBe(false);
  });

  it('scrolls only when fitting would make a table smaller than a finger', () => {
    const tiny = fitMap({ mapWidth: 320, mapHeight: 112, smallestTable: 12, available: 357, maxHeight: 500 });
    expect(tiny.scale).toBeCloseTo(MIN_TABLE_POINTS / 12);
    expect(tiny.scrolls).toBe(true);
  });

  it('fits a map with no tables to its box', () => {
    const empty = fitMap({ mapWidth: 200, mapHeight: 100, smallestTable: Infinity, available: 300, maxHeight: 500 });
    expect(empty).toEqual({ scale: 1.5, width: 300, height: 150, scrolls: false });
  });
});

describe('placing an area’s name', () => {
  const map = { width: 320, height: 112 };
  const area = { x: 8, y: 78, width: 304, height: 26 };
  const label = { width: 60, height: 8 };

  it('takes the area’s top-left corner when no table is there', () => {
    expect(areaLabelSpot({ area, label, tables: [], map, margin: 1 })).toEqual({ x: 9, y: 79 });
  });

  it('moves away from a table on the corner, never under it', () => {
    // A table at the area's top-left: the name goes to the top-right corner.
    const table = tableFootprint({ x: 20, y: 84, width: 12, height: 12 });
    expect(areaLabelSpot({ area, label, tables: [table], map, margin: 1 })).toEqual({ x: 251, y: 79 });
  });

  it('goes just above the area when every corner is taken, and nowhere when that is too', () => {
    const corners = [
      { x: 14, y: 84 },
      { x: 300, y: 84 },
      { x: 14, y: 99 },
      { x: 300, y: 99 },
    ].map((centre) => tableFootprint({ ...centre, width: 10, height: 10 }));
    expect(areaLabelSpot({ area, label, tables: corners, map, margin: 1 })).toEqual({ x: 8, y: 69 });
    const above = tableFootprint({ x: 30, y: 70, width: 10, height: 10 });
    expect(areaLabelSpot({ area, label, tables: [...corners, above], map, margin: 1 })).toBeUndefined();
  });

  it('counts a rotated table by the square around its longest side', () => {
    expect(tableFootprint({ x: 50, y: 50, width: 40, height: 10 })).toEqual({ x: 30, y: 30, width: 40, height: 40 });
  });
});
