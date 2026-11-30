import { execFileSync } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { defineConfig } from 'tsdown';
import { z } from 'zod';

/**
 * The publishable build: `npm run build -w @comandes/client` writes `dist/`, a package of its own.
 * - two entries, ESM with their `.d.mts`: `index.mjs` (`@comandes/client`) and `contract.mjs`
 *   (`@comandes/client/contract`: the schemas and the domain's rules as values), plus the chunks they share;
 * - @comandes/contract and @comandes/domain inlined (they're private workspaces), and zod and oRPC left as
 *   dependencies;
 * - `package.json`, made from this one: `exports`, `files`, `sideEffects: false`, the runtime dependencies, and the
 *   commit it was built from as `gitHead`;
 * - `README.md`.
 * Publish with `npm publish packages/client/dist`. In this repo nothing uses `dist/`: the workspaces import `src/`.
 * `scripts/vendor-client.sh` copies `dist/` into quina-musical.
 */

const here = import.meta.dirname;
const Manifest = z.looseObject({
  name: z.string(),
  version: z.string(),
  description: z.string(),
  license: z.string(),
  dependencies: z.record(z.string(), z.string()),
});
const manifest = Manifest.parse(JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')));

/** What the build imports at runtime: everything else is inlined. */
const RUNTIME_DEPENDENCIES = ['@orpc/client', '@orpc/contract', '@orpc/openapi-client', 'zod'];

function git(...args: string[]): string | undefined {
  try {
    return execFileSync('git', args, { cwd: here, encoding: 'utf8' }).trim();
  } catch {
    return undefined;
  }
}

const commit = process.env['COMANDES_COMMIT'] ?? git('rev-parse', 'HEAD') ?? 'unknown';
const dirty = (git('status', '--porcelain', '--', '.', '../contract', '../domain') ?? '') !== '';
const source = `comandes ${commit}${dirty ? ' plus uncommitted changes' : ''}`;
const banner =
  `/*! ${manifest.name} ${manifest.version}, built from ${source} (packages/client). ${manifest.license}.\n` +
  ` * A vendored copy: don't edit it; run scripts/vendor-client.sh in comandes again. */`;

function writeManifest(): void {
  const dependencies = Object.fromEntries(
    RUNTIME_DEPENDENCIES.map((name) => {
      const version = manifest.dependencies[name];
      if (version === undefined) throw new Error(`${name} isn't in package.json's dependencies`);
      return [name, version];
    }),
  );
  const published = {
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    license: manifest.license,
    type: 'module',
    sideEffects: false,
    exports: {
      '.': { types: './index.d.mts', default: './index.mjs' },
      './contract': { types: './contract.d.mts', default: './contract.mjs' },
      './package.json': './package.json',
    },
    types: './index.d.mts',
    // The entries and the chunks they share.
    files: [...readdirSync(join(here, 'dist')).filter((file) => /\.d?\.?mts$|\.mjs$/u.test(file)), 'README.md'],
    engines: { node: '>=20' },
    dependencies,
    gitHead: commit,
  };
  writeFileSync(join(here, 'dist', 'package.json'), `${JSON.stringify(published, null, 2)}\n`);
  copyFileSync(join(here, 'README.md'), join(here, 'dist', 'README.md'));
}

export default defineConfig({
  entry: { index: 'src/index.ts', contract: 'src/contract.ts' },
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outDir: 'dist',
  fixedExtension: true,
  clean: true,
  dts: {
    resolver: 'tsc',
    // The contract and the domain are TypeScript sources in sibling folders. Reached through node_modules, tsc
    // treats them as a library and emits nothing for them; through `paths` it declares them like our own files.
    compilerOptions: {
      rootDir: '..',
      paths: {
        '@comandes/contract': ['../contract/src/index.ts'],
        '@comandes/domain': ['../domain/src/index.ts'],
      },
    },
  },
  deps: {
    neverBundle: RUNTIME_DEPENDENCIES.map((name) => new RegExp(`^${name.replace('/', '\\/')}(?:/|$)`, 'u')),
    alwaysBundle: [/^@comandes\//u],
  },
  banner: { js: banner, dts: banner },
  hooks: { 'build:done': writeManifest },
});
