/**
 * How the read-only venue map (TablePicker.tsx › VenueMapView) fits its box, and where an area's name goes, free of
 * React Native so it's unit tested (test/map-layout.test.ts).
 *
 * The map fits the width it's given, as the Quina's map was drawn to (360 units, every table 44 pt or more on a 360 pt
 * phone), and never grows taller than a share of the screen (a tablet). It's only wider than its box when fitting
 * would make a table smaller than a finger (44 pt): then it scrolls sideways, and says so.
 */
export const MIN_TABLE_POINTS = 44;

export interface MapFit {
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  /** Wider than the box: it scrolls sideways (and the screen says so). */
  readonly scrolls: boolean;
}

export function fitMap(input: {
  readonly mapWidth: number;
  readonly mapHeight: number;
  /** The smallest side of the smallest table, in map units; Infinity with no tables. */
  readonly smallestTable: number;
  /** The box's width, in points. */
  readonly available: number;
  /** The tallest it may be, in points. */
  readonly maxHeight: number;
}): MapFit {
  const { mapWidth, mapHeight, smallestTable, available, maxHeight } = input;
  const fingers = Number.isFinite(smallestTable) && smallestTable > 0 ? MIN_TABLE_POINTS / smallestTable : 0;
  const scale = Math.max(fingers, Math.min(available / mapWidth, maxHeight / mapHeight));
  const width = mapWidth * scale;
  return { scale, width, height: mapHeight * scale, scrolls: width > available + 0.5 };
}

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** A table's footprint, whatever its rotation: the square around its longest side, centred on it. */
export function tableFootprint(table: {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}): Box {
  const side = Math.max(table.width, table.height);
  return { x: table.x - side / 2, y: table.y - side / 2, width: side, height: side };
}

/**
 * Where an area's name goes so it never sits under a table: inside the area, at its top-left, top-right, bottom-left
 * or bottom-right corner, or just above it; the first that's clear of every table (each with `margin` around it) and
 * inside the map. Undefined when none is: the name then isn't drawn on the map (screen readers still hear the tables,
 * and the picker's chips name the area).
 */
export function areaLabelSpot(input: {
  readonly area: Box;
  /** The name's size, in map units. */
  readonly label: { readonly width: number; readonly height: number };
  readonly tables: readonly Box[];
  readonly map: { readonly width: number; readonly height: number };
  /** Space kept from the area's edge and around tables, in map units. */
  readonly margin: number;
}): { readonly x: number; readonly y: number } | undefined {
  const { area, label, tables, map, margin } = input;
  const left = area.x + margin;
  const right = area.x + area.width - margin - label.width;
  const top = area.y + margin;
  const bottom = area.y + area.height - margin - label.height;
  const candidates = [
    { x: left, y: top },
    { x: right, y: top },
    { x: left, y: bottom },
    { x: right, y: bottom },
    { x: area.x, y: area.y - label.height - margin },
  ];
  const grown = tables.map((table) => ({
    x: table.x - margin,
    y: table.y - margin,
    width: table.width + margin * 2,
    height: table.height + margin * 2,
  }));
  return candidates.find((spot) => {
    const box = { ...spot, width: label.width, height: label.height };
    const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= map.width && box.y + box.height <= map.height;
    return inside && !grown.some((table) => overlaps(box, table));
  });
}
