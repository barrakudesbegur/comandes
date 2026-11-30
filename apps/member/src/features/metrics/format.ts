import type { PaymentMethod } from '@comandes/domain';

import { ms } from './strings.ts';

/**
 * How the metrics read (Metrics.dc.html): shares that add up to 100, bars measured from zero, durations in minutes,
 * the clock time. Free of React Native, so it's unit tested (test/metrics-format.test.ts).
 */

/**
 * Whole percentages of a total that always add up to 100 (largest remainder): 1, 1, 1 reads 33, 33, 34 instead of a
 * misleading 33, 33, 33. Negative values count as 0; when everything is 0, every share is 0.
 */
export function shares(values: readonly number[]): number[] {
  const clean = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const total = clean.reduce((sum, value) => sum + value, 0);
  if (total === 0) return clean.map(() => 0);
  const exact = clean.map((value) => (value / total) * 100);
  const floors = exact.map((value) => Math.floor(value));
  let left = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => (b.remainder === a.remainder ? a.index - b.index : b.remainder - a.remainder));
  const result = [...floors];
  for (const { index } of order) {
    if (left <= 0) break;
    if ((clean[index] ?? 0) === 0) continue;
    result[index] = (result[index] ?? 0) + 1;
    left -= 1;
  }
  return result;
}

/** «38%», as the mockup writes it. */
export function percentLabel(share: number): string {
  return `${String(Math.round(share))}%`;
}

/**
 * A bar's length as a percentage of the longest one, measured from zero (an honest bar: no cut baseline). A value
 * above zero always shows a sliver (2 %), so it's never mistaken for nothing.
 */
export function barWidth(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || value <= 0 || max <= 0) return 0;
  const width = Math.min(100, (value / max) * 100);
  return Math.max(2, Math.round(width * 10) / 10);
}

/** Every bar of a chart: each value against the largest. */
export function barWidths(values: readonly number[]): number[] {
  const max = Math.max(0, ...values);
  return values.map((value) => barWidth(value, max));
}

/** «45 s», «4 min», «1 h 5 min». Minutes are rounded; under a minute shows seconds. */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return ms.noTime;
  if (seconds < 60) return `${String(Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${String(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(rest)} min`;
}

/** «21:48», in the device's time (the event's, at the venue). */
export function clockTime(at: Date | string): string {
  const date = typeof at === 'string' ? new Date(at) : at;
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function methodLabel(method: PaymentMethod): string {
  return ms.methods[method];
}

/** Rows largest first, ties in their original order: how the bars read (Metrics.dc.html). */
export function largestFirst<T>(rows: readonly T[], value: (row: T) => number): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (value(b.row) === value(a.row) ? a.index - b.index : value(b.row) - value(a.row)))
    .map(({ row }) => row);
}

/** The CSV's file name: the event's slug and the day, «quina-2026-2026-12-27.csv». */
export function csvFileName(slug: string, at: Date): string {
  const day = `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  return `${slug}-${day}.csv`;
}
