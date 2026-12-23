import type { Page } from '@playwright/test';

/**
 * Redsys's card frame for the tests, at its own address: three fields, and the words its script and ours exchange, as
 * its pages did on 23 Dec 2026 (docs/spec/api.md › The card form). `site` says whether the bank lists this site.
 */
const FRAME = (listed: boolean) => `<!doctype html><html><body style="margin:0">
<div style="height:20px"></div>
<input id="card-number" aria-label="Número" autocomplete="cc-number"><input id="card-expiration" aria-label="Caducitat">
<input id="card-cvv" aria-label="CVV">
<script>
  let site, used = false;
  const value = (id) => document.getElementById(id).value.replaceAll(' ', '');
  addEventListener('message', (event) => {
    if (event.data.payFromModule) {
      if (site === undefined) parent.postMessage({ error: 'msg18' }, '*');
      else parent.postMessage('merchantValidation', site);
    } else if (event.data === 'domain') {
      if (${String(listed)}) site = event.origin;
    } else if (event.data.validation === 'OK') {
      const card = value('card-number');
      if (card === '') parent.postMessage({ error: 'msg1' }, site);
      else if (!card.endsWith('3')) parent.postMessage({ error: 'msg16' }, site);
      else {
        parent.postMessage({ idOper: used ? '-1' : 'a998ca443f05c8ffc79b4c59f7bbb2ceec7e2646' }, site);
        used = true;
      }
    }
  });
</script></body></html>`;

export type FrameKind = 'works' | 'notListed' | 'blocked';

/** Puts it where the app looks for Redsys's: `blocked` is what a browser does with a site the bank doesn't list. */
export async function cardFrame(page: Page, kind: FrameKind = 'works'): Promise<void> {
  await page.route('https://sis-t.redsys.es:25443/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      headers: kind === 'blocked' ? { 'content-security-policy': "frame-ancestors 'none'" } : {},
      body: FRAME(kind === 'works'),
    }),
  );
}

export async function typeCard(page: Page, number = '4548 8100 0000 0003'): Promise<void> {
  const frame = page.frameLocator('iframe[title="Dades de la targeta"]');
  await frame.getByLabel('Número').fill(number);
  await frame.getByLabel('Caducitat').fill('12 / 49');
  await frame.getByLabel('CVV').fill('123');
}
