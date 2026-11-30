import type { EventId } from '@comandes/domain';

import { EventLog } from '../../room/log.ts';
import type { RoomState } from '../../room/state.ts';
import type { ReportView } from '../sheets/tabs.ts';
import { reportCsv, type ReportRows } from './rows.ts';

/**
 * The final report's files in R2 (domain.md › Event lifecycle › Closing): the report as JSON, the per-line CSV, and
 * the event's whole log as the audit archive (one JSON entry per line). Written again if the event is reopened and
 * closed. The bucket has no public access: managers get the CSV through the API.
 */

export function archiveKeys(eventId: EventId): { readonly report: string; readonly csv: string; readonly log: string } {
  return {
    report: `exports/events/${eventId}/report.json`,
    csv: `exports/events/${eventId}/report.csv`,
    log: `archives/events/${eventId}/log.jsonl`,
  };
}

export async function archiveEvent(
  bucket: R2Bucket,
  room: RoomState,
  report: ReportView,
  rows: ReportRows,
): Promise<void> {
  const keys = archiveKeys(room.eventId);
  const entries = new EventLog(room.sql, room).since(0, Number.MAX_SAFE_INTEGER).entries;
  const log = entries.map((entry) => JSON.stringify(entry)).join('\n');
  const customMetadata = { eventId: room.eventId, generatedAt: report.generatedAt };
  await Promise.all([
    bucket.put(keys.report, JSON.stringify(report), {
      httpMetadata: { contentType: 'application/json' },
      customMetadata,
    }),
    bucket.put(keys.csv, reportCsv(rows), { httpMetadata: { contentType: 'text/csv; charset=utf-8' }, customMetadata }),
    bucket.put(keys.log, log === '' ? '' : `${log}\n`, {
      httpMetadata: { contentType: 'application/x-ndjson' },
      customMetadata,
    }),
  ]);
}
