/** `update.ts status`: who runs what, from the update Worker's log of each phone's last check. */
import type { ClientRow, Platform } from '../../../apps/updates/src/records.ts';
import { ReleaseError } from './config.ts';
import { SMOKE_CLIENT_ID } from './smoke.ts';

export interface RuntimeSummary {
  readonly platform: Platform;
  readonly runtime: string;
  readonly phones: number;
  /** Phones per update they run; `embedded` for their build's own bundle. */
  readonly byUpdate: ReadonlyMap<string, { readonly phones: number; readonly lastSeen: string }>;
  /** Phones per update they report as failed (`Expo-Recent-Failed-Update-IDs`). */
  readonly failures: ReadonlyMap<string, number>;
}

/** Groups the phones' last checks per platform and runtime, then per update. The smoke test's id is left out. */
export function summariseClients(rows: readonly ClientRow[]): RuntimeSummary[] {
  const groups = new Map<string, ClientRow[]>();
  for (const row of rows) {
    if (row.clientId === SMOKE_CLIENT_ID) continue;
    const key = `${row.platform} ${row.runtimeVersion}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()].map((group) => {
    const byUpdate = new Map<string, { phones: number; lastSeen: string }>();
    const failures = new Map<string, number>();
    for (const row of group) {
      const update =
        row.currentUpdateId === null || row.currentUpdateId === row.embeddedUpdateId ? 'embedded' : row.currentUpdateId;
      const entry = byUpdate.get(update);
      byUpdate.set(update, {
        phones: (entry?.phones ?? 0) + 1,
        lastSeen: entry === undefined || row.lastSeen > entry.lastSeen ? row.lastSeen : entry.lastSeen,
      });
      for (const failed of row.recentFailedUpdateIds) failures.set(failed, (failures.get(failed) ?? 0) + 1);
    }
    const first = group[0];
    if (first === undefined) throw new ReleaseError('An empty group.');
    return { platform: first.platform, runtime: first.runtimeVersion, phones: group.length, byUpdate, failures };
  });
}

export function ago(iso: string, now: Date): string {
  const minutes = Math.round((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 60) return `${String(minutes)} min ago`;
  if (minutes < 48 * 60) return `${String(Math.round(minutes / 60))} h ago`;
  return `${String(Math.round(minutes / 1440))} d ago`;
}
