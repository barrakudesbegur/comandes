// Pins every dependency range in a workspace's package.json (`~1.2.3`, `^1.2.3`) to the version installed in
// node_modules, so every dependency is an exact pin even when a tool (`npx expo install`) wrote a range.
// Leaves `*` (the internal @comandes/* packages), tags, URLs, `file:` and `npm:` aliases alone.
//
//   node scripts/pin-exact.ts [<workspace dir>…]   (default: the root and every workspace)
//
// Exit codes: 0 nothing changed, 3 something was pinned (run `npm install` to update the lockfile), 1 error.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sections = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
const rangePattern = /^[~^]\d+\.\d+\.\d+(?:-[\w.]+)?$/u;

function installedVersion(fromDir: string, name: string): string | undefined {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name, 'package.json');
    if (existsSync(candidate)) {
      const parsed: unknown = JSON.parse(readFileSync(candidate, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null && 'version' in parsed && typeof parsed.version === 'string') {
        return parsed.version;
      }
      return undefined;
    }
    if (dir === root) return undefined;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function workspaceDirs(): string[] {
  const manifest: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const dirs = ['.'];
  if (
    typeof manifest === 'object' &&
    manifest !== null &&
    'workspaces' in manifest &&
    Array.isArray(manifest.workspaces)
  ) {
    for (const pattern of manifest.workspaces) {
      if (typeof pattern !== 'string' || !pattern.endsWith('/*')) continue;
      const base = pattern.slice(0, -2);
      for (const entry of readdirSafe(join(root, base))) {
        if (existsSync(join(root, base, entry, 'package.json'))) dirs.push(join(base, entry));
      }
    }
  }
  return dirs;
}

function readdirSafe(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

let changed = false;
const targets = process.argv.length > 2 ? process.argv.slice(2) : workspaceDirs();

for (const target of targets) {
  const dir = resolve(root, target);
  const file = join(dir, 'package.json');
  const text = readFileSync(file, 'utf8');
  const manifest = JSON.parse(text) as Record<string, unknown>; // JSON.parse of a package.json: an object.
  let fileChanged = false;
  for (const section of sections) {
    const deps = manifest[section];
    if (typeof deps !== 'object' || deps === null) continue;
    const entries = deps as Record<string, unknown>; // Checked just above: a non-null object.
    for (const [name, spec] of Object.entries(entries)) {
      if (typeof spec !== 'string' || !rangePattern.test(spec)) continue;
      const version = installedVersion(dir, name);
      if (version === undefined) {
        console.error(`pin-exact: ${target}: ${name} is not installed; left as ${spec}`);
        continue;
      }
      entries[name] = version;
      fileChanged = true;
      console.log(`pin-exact: ${target}: ${name} ${spec} -> ${version}`);
    }
  }
  if (fileChanged) {
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
    changed = true;
  }
}

process.exit(changed ? 3 : 0);
