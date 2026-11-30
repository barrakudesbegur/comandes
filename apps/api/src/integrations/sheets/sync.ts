import { z } from 'zod';

import { Url } from '@comandes/contract';
import { isId, type MemberId } from '@comandes/domain';

import { updateEvent } from '../../db/events.ts';
import { getMembers } from '../../db/members.ts';
import type { Config } from '../../env.ts';
import { eventReport, reportRows } from '../../features/metrics/figures.ts';
import { ApiProblem } from '../../http/problem.ts';
import type { RoomState } from '../../room/state.ts';
import { ReportRows } from '../reports/rows.ts';
import {
  copyTemplate,
  createSpreadsheet,
  ensureTabs,
  GoogleClient,
  parseServiceAccountKey,
  spreadsheetUrl,
  writeTabs,
} from './google.ts';
import { buildSheetTabs, type ReportView } from './tabs.ts';

/**
 * Writing an event's Google Sheet: the report and detail rows come from the room (W2b's figures), member names from
 * D1, and the spreadsheet is the event's copy of the template, made in the shared drive the first time. One sync at
 * a time per room (the alarm's 5-minute refresh and a manager's «Actualitza el full» share a lock), so two copies of
 * the template are never made.
 *
 * The room keeps the sheet's state in its `meta` (key `integrations.sheet`): one row written per sync.
 */

export const SHEET_META_KEY = 'integrations.sheet';

export const SheetMeta = z.object({
  spreadsheetId: z.string().min(1).exactOptional(),
  url: Url.exactOptional(),
  lastSyncAt: z.int().exactOptional(),
  lastSyncSeq: z.int().exactOptional(),
  /** The `closedAt` whose final report (sheet, CSV and archive) went out. */
  finalFor: z.string().exactOptional(),
  /** Of that final: whether the sheet was written too (it isn't while Google is off). */
  finalSheet: z.boolean().exactOptional(),
});
export type SheetMeta = z.output<typeof SheetMeta>;

const MetaRow = z.object({ value: z.string() });

export function readSheetMeta(room: RoomState): SheetMeta {
  const row = room.sql.one(MetaRow, 'SELECT value FROM meta WHERE key = ?', SHEET_META_KEY);
  if (row === undefined) return {};
  const parsed = SheetMeta.safeParse(JSON.parse(row.value));
  return parsed.success ? parsed.data : {};
}

export function writeSheetMeta(room: RoomState, meta: SheetMeta): void {
  room.sql.exec(
    'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    SHEET_META_KEY,
    JSON.stringify(meta),
  );
}

export interface SyncHost {
  readonly room: RoomState;
  readonly config: Config;
  readonly env: Env;
}

/** The event's report with member names, and its detail rows: what the sheet, the CSV and the archive show. */
export async function namedReport(
  host: SyncHost,
  nowIso: string,
): Promise<{ readonly report: ReportView; readonly rows: ReportRows; readonly names: ReadonlyMap<string, string> }> {
  const report = eventReport(host.room, nowIso);
  const rows = ReportRows.parse(reportRows(host.room));
  const ids = new Set<MemberId>();
  for (const row of report.byMember) ids.add(row.memberId);
  for (const box of report.byCashBox) if (isId('member', box.label)) ids.add(box.label);
  for (const line of rows.lines) {
    if (line.giveAway === undefined) continue;
    ids.add(line.giveAway.memberId);
    if (line.giveAway.recipientMemberId !== undefined) ids.add(line.giveAway.recipientMemberId);
  }
  for (const refund of rows.refunds) {
    if (refund.memberId !== undefined) ids.add(refund.memberId);
    if (refund.approverId !== undefined) ids.add(refund.approverId);
  }
  const members = ids.size === 0 ? [] : await getMembers(host.env.DB, [...ids]);
  const names = new Map<string, string>(members.map((member) => [member.id, member.name]));
  const shortNames = new Map<string, string>(members.map((member) => [member.id, member.shortName]));
  return {
    report: {
      ...report,
      byMember: report.byMember.map((row) => ({ ...row, name: names.get(row.memberId) ?? row.name })),
      byCashBox: report.byCashBox.map((box) => ({ ...box, label: shortNames.get(box.label) ?? box.label })),
    },
    rows,
    names,
  };
}

const locks = new WeakMap<RoomState, Promise<unknown>>();

/** Runs `work` after any sync already running in this room. */
function serialized<T>(room: RoomState, work: () => Promise<T>): Promise<T> {
  const previous = locks.get(room) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(work);
  locks.set(room, next);
  return next;
}

export interface SheetSyncResult {
  readonly sheetUrl: string;
  readonly syncedAt: string;
}

function googleClient(config: Config): {
  readonly client: GoogleClient;
  readonly driveId: string;
  readonly templateId?: string;
} {
  const google = config.google;
  if (google === undefined) throw new ApiProblem('featureDisabled', { feature: 'sheets' });
  const key = parseServiceAccountKey(google.serviceAccountKey);
  if (key === undefined) throw new ApiProblem('featureDisabled', { feature: 'sheets' });
  return {
    client: new GoogleClient(key),
    driveId: google.sharedDriveId,
    ...(google.templateId === undefined ? {} : { templateId: google.templateId }),
  };
}

/** Whether the sheet can be written: the service account key and the shared drive are set. */
export function sheetsEnabled(config: Config): boolean {
  return config.google !== undefined;
}

/** Writes the sheet now. Throws `featureDisabled` while Google is off, or the Google error. */
export function syncSheetNow(host: SyncHost, nowMs: number): Promise<SheetSyncResult> {
  return serialized(host.room, async () => {
    const { client, driveId, templateId } = googleClient(host.config);
    const syncedAt = new Date(nowMs).toISOString();
    const seq = host.room.lastSeq;
    const { report, rows, names } = await namedReport(host, syncedAt);
    const stored = readSheetMeta(host.room);
    let spreadsheetId = stored.spreadsheetId;
    let url = stored.url;
    if (spreadsheetId === undefined || url === undefined) {
      const name = `Comandes · ${host.room.event.name}`;
      spreadsheetId =
        templateId === undefined
          ? await createSpreadsheet(client, name, driveId)
          : await copyTemplate(client, templateId, name, driveId);
      url = spreadsheetUrl(spreadsheetId);
      writeSheetMeta(host.room, { ...stored, spreadsheetId, url });
      await recordSheetUrl(host, url);
    }
    const tabs = buildSheetTabs({ eventName: host.room.event.name, report, rows, memberNames: names });
    await ensureTabs(
      client,
      spreadsheetId,
      tabs.map((tab) => tab.title),
    );
    await writeTabs(client, spreadsheetId, tabs);
    writeSheetMeta(host.room, { ...readSheetMeta(host.room), spreadsheetId, url, lastSyncAt: nowMs, lastSyncSeq: seq });
    return { sheetUrl: url, syncedAt };
  });
}

/** The sheet's link on the event: in D1 (the registry) and in the room's copy of it, so both show it. */
async function recordSheetUrl(host: SyncHost, url: string): Promise<void> {
  const event = host.room.event;
  if (event.sheetUrl !== url) host.room.setMeta('event', { ...event, sheetUrl: url });
  await updateEvent(host.env.DB, host.room.eventId, { sheetUrl: url }, new Date().toISOString());
}
