import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { EmbeddedRecord, UpdateRecord } from '../../../apps/updates/src/records.ts';
import { rollbackMessage, rollbackTarget } from '../lib/history.ts';
import { sha256Base64Url } from '../lib/manifest.ts';
import { applyPatch, makePatch, patchBases, patchTools, which } from '../lib/patches.ts';
import { Scratch } from '../lib/secrets.ts';
import { SMOKE_CLIENT_ID } from '../lib/smoke.ts';
import { summariseClients } from '../lib/status.ts';

const RUNTIME = '42abdd1d552fb619c16879dfc328ce0a68264438';
const hash = (text: string): string => sha256Base64Url(Buffer.from(text));
const uuid = (n: number): string => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

function update(n: number, bundle: string): UpdateRecord {
  return {
    id: uuid(n),
    platform: 'ios',
    runtimeVersion: RUNTIME,
    createdAt: new Date(Date.UTC(2026, 11, 5, 12, n)).toISOString(),
    manifest: '{}',
    signature: 'sig="YQ==", keyid="preview-2026"',
    launchAssetHash: hash(bundle),
    assetHashes: [hash(bundle)],
    message: `update ${String(n)}`,
  };
}

function embedded(n: number, bundle: string): EmbeddedRecord {
  return {
    id: uuid(100 + n),
    platform: 'ios',
    runtimeVersion: RUNTIME,
    launchAssetHash: hash(bundle),
    buildNumber: 486_000 + n,
    recordedAt: '2026-12-05T12:00:00.000Z',
  };
}

describe('patchBases', () => {
  it('takes the last five updates and every build, each bundle once, never the new one', () => {
    const updates = [8, 7, 6, 5, 4, 3, 2].map((n) => update(n, n === 7 ? 'bundle 8' : `bundle ${String(n)}`));
    const bases = patchBases(updates, [embedded(1, 'embedded 1'), embedded(2, 'bundle 5')], hash('bundle 9'));
    expect(bases.map((base) => base.updateId)).toStrictEqual([uuid(8), uuid(6), uuid(5), uuid(4), uuid(101)]);
  });

  it('leaves out the target', () => {
    expect(patchBases([update(1, 'same')], [embedded(1, 'same')], hash('same'))).toStrictEqual([]);
  });
});

describe('which', () => {
  it('finds executables on a PATH', () => {
    expect(which('sh', '/nowhere:/bin')).toBe('/bin/sh');
    expect(which('surely-not-a-command', '/bin')).toBeUndefined();
  });
});

describe.skipIf(patchTools() === undefined)('makePatch', () => {
  let scratch: Scratch;
  beforeAll(() => {
    scratch = new Scratch('comandes-test-');
  });
  afterAll(() => {
    scratch.dispose();
  });

  it('makes a BSDIFF40 patch that rebuilds the new bundle', () => {
    const tools = patchTools();
    if (tools === undefined) return;
    const base = Buffer.from('console.log(1);\n'.repeat(500));
    const target = Buffer.from(`${'console.log(1);\n'.repeat(499)}console.log(2);\n`);
    const patch = makePatch(tools, scratch, base, target, 'a');
    expect(patch?.subarray(0, 8).toString('latin1')).toBe('BSDIFF40');
    expect(patch?.length).toBeLessThan(target.length);
    expect(applyPatch(tools, scratch, base, patch ?? Buffer.alloc(0), 'b').equals(target)).toBe(true);
  });

  it('gives none when it would be bigger than the bundle', () => {
    const tools = patchTools();
    if (tools === undefined) return;
    expect(makePatch(tools, scratch, Buffer.from('a'), Buffer.from('b'), 'c')).toBeUndefined();
  });
});

describe('summariseClients', () => {
  it('counts phones per runtime and update, without the smoke test', () => {
    const row = (clientId: string, current: string | null, lastSeen: string, failed: string[] = []) => ({
      clientId,
      platform: 'ios' as const,
      runtimeVersion: RUNTIME,
      currentUpdateId: current,
      embeddedUpdateId: uuid(100),
      recentFailedUpdateIds: failed,
      lastSeen,
    });
    const [summary, ...rest] = summariseClients([
      row('a', uuid(1), '2026-12-05T10:00:00.000Z'),
      row('b', uuid(1), '2026-12-05T11:00:00.000Z', [uuid(2)]),
      row('c', uuid(100), '2026-12-05T09:00:00.000Z'),
      row('d', null, '2026-12-05T08:00:00.000Z'),
      row(SMOKE_CLIENT_ID, uuid(1), '2026-12-05T12:00:00.000Z'),
    ]);
    expect(rest).toStrictEqual([]);
    expect(summary?.phones).toBe(4);
    expect(summary?.byUpdate.get(uuid(1))).toStrictEqual({ phones: 2, lastSeen: '2026-12-05T11:00:00.000Z' });
    expect(summary?.byUpdate.get('embedded')).toStrictEqual({ phones: 2, lastSeen: '2026-12-05T09:00:00.000Z' });
    expect(summary?.failures.get(uuid(2))).toBe(1);
  });
});

describe('rollbackTarget', () => {
  it('goes back one update, then another, never forward', () => {
    const first = update(1, 'bundle 1');
    const second = update(2, 'bundle 2');
    const bad = update(3, 'bundle 3');
    // newest first, as the Worker lists them
    expect(rollbackTarget([bad, second, first], bad.id)?.id).toBe(second.id);
    const copy = { ...update(4, 'bundle 2'), message: rollbackMessage(second) };
    expect(copy.message).toBe(`Rollback to ${second.id}: update 2`);
    expect(rollbackTarget([copy, bad, second, first], copy.id)?.id).toBe(first.id);
    const copyOfCopy = { ...update(5, 'bundle 1'), message: rollbackMessage({ ...first, message: copy.message }) };
    expect(rollbackTarget([copyOfCopy, copy, bad, second, first], copyOfCopy.id)).toBeUndefined();
  });

  it('skips updates with the same code as the live one', () => {
    const same = update(1, 'same');
    const other = update(0, 'other');
    expect(rollbackTarget([update(2, 'same'), same, other], uuid(2))?.id).toBe(other.id);
    expect(rollbackTarget([same], 'unknown')).toBeUndefined();
  });
});
