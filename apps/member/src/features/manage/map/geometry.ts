import { labelKey, type AreaId, type LandmarkId, type TableId, type TableShape } from '@comandes/domain';

import { landmarkLayout, type LandmarkMetrics } from '@/ui/landmark.ts';

import type { Area, Landmark, VenueMapInput, VenueTable } from '../data/types.ts';

/**
 * The venue map builder's geometry, free of React Native so it's unit tested (test/map-geometry.test.ts).
 *
 * Coordinates are map units, drawn as 1 px at zoom 1, like a screen: (0, 0) top-left, x right, y down
 * (domain.md › Venue map). A table's `x`, `y` is its centre and it turns clockwise about it; an area's `x`, `y` is its
 * top-left corner; a landmark's is the centre of its pill, or of its band when it has a size.
 */
export type Draft = VenueMapInput;

export type ItemKind = 'table' | 'landmark' | 'area';
export interface ItemRef {
  readonly kind: ItemKind;
  readonly id: string;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The grid drawn on the canvas, and the step positions snap to. */
export const GRID = 20;
export const SNAP = 10;

/** The three table sizes of the mockup (Petita, Normal, Gran), per shape: width × height. */
export const TABLE_SIZES: Readonly<Record<TableShape, readonly (readonly [number, number])[]>> = {
  round: [
    [44, 44],
    [50, 50],
    [60, 60],
  ],
  rect: [
    [64, 44],
    [76, 44],
    [96, 44],
  ],
};

/** How the canvas draws landmarks, in map units: a pill 44 tall whose width follows the label, or the band's size. */
export const LANDMARK_METRICS: LandmarkMetrics = { fontSize: 15, height: 44, iconSize: 20, gap: 6, padding: 12 };

/** A band's smallest side, and the size a landmark gets when it becomes a band. */
export const MIN_BAND = 20;

export function snap(value: number, step = SNAP): number {
  return Math.round(value / step) * step;
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Degrees in [0, 360). */
export function normalizeRotation(degrees: number): number {
  const turned = degrees % 360;
  return turned < 0 ? turned + 360 : turned === 0 ? 0 : turned;
}

/** A rotation as people read it: −180° to +180°. */
export function signedRotation(degrees: number): number {
  const turned = normalizeRotation(degrees);
  return turned > 180 ? turned - 360 : turned;
}

/** Which size (0, 1, 2) a table's dimensions are closest to, for the size chips. */
export function sizeIndex(table: Pick<VenueTable, 'shape' | 'width' | 'height'>): number {
  const sizes = TABLE_SIZES[table.shape];
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  sizes.forEach(([width, height], index) => {
    const distance = Math.abs(width - table.width) + Math.abs(height - table.height);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

// Bounds and hit testing -------------------------------------------------------------------------------------------

/** The axis-aligned box a table covers once turned. */
export function tableBounds(table: Pick<VenueTable, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'shape'>): Rect {
  if (table.shape === 'round' && table.width === table.height) {
    return { x: table.x - table.width / 2, y: table.y - table.height / 2, width: table.width, height: table.height };
  }
  const radians = (table.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const halfWidth = (table.width / 2) * cos + (table.height / 2) * sin;
  const halfHeight = (table.width / 2) * sin + (table.height / 2) * cos;
  return { x: table.x - halfWidth, y: table.y - halfHeight, width: halfWidth * 2, height: halfHeight * 2 };
}

/** What a landmark covers: its band, or the pill around its label. */
export function landmarkBounds(landmark: Pick<Landmark, 'x' | 'y' | 'label' | 'width' | 'height'>): Rect {
  return landmarkLayout(landmark, LANDMARK_METRICS).box;
}

export function areaBounds(area: Pick<Area, 'x' | 'y' | 'width' | 'height'>): Rect {
  return { x: area.x, y: area.y, width: area.width, height: area.height };
}

export function boundsOf(draft: Draft, ref: ItemRef): Rect | undefined {
  switch (ref.kind) {
    case 'table': {
      const table = draft.tables.find((candidate) => candidate.id === ref.id);
      return table === undefined ? undefined : tableBounds(table);
    }
    case 'landmark': {
      const landmark = draft.landmarks.find((candidate) => candidate.id === ref.id);
      return landmark === undefined ? undefined : landmarkBounds(landmark);
    }
    case 'area': {
      const area = draft.areas.find((candidate) => candidate.id === ref.id);
      return area === undefined ? undefined : areaBounds(area);
    }
  }
}

export function union(rects: readonly Rect[]): Rect | undefined {
  if (rects.length === 0) return undefined;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function contains(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height;
}

/** A rectangle from two corners, in any order (a marquee). */
export function rectFrom(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/** Whether a point falls on a table, taking its shape and rotation into account. */
export function hitsTable(table: VenueTable, point: Point, slop = 0): boolean {
  const radians = (-table.rotation * Math.PI) / 180;
  const dx = point.x - table.x;
  const dy = point.y - table.y;
  const localX = dx * Math.cos(radians) - dy * Math.sin(radians);
  const localY = dx * Math.sin(radians) + dy * Math.cos(radians);
  const halfWidth = table.width / 2 + slop;
  const halfHeight = table.height / 2 + slop;
  if (table.shape === 'round') return (localX / halfWidth) ** 2 + (localY / halfHeight) ** 2 <= 1;
  return Math.abs(localX) <= halfWidth && Math.abs(localY) <= halfHeight;
}

/** The topmost thing under a point: tables over landmarks over areas, later ones over earlier ones. */
export function hitTest(draft: Draft, point: Point, slop = 4): ItemRef | undefined {
  for (const table of [...draft.tables].reverse()) {
    if (hitsTable(table, point, slop)) return { kind: 'table', id: table.id };
  }
  for (const landmark of [...draft.landmarks].reverse()) {
    if (contains(landmarkBounds(landmark), point)) return { kind: 'landmark', id: landmark.id };
  }
  const areas = draft.areas.filter((area) => contains(areaBounds(area), point));
  // The smallest area wins, so an area drawn inside another can still be picked.
  areas.sort((a, b) => a.width * a.height - b.width * b.height);
  const area = areas[0];
  return area === undefined ? undefined : { kind: 'area', id: area.id };
}

/** The tables and landmarks whose centre is inside a rectangle, and the areas wholly inside it. */
export function itemsInRect(draft: Draft, rect: Rect): ItemRef[] {
  const found: ItemRef[] = [];
  for (const table of draft.tables) if (contains(rect, table)) found.push({ kind: 'table', id: table.id });
  for (const landmark of draft.landmarks) {
    if (contains(rect, landmark)) found.push({ kind: 'landmark', id: landmark.id });
  }
  for (const area of draft.areas) {
    if (
      area.x >= rect.x &&
      area.y >= rect.y &&
      area.x + area.width <= rect.x + rect.width &&
      area.y + area.height <= rect.y + rect.height
    ) {
      found.push({ kind: 'area', id: area.id });
    }
  }
  return found;
}

/** The smallest area a point is in. */
export function areaAt(draft: Pick<Draft, 'areas'>, point: Point): AreaId | undefined {
  const areas = draft.areas.filter((area) => contains(areaBounds(area), point));
  areas.sort((a, b) => a.width * a.height - b.width * b.height);
  return areas[0]?.id;
}

export function sameRef(a: ItemRef, b: ItemRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export function hasRef(selection: readonly ItemRef[], ref: ItemRef): boolean {
  return selection.some((candidate) => sameRef(candidate, ref));
}

/** Adds a ref, or takes it out if it's there: shift-click. */
export function toggleRef(selection: readonly ItemRef[], ref: ItemRef): ItemRef[] {
  return hasRef(selection, ref) ? selection.filter((candidate) => !sameRef(candidate, ref)) : [...selection, ref];
}

// Changing the map ------------------------------------------------------------------------------------------------

/** A change to a table. `areaId: undefined` takes it out of its area. */
export type TablePatch = Partial<Omit<VenueTable, 'id' | 'areaId'>> & { readonly areaId?: AreaId | undefined };

function withTable(table: VenueTable, patch: TablePatch): VenueTable {
  const { areaId: _oldArea, ...rest } = table;
  const { areaId: newArea, ...changes } = patch;
  const next: VenueTable = { ...rest, ...changes };
  const areaId = 'areaId' in patch ? newArea : table.areaId;
  return areaId === undefined ? next : { ...next, areaId };
}

/** Changes one table. */
export function updateTable(draft: Draft, id: string, patch: TablePatch): Draft {
  return { ...draft, tables: draft.tables.map((table) => (table.id === id ? withTable(table, patch) : table)) };
}

export function updateLandmark(
  draft: Draft,
  id: string,
  patch: Partial<Omit<Landmark, 'id' | 'width' | 'height'>>,
): Draft {
  return {
    ...draft,
    landmarks: draft.landmarks.map((landmark) => (landmark.id === id ? { ...landmark, ...patch } : landmark)),
  };
}

/**
 * Makes a landmark a band of this size (both sides at least `MIN_BAND`, and no bigger than the map), or, with
 * `undefined`, a label at its point again. A band is kept on the map: its centre moves in if it would stick out.
 */
export function resizeLandmark(
  draft: Draft,
  id: string,
  size: { readonly width: number; readonly height: number } | undefined,
): Draft {
  return {
    ...draft,
    landmarks: draft.landmarks.map((landmark) => {
      if (landmark.id !== id) return landmark;
      const { width: _width, height: _height, ...point } = landmark;
      if (size === undefined) return point;
      const width = clamp(Math.round(size.width), MIN_BAND, draft.width);
      const height = clamp(Math.round(size.height), MIN_BAND, draft.height);
      return {
        ...point,
        x: clamp(landmark.x, width / 2, draft.width - width / 2),
        y: clamp(landmark.y, height / 2, draft.height - height / 2),
        width,
        height,
      };
    }),
  };
}

/** The band a landmark becomes: as wide as its pill (snapped up to the grid), and 40 tall. */
export function bandFor(landmark: Pick<Landmark, 'x' | 'y' | 'label'>): { width: number; height: number } {
  const pill = landmarkBounds(landmark);
  return { width: Math.ceil(pill.width / SNAP) * SNAP, height: 40 };
}

export function updateArea(draft: Draft, id: string, patch: Partial<Omit<Area, 'id'>>): Draft {
  return { ...draft, areas: draft.areas.map((area) => (area.id === id ? { ...area, ...patch } : area)) };
}

/**
 * Moves the selection by (dx, dy) from where it was in `from` (the map when the drag began), snapping each item's
 * anchor to the grid and keeping it on the map. Tables that end up inside an area join it; outside every area, they
 * leave theirs. Areas carry nothing with them: their tables are moved by selecting them too.
 */
export function moveItems(
  from: Draft,
  selection: readonly ItemRef[],
  dx: number,
  dy: number,
  options: { readonly snap?: boolean } = {},
): Draft {
  const step = options.snap === false ? 1 : SNAP;
  const place = (value: number, low: number, high: number) => clamp(snap(value, step), low, Math.max(low, high));
  const areas = from.areas.map((area) =>
    hasRef(selection, { kind: 'area', id: area.id })
      ? {
          ...area,
          x: place(area.x + dx, 0, from.width - area.width),
          y: place(area.y + dy, 0, from.height - area.height),
        }
      : area,
  );
  const tables = from.tables.map((table) => {
    if (!hasRef(selection, { kind: 'table', id: table.id })) return table;
    const x = place(table.x + dx, table.width / 2, from.width - table.width / 2);
    const y = place(table.y + dy, table.height / 2, from.height - table.height / 2);
    return withTable(table, { x, y, areaId: areaAt({ areas }, { x, y }) });
  });
  // A band stays whole on the map; a label's point stays on it.
  const landmarks = from.landmarks.map((landmark) =>
    hasRef(selection, { kind: 'landmark', id: landmark.id })
      ? {
          ...landmark,
          x: place(landmark.x + dx, (landmark.width ?? 0) / 2, from.width - (landmark.width ?? 0) / 2),
          y: place(landmark.y + dy, (landmark.height ?? 0) / 2, from.height - (landmark.height ?? 0) / 2),
        }
      : landmark,
  );
  return { ...from, tables, landmarks, areas };
}

export type AlignEdge = 'left' | 'centerX' | 'right' | 'top' | 'middle' | 'bottom';

/** Lines the selection up on one edge (or centre) of the box around it. Positions snap only if the edge does. */
export function align(draft: Draft, selection: readonly ItemRef[], edge: AlignEdge): Draft {
  const boxes = selection.flatMap((ref) => {
    const box = boundsOf(draft, ref);
    return box === undefined ? [] : [{ ref, box }];
  });
  const group = union(boxes.map((item) => item.box));
  if (group === undefined || boxes.length < 2) return draft;
  let next = draft;
  for (const { ref, box } of boxes) {
    let dx = 0;
    let dy = 0;
    switch (edge) {
      case 'left':
        dx = group.x - box.x;
        break;
      case 'centerX':
        dx = group.x + group.width / 2 - (box.x + box.width / 2);
        break;
      case 'right':
        dx = group.x + group.width - (box.x + box.width);
        break;
      case 'top':
        dy = group.y - box.y;
        break;
      case 'middle':
        dy = group.y + group.height / 2 - (box.y + box.height / 2);
        break;
      case 'bottom':
        dy = group.y + group.height - (box.y + box.height);
        break;
    }
    next = moveItems(next, [ref], dx, dy, { snap: false });
  }
  return next;
}

/** Spaces the selection's centres evenly between the first and the last, along one axis. */
export function distribute(draft: Draft, selection: readonly ItemRef[], axis: 'x' | 'y'): Draft {
  const items = selection.flatMap((ref) => {
    const box = boundsOf(draft, ref);
    return box === undefined ? [] : [{ ref, centre: axis === 'x' ? box.x + box.width / 2 : box.y + box.height / 2 }];
  });
  if (items.length < 3) return draft;
  items.sort((a, b) => a.centre - b.centre);
  const first = items[0]?.centre ?? 0;
  const last = items.at(-1)?.centre ?? 0;
  const gap = (last - first) / (items.length - 1);
  let next = draft;
  items.forEach((item, index) => {
    const delta = first + gap * index - item.centre;
    next = moveItems(next, [item.ref], axis === 'x' ? delta : 0, axis === 'y' ? delta : 0, { snap: false });
  });
  return next;
}

/** The first whole number from 1 that no table uses as its label: what a new table is called. */
export function nextLabel(tables: readonly Pick<VenueTable, 'label'>[], after = 0): string {
  const used = new Set(tables.map((table) => labelKey(table.label)));
  let n = after + 1;
  while (used.has(String(n))) n += 1;
  return String(n);
}

export function labelTaken(tables: readonly Pick<VenueTable, 'id' | 'label'>[], id: string, label: string): boolean {
  const key = labelKey(label);
  return tables.some((table) => table.id !== id && labelKey(table.label) === key);
}

export interface NewIds {
  readonly table: (taken: ReadonlySet<string>) => TableId;
  readonly landmark: () => LandmarkId;
  readonly area: () => AreaId;
}

function overlaps(a: Rect, b: Rect, margin: number): boolean {
  return (
    a.x < b.x + b.width + margin &&
    b.x < a.x + a.width + margin &&
    a.y < b.y + b.height + margin &&
    b.y < a.y + a.height + margin
  );
}

/**
 * The snapped point nearest to `at` where a piece of this size touches no table or landmark: rings of grid steps
 * around it, so a new table never lands on top of another.
 */
export function freeSpot(draft: Draft, at: Point, width: number, height: number, margin = 6): Point {
  const taken = [
    ...draft.tables.map((table) => tableBounds(table)),
    ...draft.landmarks.map((item) => landmarkBounds(item)),
  ];
  const place = (x: number, y: number): Point => ({
    x: clamp(snap(x), width / 2, draft.width - width / 2),
    y: clamp(snap(y), height / 2, draft.height - height / 2),
  });
  const free = (point: Point) =>
    !taken.some((box) => overlaps({ x: point.x - width / 2, y: point.y - height / 2, width, height }, box, margin));
  const start = place(at.x, at.y);
  if (free(start)) return start;
  for (let ring = 1; ring <= 30; ring += 1) {
    for (let dx = -ring; dx <= ring; dx += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const point = place(at.x + dx * SNAP * 2, at.y + dy * SNAP * 2);
        if (free(point)) return point;
      }
    }
  }
  return start;
}

/** Places a new table near a point (snapped, clear of the others), with the next free label, in its area. */
export function addTable(draft: Draft, shape: TableShape, at: Point, ids: NewIds): { draft: Draft; ref: ItemRef } {
  const [width, height] = TABLE_SIZES[shape][1] ?? [50, 50];
  const id = ids.table(new Set(draft.tables.map((table) => table.id)));
  const { x, y } = freeSpot(draft, at, width, height);
  const areaId = areaAt(draft, { x, y });
  const table: VenueTable = {
    id,
    label: nextLabel(draft.tables),
    shape,
    x,
    y,
    width,
    height,
    rotation: 0,
    ...(areaId === undefined ? {} : { areaId }),
  };
  return { draft: { ...draft, tables: [...draft.tables, table] }, ref: { kind: 'table', id } };
}

export function addLandmark(draft: Draft, label: string, at: Point, ids: NewIds): { draft: Draft; ref: ItemRef } {
  const id = ids.landmark();
  const landmark: Landmark = {
    id,
    label,
    x: clamp(snap(at.x), 0, draft.width),
    y: clamp(snap(at.y), 0, draft.height),
    icon: 'pin',
  };
  return { draft: { ...draft, landmarks: [...draft.landmarks, landmark] }, ref: { kind: 'landmark', id } };
}

export function addArea(draft: Draft, label: string, at: Point, ids: NewIds): { draft: Draft; ref: ItemRef } {
  const id = ids.area();
  const width = Math.min(160, draft.width);
  const height = Math.min(200, draft.height);
  const area: Area = {
    id,
    label,
    x: clamp(snap(at.x - width / 2), 0, draft.width - width),
    y: clamp(snap(at.y - height / 2), 0, draft.height - height),
    width,
    height,
  };
  return { draft: { ...draft, areas: [...draft.areas, area] }, ref: { kind: 'area', id } };
}

/**
 * Copies the selection a little down and to the right. Copied tables get new ids (ids are forever, never reused)
 * and the next free labels; landmarks and areas keep their names. Returns the copies as the new selection.
 */
export function duplicate(
  draft: Draft,
  selection: readonly ItemRef[],
  ids: NewIds,
  offset = 30,
): { draft: Draft; selection: ItemRef[] } {
  const copies: ItemRef[] = [];
  const taken = new Set(draft.tables.map((table) => table.id));
  const tables = [...draft.tables];
  const landmarks = [...draft.landmarks];
  const areas = [...draft.areas];
  let lastLabel = 0;
  for (const ref of selection) {
    if (ref.kind === 'table') {
      const table = draft.tables.find((candidate) => candidate.id === ref.id);
      if (table === undefined) continue;
      const id = ids.table(taken);
      taken.add(id);
      const label = nextLabel(tables, lastLabel);
      lastLabel = Number(label);
      const x = clamp(table.x + offset, table.width / 2, draft.width - table.width / 2);
      const y = clamp(table.y + offset, table.height / 2, draft.height - table.height / 2);
      tables.push(withTable({ ...table, id, label }, { x, y, areaId: areaAt(draft, { x, y }) }));
      copies.push({ kind: 'table', id });
    } else if (ref.kind === 'landmark') {
      const landmark = draft.landmarks.find((candidate) => candidate.id === ref.id);
      if (landmark === undefined) continue;
      const id = ids.landmark();
      landmarks.push({
        ...landmark,
        id,
        x: clamp(landmark.x + offset, (landmark.width ?? 0) / 2, draft.width - (landmark.width ?? 0) / 2),
        y: clamp(landmark.y + offset, (landmark.height ?? 0) / 2, draft.height - (landmark.height ?? 0) / 2),
      });
      copies.push({ kind: 'landmark', id });
    } else {
      const area = draft.areas.find((candidate) => candidate.id === ref.id);
      if (area === undefined) continue;
      const id = ids.area();
      areas.push({
        ...area,
        id,
        x: clamp(area.x + offset, 0, draft.width - area.width),
        y: clamp(area.y + offset, 0, draft.height - area.height),
      });
      copies.push({ kind: 'area', id });
    }
  }
  return { draft: { ...draft, tables, landmarks, areas }, selection: copies };
}

/** Takes the selection out. Tables of a removed area stay, without an area. */
export function removeItems(draft: Draft, selection: readonly ItemRef[]): Draft {
  const gone = (kind: ItemKind, id: string) => hasRef(selection, { kind, id });
  const areas = draft.areas.filter((area) => !gone('area', area.id));
  const remaining = new Set(areas.map((area) => area.id));
  const tables = draft.tables
    .filter((table) => !gone('table', table.id))
    .map((table) =>
      table.areaId !== undefined && !remaining.has(table.areaId) ? withTable(table, { areaId: undefined }) : table,
    );
  return { ...draft, tables, landmarks: draft.landmarks.filter((landmark) => !gone('landmark', landmark.id)), areas };
}

// The view: pan and zoom -------------------------------------------------------------------------------------------

export interface View {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;

/** Where a point of the screen (inside the canvas) is on the map. */
export function toMap(view: View, point: Point): Point {
  return { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
}

/** The whole map in the canvas, centred, with a margin. */
export function fitView(
  map: Pick<Draft, 'width' | 'height'>,
  canvas: { width: number; height: number },
  margin = 16,
): View {
  const scale = clamp(
    Math.min((canvas.width - margin * 2) / map.width, (canvas.height - margin * 2) / map.height),
    MIN_SCALE,
    MAX_SCALE,
  );
  return { scale, x: (canvas.width - map.width * scale) / 2, y: (canvas.height - map.height * scale) / 2 };
}

/** Zooms by a factor about a point of the canvas, which stays put under the finger or the pointer. */
export function zoomAt(view: View, factor: number, focal: Point): View {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const applied = scale / view.scale;
  return { scale, x: focal.x - (focal.x - view.x) * applied, y: focal.y - (focal.y - view.y) * applied };
}

// Undo ------------------------------------------------------------------------------------------------------------

export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
}

export const HISTORY_LIMIT = 60;

export function startHistory<T>(present: T): History<T> {
  return { past: [], present, future: [] };
}

/** A new state that can be undone. Pushing what's already there changes nothing. */
export function push<T>(history: History<T>, next: T): History<T> {
  if (next === history.present) return history;
  return { past: [...history.past, history.present].slice(-HISTORY_LIMIT), present: next, future: [] };
}

/** A state that replaces the present without a new undo step: the frames of a drag, before it ends. */
export function replacePresent<T>(history: History<T>, next: T): History<T> {
  return { ...history, present: next };
}

export function undo<T>(history: History<T>): History<T> {
  const previous = history.past.at(-1);
  if (previous === undefined) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: history.future.slice(1) };
}

export function canUndo(history: History<unknown>): boolean {
  return history.past.length > 0;
}

export function canRedo(history: History<unknown>): boolean {
  return history.future.length > 0;
}
