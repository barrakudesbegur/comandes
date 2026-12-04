// One order's story, played in the apps and caught at each step: a customer orders from table B2 on their phone, it
// rings on the bar's tablet and is marked «Llest», Pau takes it to the table and charges it, and the customer's phone
// says it's there. It adds an order to the night, so it runs after every other shot.
import type { Browser, Page } from 'playwright';

import { customerUrl, go, type Look, memberUrl, open, settle, tap, text } from './browser.ts';
import type { Pages } from './capture.ts';
import type { Night } from './night.ts';
import { SCENES } from './scenes.ts';

export interface FlowShots {
  readonly checkout: Buffer;
  readonly barArrived: Buffer;
  readonly handover: Buffer;
  readonly delivered: Buffer;
}

const NAME = 'Mar';
const TABLE = 'B2';

async function shot(page: Page): Promise<Buffer> {
  await settle(page);
  return page.screenshot({ type: 'png' });
}

/** The smallest block around `label` that also holds a control named `control`: a ticket, a card. */
function cardWith(page: Page, label: string | RegExp, control: string | RegExp) {
  return page
    .getByText(label, { exact: typeof label === 'string' })
    .first()
    .locator(
      typeof control === 'string'
        ? `xpath=ancestor::div[.//*[normalize-space(text())="${control}"]][1]`
        : 'xpath=ancestor::div[.//*[starts-with(normalize-space(text()), "Cobrar ")]][1]',
    );
}

export async function playFlow(
  browser: Browser,
  pages: Pages,
  night: Night,
  looks: { readonly phone: Look; readonly tablet: Look },
  now: number,
): Promise<FlowShots> {
  // The bar's tablet, waiting.
  const bar = await pages.get(SCENES.bar.who, looks.tablet);
  await SCENES.bar.show(bar, night);

  // The customer scans B2's QR and orders a gin and tonic and a beer, to pay when it comes.
  const customer = await open(browser, looks.phone, now);
  const tableId = night.tables.get(TABLE);
  if (tableId === undefined) throw new Error(`No table ${TABLE}`);
  await go(customer, customerUrl(`/${night.slug}/t/${tableId}`));
  await go(customer, customerUrl(`/${night.slug}/menu`));
  await tap(text(customer, /^Combinat/u), 1000);
  await tap(text(customer, 'Gintònic'), 800);
  await tap(text(customer, /^Afegir/u), 1200);
  await tap(text(customer, /^Birra/u), 1000);
  await tap(text(customer, 'Estrella'), 800);
  await tap(text(customer, /^Afegir/u), 1200);
  await tap(text(customer, 'Veure la cistella'), 1500);
  await tap(text(customer, `Portar-m'ho a la taula ${TABLE}`));
  await customer.getByPlaceholder('El teu nom').fill(NAME);
  await tap(text(customer, "Pagar quan m'ho portin"));
  const checkout = await shot(customer);
  await tap(text(customer, /^Demanar i pagar/u), 3000);
  await settle(customer);
  const number = /EL TEU NÚMERO\s+(\d+)/iu.exec(await customer.innerText('body'))?.[1];
  if (number === undefined) throw new Error('The order page shows no number');

  // It rings at the bar: the newest ticket, at the end of the queue.
  const ticket = text(bar, NAME);
  await ticket.waitFor({ timeout: 20_000 });
  await ticket.scrollIntoViewIfNeeded();
  const barArrived = await shot(bar);
  await tap(cardWith(bar, NAME, 'Llest').getByText('Llest', { exact: true }).first(), 1200);

  // Pau sees it on his table, takes it, and hands it over with the money.
  const pau = await pages.get({ kind: 'member', member: 'pau' }, looks.phone);
  await go(pau, memberUrl(`/${night.eventId}/per-portar`));
  await tap(pau.getByLabel(`Triar la comanda ${number}, Taula ${TABLE}`, { exact: true }));
  // Playwright's text engine trips on a quote inside a regular expression, so the match skips it.
  await tap(text(pau, /ho emporto \(\d/u), 1500);
  await tap(
    cardWith(pau, number, /^Cobrar /u)
      .getByText(/^Cobrar \d/u)
      .first(),
    1500,
  );
  const handover = await shot(pau);
  await tap(text(pau, /^Lliurar i cobrar/u), 1200);
  await tap(text(pau, 'Efectiu'));
  await tap(text(pau, '20 €'));
  await tap(text(pau, 'Cobrat en efectiu'), 2500);

  // The customer's phone: delivered.
  await settle(customer, 2500);
  const delivered = await shot(customer);
  await customer.context().close();
  return { checkout, barArrived, handover, delivered };
}
