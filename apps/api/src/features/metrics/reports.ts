import { z } from 'zod';

import { checkAccess, defineQuery, type QueryContext } from '../../room/framework.ts';
import { eventReport, liveMetrics, reportRows } from './figures.ts';

/**
 * Metrics and the report as room queries. Live metrics are everyday work (`metrics.read`); their money figures need
 * `metrics.readMoney` (managers and admins, or a manager's approval on a shared device). The report and its detail
 * rows need `report.read`. The Worker itself (W3's sheet and archive) reads them as `system`.
 */

function mayReadMoney(ctx: QueryContext): boolean {
  try {
    checkAccess({ callers: ['member'], action: 'metrics.readMoney' }, ctx.caller, {}, ctx.room);
    return true;
  } catch {
    return false;
  }
}

export const getMetrics = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'metrics.read' },
  run(ctx) {
    return liveMetrics(ctx.room, ctx.now, mayReadMoney(ctx));
  },
});

export const getReport = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'report.read' },
  run(ctx) {
    return eventReport(ctx.room, ctx.now);
  },
});

/** One row per order line and one per refund: W3's per-line CSV, the sheet's detail tabs and the close's archive. */
export const getLines = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'report.read' },
  run(ctx) {
    return reportRows(ctx.room);
  },
});

export const REPORT_QUERIES = {
  'reports.getMetrics': getMetrics,
  'reports.get': getReport,
  'reports.lines': getLines,
};
