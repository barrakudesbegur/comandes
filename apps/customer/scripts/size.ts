/**
 * The first-load budget (CLAUDE.md, W10): the JavaScript a phone downloads to open the app, gzipped, must stay under
 * about 120 KB. That's the entry chunk and everything it imports statically, from Vite's manifest. Chunks loaded
 * later (Stripe's payer, the ready board, the pay page) are listed apart; Stripe.js itself loads from Stripe.
 * `npm run build` runs this after Vite and fails over budget.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUDGET_BYTES = 120 * 1024;
const dist = fileURLToPath(new URL('../dist/', import.meta.url));

interface Chunk {
  readonly file: string;
  readonly isEntry?: boolean;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

const manifest = JSON.parse(readFileSync(`${dist}.vite/manifest.json`, 'utf8')) as Record<string, Chunk>; // Vite's own output.
const gzipped = (file: string) => gzipSync(readFileSync(`${dist}${file}`), { level: 9 }).length;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const firstLoad = new Set<string>();
const visit = (key: string) => {
  const chunk = manifest[key];
  if (chunk === undefined || firstLoad.has(key)) return;
  firstLoad.add(key);
  for (const imported of chunk.imports ?? []) visit(imported);
};
for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry === true) visit(key);

let total = 0;
console.log('First load (gzip):');
for (const key of firstLoad) {
  const file = manifest[key]?.file;
  if (file?.endsWith('.js') !== true) continue;
  const size = gzipped(file);
  total += size;
  console.log(`  ${kb(size).padStart(9)}  ${file}`);
}
console.log('Later, on demand (gzip):');
for (const [key, chunk] of Object.entries(manifest)) {
  if (firstLoad.has(key) || !chunk.file.endsWith('.js')) continue;
  console.log(`  ${kb(gzipped(chunk.file)).padStart(9)}  ${chunk.file}`);
}
console.log(`First-load JS: ${kb(total)} of ${kb(BUDGET_BYTES)}`);
if (total > BUDGET_BYTES) {
  console.error('Over the first-load budget.');
  process.exit(1);
}
