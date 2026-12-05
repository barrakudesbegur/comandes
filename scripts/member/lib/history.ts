/** A runtime's update history, for `update.ts rollback`. Pure. */
import type { UpdateRecord } from '../../../apps/updates/src/records.ts';

const ROLLBACK = /^Rollback to ([0-9a-f-]{36}): /u;

/** The message of a rollback's copy: it names the update it copies, so a later rollback can see through it. */
export function rollbackMessage(target: UpdateRecord): string {
  return `Rollback to ${target.id}: ${target.message.replace(ROLLBACK, '')}`.slice(0, 1000);
}

/**
 * What `rollback` republishes when phones get `currentId`: the newest update older than the one the live code
 * came from, with other code than it, and not itself a rollback's copy. So rolling back twice goes back two
 * updates, never forward to the one first rolled back. Records are newest first.
 */
export function rollbackTarget(records: readonly UpdateRecord[], currentId: string): UpdateRecord | undefined {
  const byId = new Map(records.map((record) => [record.id, record]));
  const current = byId.get(currentId);
  if (current === undefined) return undefined;
  let origin = current;
  const seen = new Set<string>();
  for (;;) {
    const copied = ROLLBACK.exec(origin.message)?.[1];
    const next = copied === undefined ? undefined : byId.get(copied);
    if (next === undefined || seen.has(next.id)) break;
    seen.add(next.id);
    origin = next;
  }
  return records.find(
    (record) =>
      record.createdAt < origin.createdAt &&
      record.launchAssetHash !== current.launchAssetHash &&
      !ROLLBACK.test(record.message),
  );
}
