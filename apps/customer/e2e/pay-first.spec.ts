import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

/**
 * Paying later: «Com pagaràs?», a big order collected before it's prepared (ADR 0018), and an order left half-way on the
 * bank's page that is paid when they get it instead.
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
  // The switch reaches the app through `event.updated`, up to 2 s on: the methods follow, live.
  await expect(page.getByRole('radio', { name: /^Bizum/u })).toBeChecked();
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

test('says how they’ll pay with one tap, and can change it', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByText("Pagar quan m'ho portin").click();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* després$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);

  const how = page.getByRole('group', { name: /Com pagaràs\?/u });
  await how.getByText('Amb 20').click();
  await expect(how.getByText(/Portarem 15,00.* de canvi\./u)).toBeVisible();
  await how.getByText('Targeta').click();
  await expect(how.getByText('Portarem el datàfon.')).toBeVisible();
  // It shows at once; the API has it a moment later, and a reload still knows.
  await expect.poll(() => saidToPay(page)).toBe('card');
  await page.reload();
  await expect(how.getByRole('radio', { name: 'Targeta' })).toBeChecked();

  // The next order starts on the way they paid this one.
  await page.goto('/quina-2026/menu');
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Afegir/u })
    .click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await expect(page.getByRole('radio', { name: /^Pagar quan m'ho portin/u })).toBeChecked();
});

test('a big order says it’s collected first, waits for it, and is prepared once it’s paid', async ({ page }) => {
  await cartToTable(page, 13);
  await page.getByText("Pagar quan m'ho portin").click();
  await expect(
    page.getByRole('main').getByText('És una comanda gran: passem a cobrar-te i la preparem.'),
  ).toBeVisible();
  await page.getByRole('button', { name: /després$/u }).click();
  await expect(page.getByText('Ara passem a cobrar-te', { exact: true })).toBeVisible();
  await expect(page.getByText('Quan estigui pagada, la preparem.')).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toHaveCount(0);

  await mock(page, 'collect', orderIdFrom(page));
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect(page.getByText('Pagada', { exact: true })).toBeVisible();
});

test('pays an order on hold from the phone, with Bizum', async ({ page }) => {
  await cartToTable(page, 13);
  await page.getByText("Pagar quan m'ho portin").click();
  await page.getByRole('button', { name: /després$/u }).click();
  await page.getByRole('button', { name: 'Paga ara amb el mòbil' }).click();
  await page.getByLabel('El teu mòbil').fill('600 00 00 01');
  await page.getByRole('button', { name: /^Pagar 32,50.* amb Bizum/u }).click();
  await expect(page.getByRole('heading', { name: "Accepta el Bizum a l'app del teu banc" })).toBeVisible();
  // The big card still says where the order is.
  await expect(page.getByText('Ara passem a cobrar-te', { exact: true })).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
});

test('an order left on the bank’s page is paid when they get it instead, and stays one order', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByText('Targeta', { exact: true }).click();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);

  // They leave without paying, and open the app again.
  await page.goto('/quina-2026');
  await page.getByRole('link', { name: /Falta pagar-la/u }).click();
  await expect(page.getByText('Confirmant el pagament…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Pagar 5,00.* amb Bizum/u })).toBeVisible();
  await page.getByRole('button', { name: 'Pagar quan me la portin' }).click();
  await expect(page.getByText('Comanda enviada!').first()).toBeVisible();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect(page.getByRole('group', { name: /Com pagaràs\?/u })).toBeVisible();
  await expect.poll(() => orders(page)).toBe(1);
  await page.goto('/quina-2026/cistella');
  await expect(page.getByText('La cistella és buida')).toBeVisible();
});

test('back in the cart from the bank’s page, paying later is for the same order', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByText('Targeta', { exact: true }).click();
  await page.getByRole('button', { name: /amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'La cistella' })).toBeVisible();
  await page.getByText("Pagar quan m'ho portin").click();
  await page.getByRole('button', { name: /després$/u }).click();
  await expect(page.getByRole('main').getByText(/La barra ja la prepara/u)).toBeVisible();
  await expect.poll(() => orders(page)).toBe(1);
});

test('a number with no Bizum says so, and the card is one tap away', async ({ page }) => {
  await cartToTable(page, 2);
  await page.getByLabel('El teu mòbil').fill('600 00 00 99');
  await page.getByRole('button', { name: /amb Bizum$/u }).click();
  await expect(page.getByText(/Aquest número no té Bizum/u)).toBeVisible();
  await page.getByRole('button', { name: 'Pagar amb targeta', exact: true }).click();
  await expect(page.getByRole('radio', { name: /^Targeta/u })).toBeChecked();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00.* amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await expect.poll(() => orders(page)).toBe(1);
});
