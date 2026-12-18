import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

/**
 * «Com pagues?»: cash or the terminal said in the cart and changed on the order's page, a big order collected before
 * it's prepared (ADR 0018), and an order left half-way on the bank's page that is paid when they get it instead.
 */

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

/** Beers in the cart, brought to table 12, with Bizum from our own page on. */
async function cartToTable(page: Page, beers: number): Promise<void> {
  await page.goto('/quina-2026/t/k7m2q');
  const menu = page.getByRole('link', { name: /Veure el menú i demanar/u });
  await expect(menu).toBeVisible();
  await mock(page, 'setBizum', true);
  await menu.click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  const sheet = page.getByRole('dialog', { name: 'Cervesa' });
  for (let count = 1; count < beers; count += 1) await sheet.getByRole('button', { name: 'Més' }).click();
  await sheet.getByRole('button', { name: /^Afegir/u }).click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  // The switch reaches the app through `event.updated`, up to 2 s on: the methods follow, live. A first order on this
  // phone has none picked: «Com pagues?» starts on its big cards.
  const bizum = page.getByRole('radio', { name: 'Bizum' });
  await expect(bizum).toBeAttached();
  await expect(bizum).not.toBeChecked();
}

async function orders(page: Page): Promise<number> {
  return page.evaluate(() => {
    const host: Window & { __mock?: { server: { state: { orders: { status: string }[] } } } } = window;
    return host.__mock?.server.state.orders.filter((order) => order.status !== 'cancelled').length ?? 0;
  });
}

async function saidToPay(page: Page): Promise<string | undefined> {
  return page.evaluate(() => {
    const host: Window & {
      __mock?: { server: { state: { orders: { handoverPayment?: { method: string } }[] } } };
    } = window;
    return host.__mock?.server.state.orders[0]?.handoverPayment?.method;
  });
}

test('says in the cart how they’ll pay, and changes it on the order’s page until it’s paid', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await expect(page.getByText('Opcional', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^20\s€, cap/u }).click();
  await expect(page.getByText(/^Portes 20.€: et tornem 15,00.€$/u)).toBeVisible();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* en rebre-la$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);

  // What they said, picked, and theirs to change.
  const how = page.getByRole('region', { name: 'Com pagues?' });
  await expect(how.getByRole('radio', { name: 'Efectiu' })).toBeChecked();
  await expect(how.getByRole('button', { name: /^20\s€, 1/u })).toBeVisible();
  await expect.poll(() => saidToPay(page)).toBe('cash');
  await how.getByRole('radio', { name: 'Datàfon' }).check();
  await expect(how.getByText('Et portem el datàfon.')).toBeVisible();
  // It shows at once; the API has it a moment later, and a reload still knows.
  await expect.poll(() => saidToPay(page)).toBe('card');
  await page.reload();
  await expect(how.getByRole('radio', { name: 'Datàfon' })).toBeChecked();

  // Or they pay it now after all.
  await how.getByRole('radio', { name: 'Bizum' }).check();
  await expect(how.getByRole('button', { name: /^Pagar 5,00.* amb Bizum/u })).toBeVisible();

  // The next order starts on the way they said last (looking at Bizum didn't pay with it).
  await page.goto('/quina-2026/menu');
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Afegir/u })
    .click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await expect(page.getByRole('radio', { name: 'Datàfon' })).toBeChecked();
});

test('a big order says it’s collected first, waits for it, and is prepared once it’s paid', async ({ page }) => {
  await cartToTable(page, 21);
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await expect(
    page.getByRole('main').getByText('És una comanda gran: passem a cobrar-te i la preparem.'),
  ).toBeVisible();
  await page.getByRole('button', { name: /en rebre-la$/u }).click();
  await expect(page.getByText('Ara passem a cobrar-te', { exact: true })).toBeVisible();
  await expect(page.getByText('Quan estigui pagada, la preparem.')).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toHaveCount(0);

  await mock(page, 'collect', orderIdFrom(page));
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Estat de la comanda' }).getByText('Pagada')).toBeVisible();
});

