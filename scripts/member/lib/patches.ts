/**
 * bsdiff patches between launch assets (plan › Decisions 10). Classic BSDIFF40, the format expo-updates' `bspatch`
 * reads: Homebrew's `bsdiff` on the Mac, `apt-get install bsdiff` on Ubuntu. Each patch is checked with `bspatch`
 * before it's uploaded: applied to the old bundle, it must give the new one byte for byte.
 */
import { accessSync, constants, readFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import type { AssetHash, EmbeddedRecord, UpdateRecord } from '../../../apps/updates/src/records.ts';
import { ReleaseError } from './config.ts';
import { run } from './proc.ts';
import type { Scratch } from './secrets.ts';

export interface PatchTools {
  readonly bsdiff: string;
  readonly bspatch: string;
}

/** Finds an executable on PATH. */
export function which(name: string, path = process.env['PATH'] ?? ''): string | undefined {
  for (const dir of path.split(delimiter)) {
    if (dir === '') continue;
    const candidate = join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not here.
    }
  }
  return undefined;
}

export function patchTools(): PatchTools | undefined {
  const bsdiff = which('bsdiff');
  const bspatch = which('bspatch');
  return bsdiff === undefined || bspatch === undefined ? undefined : { bsdiff, bspatch };
}

const MAGIC = Buffer.from('BSDIFF40');

/**
 * The patch from `base` to `target`, checked. Undefined when it would be no smaller than `target` itself, since a
 * phone gains nothing from it.
 */
export function makePatch(
  tools: PatchTools,
  scratch: Scratch,
  base: Uint8Array,
  target: Uint8Array,
  name: string,
): Buffer | undefined {
  const basePath = scratch.write(`${name}.base`, base);
  const targetPath = scratch.write(`${name}.target`, target);
  const patchPath = scratch.path(`${name}.patch`);
  const checkPath = scratch.path(`${name}.check`);
  run(tools.bsdiff, [basePath, targetPath, patchPath], { quiet: true });
  const patch = readFileSync(patchPath);
  if (!patch.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new ReleaseError(`${tools.bsdiff} didn't write a BSDIFF40 patch.`);
  }
  run(tools.bspatch, [basePath, checkPath, patchPath], { quiet: true });
  if (!readFileSync(checkPath).equals(target)) {
    throw new ReleaseError(
      `bspatch didn't rebuild the new bundle from the patch ${name}. Nothing was uploaded for it.`,
    );
  }
  return patch.length < target.byteLength ? patch : undefined;
}

/** Applies a patch with `bspatch` (the smoke test's check of what the Worker serves). */
export function applyPatch(
  tools: PatchTools,
  scratch: Scratch,
  base: Uint8Array,
  patch: Uint8Array,
  name: string,
): Buffer {
  const basePath = scratch.write(`${name}.base`, base);
  const patchPath = scratch.write(`${name}.patch`, patch);
  const outPath = scratch.path(`${name}.out`);
  run(tools.bspatch, [basePath, outPath, patchPath], { quiet: true });
  return readFileSync(outPath);
}

/** How many recent updates of a runtime get a patch to the new bundle (plan › Decisions 10). */
export const PATCH_FROM_UPDATES = 5;

/** A launch asset a patch can start from, and an update whose phones run it. */
export interface Base {
  readonly updateId: string;
  readonly launchAssetHash: AssetHash;
}

/**
 * Patch bases for a new launch asset: those of the last updates (newest first) and of every build's embedded
 * update, each hash once, never the target itself.
 */
export function patchBases(
  updates: readonly UpdateRecord[],
  embedded: readonly EmbeddedRecord[],
  target: AssetHash,
): Base[] {
  const bases = new Map<AssetHash, Base>();
  for (const record of [...updates.slice(0, PATCH_FROM_UPDATES), ...embedded]) {
    if (record.launchAssetHash === target || bases.has(record.launchAssetHash)) continue;
    bases.set(record.launchAssetHash, { updateId: record.id, launchAssetHash: record.launchAssetHash });
  }
  return [...bases.values()];
}
