import type { AlarmHost, AlarmTask } from '../../room/alarms.ts';
import type { RoomState } from '../../room/state.ts';
import { archiveEvent } from '../reports/archive.ts';
import { namedReport, readSheetMeta, type SheetMeta, sheetsEnabled, syncSheetNow, writeSheetMeta } from './sync.ts';

/**
 * W3's alarm slot `sheetRefresh`: the event's report out of the room.
 * - While the event is open, the Google Sheet is rewritten every 5 minutes, when something changed.
 * - Once it closes, the final report goes out: the archive in R2 (report JSON, per-line CSV, the audit log) and
 *   the sheet. Cash counts, refunds and attached payments still come after the close, so any later change writes
 *   both again a minute later. Reopening and closing again makes a new final.
 * - Without the Google secrets the sheet is skipped (`featureDisabled`); the R2 archive still happens.
 * Failures retry with a growing delay (1 min, 2, 4… up to 30).
 */

export const REFRESH_MS = 5 * 60_000;
export const AFTER_CLOSE_MS = 60_000;
const MAX_RETRY_MS = 30 * 60_000;

interface SheetMemory {
  meta?: SheetMeta;
  failures: number;
  retryAt?: number;
  running: boolean;
}

const memories = new WeakMap<RoomState, SheetMemory>();

function memoryOf(room: RoomState): SheetMemory {
  let memory = memories.get(room);
  if (memory === undefined) {
    memory = { failures: 0, running: false };
    memories.set(room, memory);
  }
  return memory;
}

function metaOf(room: RoomState, memory: SheetMemory): SheetMeta {
  memory.meta ??= readSheetMeta(room);
  return memory.meta;
}

function notBefore(at: number, memory: SheetMemory): number {
  return Math.max(at, memory.retryAt ?? 0);
}

export function sheetNextAt(host: AlarmHost, nowMs: number): number | undefined {
  if (!host.room.configured) return undefined;
  const memory = memoryOf(host.room);
  if (memory.running) return undefined;
  const meta = metaOf(host.room, memory);
  const lastSeq = host.room.lastSeq;
  switch (host.room.status) {
    case 'closed': {
      const closedAt = host.room.event.closedAt;
      if (closedAt === undefined) return undefined;
      if (meta.finalFor !== closedAt) return notBefore(nowMs, memory);
      if (lastSeq > (meta.lastSyncSeq ?? 0)) return notBefore((meta.lastSyncAt ?? 0) + AFTER_CLOSE_MS, memory);
      return undefined;
    }
    case 'open':
      if (!sheetsEnabled(host.config) || lastSeq <= (meta.lastSyncSeq ?? 0)) return undefined;
      return notBefore((meta.lastSyncAt ?? 0) + REFRESH_MS, memory);
    case 'draft':
      return undefined;
  }
}

async function finalReport(host: AlarmHost, nowMs: number, closedAt: string): Promise<void> {
  const seq = host.room.lastSeq;
  const { report, rows } = await namedReport(host, new Date(nowMs).toISOString());
  await archiveEvent(host.env.FILES, host.room, report, rows);
  if (sheetsEnabled(host.config)) await syncSheetNow(host, nowMs);
  writeSheetMeta(host.room, { ...readSheetMeta(host.room), finalFor: closedAt, lastSyncAt: nowMs, lastSyncSeq: seq });
}

export async function runSheetRefresh(host: AlarmHost, nowMs: number): Promise<void> {
  const memory = memoryOf(host.room);
  if (memory.running) return;
  memory.running = true;
  try {
    const closedAt = host.room.event.closedAt;
    if (host.room.status === 'closed' && closedAt !== undefined) await finalReport(host, nowMs, closedAt);
    else if (host.room.status === 'open') await syncSheetNow(host, nowMs);
    memory.failures = 0;
    delete memory.retryAt;
  } catch (error) {
    memory.failures += 1;
    memory.retryAt = nowMs + Math.min(MAX_RETRY_MS, AFTER_CLOSE_MS * 2 ** (memory.failures - 1));
    console.error('The event report could not go out', { eventId: host.room.eventId, error });
  } finally {
    delete memory.meta;
    memory.running = false;
  }
}

export const sheetRefreshTask: AlarmTask = {
  name: 'sheetRefresh',
  nextAt: sheetNextAt,
  run: runSheetRefresh,
};

/** Forgets the room's in-memory sheet state (tests). */
export function forgetSheet(room: RoomState): void {
  memories.delete(room);
}
