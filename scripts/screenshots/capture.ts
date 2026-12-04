// Runs scenes on pages kept open per person and look, so each member signs in once per pixel ratio. A page is resized
// to each shot's look; scenes reload their screen, so nothing carries over between shots.
import type { Browser, Page } from 'playwright';

import { closeAll, customerUrl, go, type Look, open, resize, settle, signInMember } from './browser.ts';
import { type Night, person } from './night.ts';
import { enrolTablet, SCENES, type SceneName, type Who } from './scenes.ts';

export class Pages {
  readonly #browser: Browser;
  readonly #night: Night;
  readonly #now: number;
  readonly #pages = new Map<string, Page>();

  constructor(browser: Browser, night: Night, now: number) {
    this.#browser = browser;
    this.#night = night;
    this.#now = now;
  }

  /** A page for `who`, resized to `look`: opened (and signed in) the first time. */
  async get(who: Who, look: Look): Promise<Page> {
    const touch = look.width < 900;
    const key = `${JSON.stringify(who)}@${String(look.scale)}${touch ? 'touch' : ''}`;
    let page = this.#pages.get(key);
    if (page === undefined) {
      page = await open(this.#browser, look, this.#now);
      await this.#prepare(page, who);
      this.#pages.set(key, page);
    }
    await resize(page, look);
    return page;
  }

  async #prepare(page: Page, who: Who): Promise<void> {
    const night = this.#night;
    if (who.kind === 'member') {
      await signInMember(page, person(who.member).email);
    } else if (who.kind === 'sharedTablet') {
      await signInMember(page, person('martina').email);
      await enrolTablet(page, night);
    } else if (who.kind === 'customer') {
      // What the customer's phone keeps: their token (from their order) and the table from the QR.
      const token = who.name === undefined ? undefined : night.customers.get(who.name)?.token;
      const table = who.table === undefined ? undefined : night.tables.get(who.table);
      await page.addInitScript(
        ({ slug, token: ct, table: tableId }) => {
          if (ct !== undefined) localStorage.setItem(`comandes:ct:${slug}`, ct);
          if (tableId !== undefined) localStorage.setItem(`comandes:table:${slug}`, tableId);
        },
        { slug: night.slug, token, table },
      );
      await go(page, customerUrl(`/${night.slug}`));
    }
  }

  /** Opens a scene at `look` and returns the screenshot (PNG). */
  async shoot(scene: SceneName, look: Look): Promise<Buffer> {
    const { who, show } = SCENES[scene];
    const page = await this.get(who, look);
    await show(page, this.#night);
    await settle(page);
    return page.screenshot({ type: 'png' });
  }

  async close(): Promise<void> {
    await closeAll(this.#pages.values());
    this.#pages.clear();
  }
}
