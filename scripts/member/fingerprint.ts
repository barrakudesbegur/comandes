/**
 * The member app's runtime fingerprint for a variant and platform (ADR 0016): what a build embeds as its runtime
 * version, and what an update must match. Computed locally with `@expo/fingerprint`, with the variant's file loaded.
 *
 *   node scripts/member/fingerprint.ts --variant <preview|production|production-personal> --platform <ios|android> [--json]
 *
 * Prints the hash. With `--json`: `{"hash": "…", "built": <bool>}`, where `built` says whether origin has the tag
 * `native/<channel>/<platform>/<hash>` (pushed by build.ts after a store upload). Only the result goes to standard
 * output; progress goes to standard error.
 */
import { parseArgs } from 'node:util';

import { channelOf, isPlatform, isVariant, nativeTag, ReleaseError, VARIANTS, PLATFORMS } from './lib/config.ts';
import { fingerprint, variantEnv } from './lib/expo.ts';
import { remoteTagExists } from './lib/git.ts';

const USAGE = `Usage: node scripts/member/fingerprint.ts --variant <${VARIANTS.join('|')}> --platform <${PLATFORMS.join('|')}> [--json]`;

function main(): void {
  const { values } = parseArgs({
    options: {
      variant: { type: 'string' },
      platform: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });
  const { variant, platform } = values;
  if (!isVariant(variant) || !isPlatform(platform)) throw new ReleaseError(USAGE);
  const hash = fingerprint(platform, variantEnv(variant));
  if (!values.json) {
    console.log(hash);
    return;
  }
  const built = remoteTagExists(nativeTag(channelOf(variant), platform, hash));
  console.log(JSON.stringify({ hash, built }));
}

try {
  main();
} catch (error) {
  if (!(error instanceof ReleaseError)) throw error;
  console.error(`\n${error.message}`);
  process.exitCode = 1;
}
