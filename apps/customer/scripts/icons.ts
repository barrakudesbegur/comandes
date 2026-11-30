/**
 * Draws the app icons into public/ from the theme's grape and the beer sticker: icon.svg (the favicon), the
 * Home Screen PNGs and a maskable one with the sticker inside the safe zone. Run it after changing either:
 * `npm run icons -w @comandes/customer`. It renders with Playwright's Chrome.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { light } from '@comandes/theme';

const root = fileURLToPath(new URL('..', import.meta.url));
const sticker = readFileSync(
  fileURLToPath(new URL('../../../design/illustrations/product-cervesa.svg', import.meta.url)),
  'utf8',
);
const inner = sticker.replace(/^[\s\S]*?<svg[^>]*>/u, '').replace(/<\/svg>\s*$/u, '');

function icon(size: number, scale: number, rounded: boolean): string {
  const art = size * scale;
  const offset = (size - art) / 2;
  const radius = rounded ? size * 0.22 : 0;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" width="${String(size)}" height="${String(size)}">`,
    `<rect width="${String(size)}" height="${String(size)}" rx="${String(radius)}" fill="${light.colors.primary}"/>`,
    `<svg x="${String(offset)}" y="${String(offset)}" width="${String(art)}" height="${String(art)}" viewBox="0 0 240 240">${inner}</svg>`,
    '</svg>',
  ].join('');
}

writeFileSync(`${root}public/icon.svg`, icon(240, 0.86, true));

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ deviceScaleFactor: 1 });
const outputs: readonly (readonly [string, number, number, boolean])[] = [
  ['apple-touch-icon.png', 180, 0.8, false],
  ['icon-192.png', 192, 0.84, true],
  ['icon-512.png', 512, 0.84, true],
  ['icon-maskable-512.png', 512, 0.62, false],
];
for (const [file, size, scale, rounded] of outputs) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${icon(size, scale, rounded)}</body></html>`,
  );
  await page
    .locator('svg')
    .first()
    .screenshot({ path: `${root}public/${file}`, omitBackground: true });
  console.log(`public/${file}`);
}
await browser.close();
