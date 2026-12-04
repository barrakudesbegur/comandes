// Turns screenshots into the files: WebP for the README (encoded by Chrome), and the store images (a caption over the
// real screen, at the screen's own pixels, on a Pastel ground), the flow strip and the Play feature graphic, all drawn
// as HTML in Chrome with the app's fonts and theme tokens.
/// <reference lib="dom" /> -- the functions given to `page.evaluate` run in Chrome.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright';

import { boxShadow, dark, dropShadow, light, rgba, type Theme } from '@comandes/theme';

import { withoutAlpha } from './png.ts';

const root = join(import.meta.dirname, '..', '..');

function dataUrl(type: string, bytes: Buffer): string {
  return `data:${type};base64,${bytes.toString('base64')}`;
}

/** The app's two fonts (variable), from the customer app's dependencies, inlined. */
function fontFaces(): string {
  const font = (family: string, file: string) =>
    `@font-face { font-family: '${family}'; font-weight: 200 1000; src: url('${dataUrl(
      'font/woff2',
      readFileSync(join(root, 'node_modules/@fontsource-variable', file)),
    )}') format('woff2'); }`;
  return [
    font('Bricolage Grotesque', 'bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2'),
    font('Nunito', 'nunito/files/nunito-latin-wght-normal.woff2'),
  ].join('\n');
}

function illustration(name: string): string {
  return dataUrl('image/svg+xml', readFileSync(join(root, 'design', name)));
}

function escape(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** A page `width` × `height` CSS pixels at `scale`, showing `html`. */
async function render(
  browser: Browser,
  size: { readonly width: number; readonly height: number; readonly scale: number },
  html: string,
): Promise<Buffer> {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
  });
  try {
    const page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    return await page.screenshot({ type: 'png' });
  } finally {
    await context.close();
  }
}

/** Chrome's own WebP encoder, resizing to at most `maxWidth` pixels wide. */
export async function toWebp(page: Page, png: Buffer, quality: number, maxWidth?: number): Promise<Buffer> {
  const base64 = await page.evaluate(
    async ({ source, q, max }) => {
      const bitmap = await createImageBitmap(await (await fetch(source)).blob());
      const k = max === undefined ? 1 : Math.min(1, max / bitmap.width);
      const canvas = new OffscreenCanvas(Math.round(bitmap.width * k), Math.round(bitmap.height * k));
      const context = canvas.getContext('2d');
      if (context === null) throw new Error('No 2D canvas');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/webp', quality: q });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      return btoa(binary);
    },
    { source: dataUrl('image/png', png), q: quality, max: maxWidth },
  );
  return Buffer.from(base64, 'base64');
}

// Store screenshots ---------------------------------------------------------------------------------------------------

/** The grounds behind the store screens, in turn: the category cards' colours. */
export type Tone = 'catMix' | 'catDrink' | 'catBeer' | 'catFood' | 'catCard';

export interface Canvas {
  /** In CSS pixels; the file is this × `scale`. */
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** Room for the caption above the screen, and the margin around it, in CSS pixels. */
  readonly caption: number;
  readonly margin: number;
  readonly fontSize: number;
}

/** The look a screen inside this canvas is captured at, so it lands at its own pixels. */
export function screenLook(canvas: Canvas, scheme: 'light' | 'dark') {
  return {
    width: canvas.width - 2 * canvas.margin,
    height: canvas.height - canvas.caption - canvas.margin,
    scale: canvas.scale,
    scheme,
  } as const;
}

/** One store image: the caption, then the screen with rounded corners, on the tone's ground. No alpha (PNG). */
export async function storeImage(
  browser: Browser,
  canvas: Canvas,
  screen: Buffer,
  caption: string,
  tone: Tone,
  scheme: 'light' | 'dark',
): Promise<Buffer> {
  const theme: Theme = scheme === 'dark' ? dark : light;
  const colors = theme.colors;
  const look = screenLook(canvas, scheme);
  const radius = Math.round(canvas.width * (canvas.width > canvas.height ? 0.018 : 0.07));
  const blob = Math.round(Math.max(canvas.width, canvas.height) * 0.55);
  const html = `<!doctype html><html><head><style>
${fontFaces()}
html, body { margin: 0; }
body { width: ${String(canvas.width)}px; height: ${String(canvas.height)}px; position: relative; overflow: hidden;
  background: ${scheme === 'dark' ? colors.bg : colors[tone]}; }
.blob { position: absolute; width: ${String(blob)}px; height: ${String(blob)}px; border-radius: 50%;
  right: ${String(-blob * 0.32)}px; top: ${String(-blob * 0.42)}px; background: ${colors.primarySoft}; opacity: 0.85; }
.dot { position: absolute; border-radius: 50%; background: ${colors.primary}; opacity: 0.28; }
h1 { position: absolute; left: ${String(canvas.margin)}px; right: ${String(canvas.margin)}px; top: 0;
  height: ${String(canvas.caption)}px; margin: 0; display: flex; align-items: center; justify-content: center;
  text-align: center; color: ${colors.text}; font: 800 ${String(canvas.fontSize)}px/1.05 'Bricolage Grotesque';
  letter-spacing: -0.015em; text-wrap: balance; }
img { position: absolute; left: ${String(canvas.margin)}px; top: ${String(canvas.caption)}px;
  width: ${String(look.width)}px; height: ${String(look.height)}px; border-radius: ${String(radius)}px;
  box-shadow: 0 ${String(canvas.margin / 3)}px ${String(canvas.margin)}px ${rgba(theme.shadows.card.color)};
  outline: ${String(Math.max(2, canvas.margin / 8))}px solid ${scheme === 'dark' ? colors.line : colors.surface}; }
</style></head><body>
<div class="blob"></div>
<div class="dot" style="width:${String(canvas.margin * 0.7)}px;height:${String(canvas.margin * 0.7)}px;left:${String(canvas.margin * 0.9)}px;top:${String(canvas.caption * 0.18)}px"></div>
<h1>${escape(caption)}</h1>
<img src="${dataUrl('image/png', screen)}" alt="">
</body></html>`;
  return withoutAlpha(await render(browser, canvas, html));
}

