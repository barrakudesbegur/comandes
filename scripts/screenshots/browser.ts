// Chrome through Playwright: one context per look (size, pixel ratio, theme), the member app's dev sign-in, taps that
// wait for the UI to settle, and the clock set to just after the night, so ages read the same on every run.
/// <reference lib="dom" /> -- the functions given to `page.evaluate` run in Chrome.
import { type Browser, type BrowserContext, chromium, type Locator, type Page } from 'playwright';

import { apiOrigin, memberOrigin } from './stack.ts';

export interface Look {
  readonly width: number;
  readonly height: number;
  /** Device pixels per CSS pixel. */
  readonly scale: number;
  readonly scheme: 'light' | 'dark';
}

export async function launch(): Promise<Browser> {
  // The system's Chrome, as the customer app's e2e tests use (playwright.config.ts).
  return chromium.launch({ channel: 'chrome', headless: true });
}

/** A fresh context with this look, its clock fixed at `now` (epoch ms). */
export async function open(browser: Browser, look: Look, now: number): Promise<Page> {
  const touch = look.width < 900;
  const context = await browser.newContext({
    viewport: { width: look.width, height: look.height },
    deviceScaleFactor: look.scale,
    isMobile: touch,
    hasTouch: touch,
    colorScheme: look.scheme,
    // Sheets and steps only fade, so every shot lands on a settled frame.
    reducedMotion: 'reduce',
    locale: 'ca-ES',
    timezoneId: 'Europe/Madrid',
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(now));
  return page;
}

export async function resize(page: Page, look: Look): Promise<void> {
  await page.setViewportSize({ width: look.width, height: look.height });
  await page.emulateMedia({ colorScheme: look.scheme });
}

/**
 * Waits for the fonts, the images and the transitions. Lazy images below the fold never load, so the wait for images
 * gives up after a few seconds.
 */
export async function settle(page: Page, ms = 900): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const loading = [...document.images]
      .filter((image) => !image.complete)
      .map(
        (image) =>
          new Promise<void>((resolve) => {
            for (const type of ['load', 'error']) {
              image.addEventListener(
                type,
                () => {
                  resolve();
                },
                { once: true },
              );
            }
          }),
      );
    await Promise.race([
      Promise.all(loading),
      new Promise<void>((resolve) => {
        setTimeout(resolve, 4000);
      }),
    ]);
  });
  await page.waitForTimeout(ms);
}

export function text(page: Page, label: string | RegExp): Locator {
  return page.getByText(label, { exact: typeof label === 'string' }).first();
}

/** Taps what shows this text (or the control with this accessible name and role), then lets the UI settle. */
export async function tap(target: Locator, ms = 700): Promise<void> {
  await target.click();
  await target.page().waitForTimeout(ms);
}

export function memberUrl(path: string): string {
  return `${memberOrigin}${path}`;
}

export function customerUrl(path: string): string {
  return `${apiOrigin}${path}`;
}

/** Opens `url` afresh: a blank page first, so even the same address loads again from the start. */
export async function go(page: Page, url: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(url, { waitUntil: 'load' });
  await settle(page, 2500);
}

/** Signs in to the member app with the dev login (local builds only), skipping the PIN if it's asked for. */
export async function signInMember(page: Page, email: string): Promise<void> {
  await page.goto(memberUrl('/'), { waitUntil: 'load', timeout: 240_000 });
  const field = page.getByLabel('Correu (només en local)');
  await field.waitFor({ timeout: 240_000 });
  await field.fill(email);
  await tap(text(page, 'Entrada de prova'), 2500);
  if (page.url().endsWith('/pin')) await tap(text(page, 'Ara no'), 1000);
}

/** Hides a row whose text is exactly this (dev-only entries such as «Components»). */
export async function hideRow(page: Page, label: string): Promise<void> {
  await page.evaluate((wanted) => {
    for (const element of document.querySelectorAll('[role="button"], a')) {
      if (element instanceof HTMLElement && element.innerText.trim().split('\n')[0] === wanted) {
        element.style.display = 'none';
      }
    }
  }, label);
}

export async function closeAll(pages: Iterable<Page>): Promise<void> {
  const contexts = new Set<BrowserContext>();
  for (const page of pages) contexts.add(page.context());
  for (const context of contexts) await context.close();
}
