/** Git for the release scripts: the commit a release names, and the `native/…` tags that record store builds. */
import { ReleaseError } from './config.ts';
import { attempt, capture, run } from './proc.ts';

export interface Revision {
  readonly commit: string;
  readonly dirty: boolean;
}

export function revision(): Revision {
  const commit = capture('git', ['rev-parse', 'HEAD'], { quiet: true }).trim();
  const dirty = capture('git', ['status', '--porcelain'], { quiet: true }).trim() !== '';
  return { commit, dirty };
}

/** Whether `origin` has the tag. Fails loudly if origin can't be asked: «no» would start a needless build. */
export function remoteTagExists(tag: string): boolean {
  const result = attempt('git', ['ls-remote', '--exit-code', '--tags', 'origin', `refs/tags/${tag}`], { quiet: true });
  if (result.status === 0) return result.stdout.trim() !== '';
  // `--exit-code`: 2 means no matching ref.
  if (result.status === 2) return false;
  throw new ReleaseError(`git ls-remote origin failed (exit ${String(result.status)}): ${result.stderr.trim()}`);
}

/** Tags the commit and pushes the tag, unless origin has it already (a forced rebuild of the same runtime). */
export function pushTag(tag: string, commit: string): void {
  if (remoteTagExists(tag)) {
    console.error(`origin already has ${tag}; left as it is.`);
    return;
  }
  const local = attempt('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`], { quiet: true });
  if (local.status !== 0) run('git', ['tag', tag, commit]);
  run('git', ['push', 'origin', `refs/tags/${tag}`]);
}
