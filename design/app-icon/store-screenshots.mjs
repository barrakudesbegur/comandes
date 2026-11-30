// Takes the Google Play screenshots of the member app, in Chrome, on the fake API's made-up Quina night.
//
//   EXPO_PUBLIC_FAKE_API=1 npm run dev -w @comandes/member -- --web --port 8095   # in another terminal
//   node design/app-icon/store-screenshots.mjs [http://localhost:8095]
//
// Phone: 432 x 864 at 2.5x (1080 x 2160, 1:2, the tallest Play takes). Tablet: 1280 x 800 at 1.5x (1920 x 1200).
// JPEG, because Play wants screenshots without alpha. The bar view comes from the dev route /dev/bar (the fake API has
// no stations); its dev-only buttons and the «dades inventades» label are hidden, so it looks like the release build.
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from 'playwright';

const ORIGIN = process.argv[2] ?? 'http://localhost:8095';
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'store', 'screenshots');
const EVENT = 'evt_01mawhdag10000000000000001';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome', headless: true });

async function context(viewport, scale, mobile) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: scale,
    isMobile: mobile,
    hasTouch: mobile,
    locale: 'ca-ES',
    timezoneId: 'Europe/Madrid',
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle', timeout: 180_000 });
  await page.getByLabel('Correu (només en local)').fill('laia@example.org');
  await page.getByText('Entrada de prova', { exact: true }).click();
  await page.waitForURL(/\/nova$/u);
  return page;
}

const tap = async (page, text, which = 'first') => {
  await page.getByText(text, { exact: true })[which]().click();
  await page.waitForTimeout(700);
};

const shot = async (page, name) => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 90 });
  console.log(name);
};

/** Hides what only the dev demo shows: its buttons and its «made-up data» label. */
const releaseLook = (page) =>
  page.evaluate(() => {
    for (const el of document.querySelectorAll('[role="button"], button')) {
      const text = el.textContent?.trim() ?? '';
      if (text === 'Simular nova comanda' || text === 'Tallar la connexió') el.style.visibility = 'hidden';
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.nodeValue?.includes('Prova · dades inventades · ') === true) {
        node.nodeValue = node.nodeValue.replace('Prova · dades inventades · ', '');
      }
    }
  });

// Phone ---------------------------------------------------------------------------------------------------------------
{
  const page = await context({ width: 432, height: 864 }, 2.5, true);
  for (const entry of ['Cervesa', 'Cervesa', 'Patates xips', 'Refresc', 'Coca-Cola', 'Afegir']) await tap(page, entry);
  await shot(page, 'phone-1-nova');
  await tap(page, 'Continuar');
  await tap(page, 'Cobrar ara');
  await tap(page, 'Efectiu');
  await tap(page, '20 €');
  await shot(page, 'phone-2-cobrar');
  await page.goto(`${ORIGIN}/${EVENT}/comandes`, { waitUntil: 'networkidle' });
  await shot(page, 'phone-3-comandes');
  await page.goto(`${ORIGIN}/${EVENT}/per-portar`, { waitUntil: 'networkidle' });
  await shot(page, 'phone-4-per-portar');
  await page.context().close();
}

// Tablet: the bar view ------------------------------------------------------------------------------------------------
{
  const page = await context({ width: 1280, height: 800 }, 1.5, false);
  await page.goto(`${ORIGIN}/dev/bar`, { waitUntil: 'networkidle' });
  await tap(page, 'Pau');
  await tap(page, 'Anar a la barra');
  await releaseLook(page);
  await shot(page, 'tablet-1-barra');
  await tap(page, 'Venda');
  for (const entry of ['Cervesa', 'Cervesa', 'Aigua', 'Patates xips']) await tap(page, entry, 'last');
  await releaseLook(page);
  await shot(page, 'tablet-2-venda');
  await page.context().close();
}

await browser.close();