test('pays an order on hold from the phone, with Bizum', async ({ page }) => {
  await cartToTable(page, 21);
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /en rebre-la$/u }).click();
  await expect(page.getByText('Ara passem a cobrar-te', { exact: true })).toBeVisible();
  const how = page.getByRole('region', { name: 'Com pagues?' });
  await how.getByRole('radio', { name: 'Bizum' }).check();
  await how.getByLabel('El teu mòbil').fill('600 00 00 01');
  await how.getByRole('button', { name: /^Pagar 52,50.* amb Bizum/u }).click();
  await expect(page.getByRole('heading', { name: "Accepta el Bizum a l'app del teu banc" })).toBeVisible();
  // The big card still says where the order is.
  await expect(page.getByText('Ara passem a cobrar-te', { exact: true })).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
});

test('an order left on the bank’s page is paid when they get it instead, and stays one order', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByRole('radio', { name: 'Targeta' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);

  // They leave without paying, and open the app again.
  await page.goto('/quina-2026');
  await page.getByRole('link', { name: /Falta pagar-la/u }).click();
  await expect(page.getByText('Confirmant el pagament…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Pagar 5,00.* amb Bizum/u })).toBeVisible();
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: 'Pagar quan me la portin' }).click();
  await expect(page.getByText('Comanda enviada!').first()).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Com pagues?' }).getByRole('radio', { name: 'Efectiu' })).toBeChecked();
  await expect.poll(() => orders(page)).toBe(1);
  await page.goto('/quina-2026/cistella');
  await expect(page.getByText('La cistella és buida')).toBeVisible();
});

test('back in the cart from the bank’s page, paying later is for the same order', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByRole('radio', { name: 'Targeta' }).check();
  await page.getByRole('button', { name: /amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'La cistella' })).toBeVisible();
  await page.getByRole('radio', { name: 'Datàfon' }).check();
  await page.getByRole('button', { name: /en rebre-la$/u }).click();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect.poll(() => orders(page)).toBe(1);
});

test('picks how to pay first, then what it needs shows under the small cards', async ({ page }) => {
  await cartToTable(page, 2);
  const button = page.getByRole('button', { name: 'Tria com pagues' });
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByText('Ara, amb el mòbil', { exact: true })).toBeVisible();
  // Muted, not disabled: it takes them to the cards. Pressed from the keyboard, as Playwright won't click a button
  // that's aria-disabled (and a forced click can land beside it while the page settles).
  await button.press('Enter');
  await expect(page.getByRole('radio', { name: 'Bizum' })).toBeFocused();
  await page.getByRole('radio', { name: 'Bizum' }).check();
  await expect(page.getByLabel('El teu mòbil')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Demanar i pagar 5,00.* amb Bizum$/u })).toBeVisible();
  await page.getByRole('radio', { name: 'Datàfon' }).check();
  await expect(page.getByText('Et portem el datàfon.')).toBeVisible();
  await expect(page.getByLabel('El teu mòbil')).toHaveCount(0);
});

test('a number with no Bizum says so, and the card is one tap away', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByRole('radio', { name: 'Bizum' }).check();
  await page.getByLabel('El teu mòbil').fill('600 00 00 99');
  await page.getByRole('button', { name: /amb Bizum$/u }).click();
  await expect(page.getByText(/Aquest número no té Bizum/u)).toBeVisible();
  await page.getByRole('button', { name: 'Pagar amb targeta', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Targeta' })).toBeChecked();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await expect.poll(() => orders(page)).toBe(1);
});

test('keeps the number they were typing while they look at another way', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByRole('radio', { name: 'Bizum' }).check();
  await page.getByLabel('El teu mòbil').fill('600 00 00 01');
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('radio', { name: 'Bizum' }).check();
  await expect(page.getByLabel('El teu mòbil')).toHaveValue(/600/u);
});

test('asks for the notes and coins only on the order’s page, or never, as the managers say', async ({ page }) => {
  await cartToTable(page, 2);
  await mock(page, 'setAskCashAmount', 'afterOrdering');
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  // The switch reaches the app through `event.updated`.
  await expect(page.getByRole('group', { name: /Amb què pagaràs/u })).toHaveCount(0);
  await page.getByRole('button', { name: /en rebre-la$/u }).click();
  const how = page.getByRole('region', { name: 'Com pagues?' });
  await expect(how.getByRole('radio', { name: 'Efectiu' })).toBeChecked();
  await expect(how.getByRole('group', { name: /Amb què pagaràs/u })).toBeVisible();

  await mock(page, 'setAskCashAmount', 'never');
  await expect(how.getByRole('group', { name: /Amb què pagaràs/u })).toHaveCount(0);
  await expect(how.getByRole('radio', { name: 'Efectiu' })).toBeChecked();
});