// The flow strip ------------------------------------------------------------------------------------------------------

export interface FlowFrame {
  readonly png: Buffer;
  /** The frame's width over its height. */
  readonly ratio: number;
  readonly label: string;
}

/** The night's story in one picture: the frames side by side, the same height, each with its step underneath. */
export async function flowStrip(browser: Browser, frames: readonly FlowFrame[]): Promise<Buffer> {
  const colors = light.colors;
  const height = 560;
  const gap = 40;
  const width = Math.round(frames.reduce((sum, frame) => sum + frame.ratio * height, 0) + gap * (frames.length + 1));
  const cells = frames
    .map(
      (frame, index) => `<figure style="width:${String(Math.round(frame.ratio * height))}px">
  <img src="${dataUrl('image/png', frame.png)}" style="height:${String(height)}px" alt="">
  <figcaption><b>${String(index + 1)}</b>${escape(frame.label)}</figcaption>
</figure>`,
    )
    .join('\n');
  const html = `<!doctype html><html><head><style>
${fontFaces()}
html, body { margin: 0; }
body { width: ${String(width)}px; height: ${String(height + 120)}px; background: ${colors.bg}; display: flex;
  gap: ${String(gap)}px; padding: 28px ${String(gap)}px 0; box-sizing: border-box; }
figure { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 18px; }
img { display: block; border-radius: 22px; box-shadow: ${boxShadow(light.shadows.card)}; }
figcaption { font: 700 22px/1.2 'Nunito'; color: ${colors.text}; display: flex; align-items: center; gap: 10px; }
b { display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: 50%;
  background: ${colors.primary}; color: ${colors.onPrimary}; font: 800 20px 'Bricolage Grotesque'; }
</style></head><body>${cells}</body></html>`;
  return render(browser, { width, height: height + 120, scale: 2 }, html);
}

// The Play feature graphic --------------------------------------------------------------------------------------------

/** 1024 × 500: the name, a one-line tagline, and the comanda among some of the menu's stickers. */
export async function featureGraphic(browser: Browser, tagline: string): Promise<Buffer> {
  const colors = light.colors;
  const sticker = (file: string, style: string) =>
    `<img src="${illustration(file)}" style="position:absolute;${style}" alt="">`;
  const html = `<!doctype html><html><head><style>
${fontFaces()}
html, body { margin: 0; }
body { width: 1024px; height: 500px; position: relative; overflow: hidden; background: ${colors.bg}; }
h1 { position: absolute; left: 64px; top: 168px; margin: 0; color: ${colors.primary};
  font: 800 94px/1 'Bricolage Grotesque'; letter-spacing: -0.02em; }
p { position: absolute; left: 67px; top: 290px; margin: 0; white-space: nowrap; color: ${colors.text};
  font: 800 25px/1.25 'Nunito'; }
.blob { position: absolute; left: 616px; top: 54px; width: 392px; height: 392px; border-radius: 47% 53% 50% 50%;
  background: ${colors.primary}; transform: rotate(-8deg); }
.dot { position: absolute; border-radius: 50%; background: ${colors.primary}; opacity: 0.35; }
img { filter: ${dropShadow(light.shadows.sticker)}; }
</style></head><body>
<div class="blob"></div>
<div class="dot" style="left:560px;top:52px;width:26px;height:26px"></div>
<div class="dot" style="left:584px;top:440px;width:18px;height:18px"></div>
<h1>Comandes</h1>
<p>${escape(tagline)}</p>
${sticker('app-icon/sticker.svg', 'left:690px;top:100px;width:300px;height:300px;transform:rotate(-5deg)')}
${sticker('illustrations/product-cervesa.svg', 'left:604px;top:28px;width:136px;height:136px;transform:rotate(-12deg)')}
${sticker('illustrations/combination-combinat-gin-tonica.svg', 'left:890px;top:22px;width:128px;height:128px;transform:rotate(12deg)')}
${sticker('illustrations/product-bikini.svg', 'left:600px;top:330px;width:136px;height:136px;transform:rotate(-8deg)')}
${sticker('illustrations/product-cartro-normal.svg', 'left:884px;top:340px;width:128px;height:128px;transform:rotate(9deg)')}
</body></html>`;
  return withoutAlpha(await render(browser, { width: 1024, height: 500, scale: 1 }, html));
}
