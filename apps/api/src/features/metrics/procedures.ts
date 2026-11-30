import { isId, type MemberId } from '@comandes/domain';

import { roomCaller } from '../../api/context.ts';
import { os } from '../../api/orpc.ts';
import { getMembers } from '../../db/members.ts';
import { queryRoom } from '../../room/stub.ts';
import type { ReportView } from './figures.ts';

/** Live metrics and the report. The room counts; the Worker names the members, whose names live in D1. */

/**
 * Puts members' names in a report: `byMember` gets their name, and a member's cash box their short name. The room
 * leaves member ids there. W3's sheet and archive use it too.
 */
export async function nameMembers(db: D1Database, report: ReportView): Promise<ReportView> {
  const ids = new Set<MemberId>(report.byMember.map((row) => row.memberId));
  for (const box of report.byCashBox) if (isId('member', box.label)) ids.add(box.label);
  if (ids.size === 0) return report;
  const members = new Map((await getMembers(db, [...ids])).map((member) => [member.id as string, member]));
  return {
    ...report,
    byMember: report.byMember.map((row) => ({ ...row, name: members.get(row.memberId)?.name ?? row.name })),
    byCashBox: report.byCashBox.map((box) => ({ ...box, label: members.get(box.label)?.shortName ?? box.label })),
  };
}

export const getMetrics = os.reports.getMetrics.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  return queryRoom(ctx.env, eventId, 'reports.getMetrics', {}, await roomCaller(ctx, eventId, 'metrics.readMoney'));
});

export const getReport = os.reports.getReport.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const report = await queryRoom(ctx.env, eventId, 'reports.get', {}, await roomCaller(ctx, eventId, 'report.read'));
  return nameMembers(ctx.env.DB, report);
});

export const REPORT_PROCEDURES = { getMetrics, getReport };
