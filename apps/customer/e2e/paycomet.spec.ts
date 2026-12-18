import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

/**
 * Paying on PAYCOMET's page (ADR 0015), against the mock's pretend page: «Pagar» and «Fallar» come back as the API's
 * return route does, and «Pagar»'s notification lands on `paycometNotify` (manual mode).
 */

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

/** Two beers in the cart, to pick up, with the event switched to PAYCOMET. */
async function cartWithPaycomet(page: Page): Promise<void> {
  await page.goto('/quina-2026');
  // The app mounts once the mock has started: then its controls are there.
  const menu = page.getByRole('link', { name: /Veure el menú i demanar/u });
  await expect(menu).toBeVisible();
  await mock(page, 'setPaycomet', true);
  await menu.click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  const sheet = page.getByRole('dialog', { name: 'Cervesa' });
  await sheet.getByRole('button', { name: 'Més' }).click();
  await sheet.getByRole('button', { name: /^Afegir 2 Cerveses/u }).click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByText('Recollir a la barra').click();
  // The switch reaches the app through `event.updated`: the methods follow.
  await page.getByRole('radio', { name: 'Targeta' }).check();
  await expect(page.getByText('Targeta o Bizum, a la pàgina segura del banc.', { exact: true })).toBeVisible();
}

test('pays on PAYCOMET’s page and comes back to a paid order', async ({ page }) => {
  await cartWithPaycomet(page);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();

  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\/MK[0-9a-z]+$/u);
  await expect(page.getByText('5,00 €')).toBeVisible();
  await page.getByRole('button', { name: 'Pagar' }).click();

  // Back on the order, with the return taken off the URL.
  await expect(page).toHaveURL(/\/quina-2026\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…', { exact: true }).first()).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page.getByText(/Et cridarem pel \d+/u)).toBeVisible();

  // The cart it came from is empty now.
  await page.goto('/quina-2026/cistella');
  await expect(page.getByText('La cistella és buida')).toBeVisible();
});

test('fails on PAYCOMET’s page, tries again from the order, and pays', async ({ page }) => {
  await cartWithPaycomet(page);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await page.getByRole('button', { name: 'Fallar' }).click();

  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  const orderId = orderIdFrom(page);
  await expect(page.getByText("No s'ha pogut pagar", { exact: true })).toBeVisible();
  await expect(page.getByText("La comanda encara t'espera.", { exact: true })).toBeVisible();
  // A reload still knows.
  await page.reload();
  await expect(page.getByText("No s'ha pogut pagar", { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Tornar-ho a provar/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(new RegExp(`/comanda/${orderId}$`, 'u'));
  await expect(page.getByText('Confirmant el pagament…', { exact: true }).first()).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('Back from PAYCOMET’s page to the cart asks for another try on the same order', async ({ page }) => {
  await cartWithPaycomet(page);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  const first = page.url();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'La cistella' })).toBeVisible();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  expect(page.url()).not.toBe(first);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  await expect(page.getByText('Confirmant el pagament…', { exact: true }).first()).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  // One order, not two.
  await page.getByRole('link', { name: 'Inici' }).click();
  await expect(page.getByRole('link', { name: /Rebuda/u })).toHaveCount(1);
});

test('pays with Stripe’s form when PAYCOMET can’t start a payment', async ({ page }) => {
  await cartWithPaycomet(page);
  await mock(page, 'setPaycometDown', true);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page.getByText('Paga aquí mateix.')).toBeVisible();
  await page.getByRole('button', { name: /Apple Pay · 5,00/u }).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
});

test('pays with Stripe’s form when the event switched to Stripe meanwhile', async ({ page }) => {
  await cartWithPaycomet(page);
  // The app isn't told: its «Pagar» meets the switch.
  await mock(page, 'setPaycomet', false, true);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page.getByText('Paga aquí mateix.')).toBeVisible();
  await expect(page.getByText('Apple Pay, Google Pay o targeta, aquí mateix.')).toBeVisible();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('pays a pay QR on PAYCOMET’s page and comes back to the pay page', async ({ page }) => {
  await page.goto('/quina-2026');
  await expect(page.getByRole('link', { name: /Veure el menú i demanar/u })).toBeVisible();
  await mock(page, 'setPaycomet', true);
  const token = await page.evaluate(() => {
    const host: Window & { __mock?: { seedPayLink: () => string } } = window;
    return host.__mock?.seedPayLink() ?? '';
  });
  await page.goto(`/quina-2026/pagar/${token}`);
  // The page shows the event cached by the last load first (still Stripe's form, with a button of the same name),
  // then the one just read, with `paycomet`.
  await expect(page.getByText(/a la pàgina segura del Banc Sabadell/u)).toBeVisible();
  await page.getByRole('button', { name: /^Pagar 5,00/u }).click();
  await page.getByRole('button', { name: 'Fallar' }).click();
  await expect(page).toHaveURL(new RegExp(`/pagar/${token}$`, 'u'));
  await expect(page.getByText("No s'ha pogut pagar.", { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /Tornar-ho a provar/u }).click();
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(new RegExp(`/pagar/${token}$`, 'u'));
  await expect(page.getByRole('heading', { name: 'Confirmant el pagament…' })).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page.getByText('Pagada. Gràcies!')).toBeVisible();
});

test('«Pagar» on a reloaded cart before its orders load tries the same order again, never a second one', async ({
  page,
}) => {
  await cartWithPaycomet(page);
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page.getByRole('button', { name: 'Pagar' })).toBeVisible();
  const first = page.url();
  // Back to the cart as a fresh page load, with the customer's stream slow to bring the orders.
  await mock(page, 'slowCustomerStream', 5000);
  await page.goto('/quina-2026/cistella');
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page.getByRole('button', { name: 'Pagar' })).toBeVisible();
  expect(page.url()).not.toBe(first);
  const open = await page.evaluate(() => {
    const host: Window & { __mock?: { server: { state: { orders: { status: string }[] } } } } = window;
    return host.__mock?.server.state.orders.filter((order) => order.status !== 'cancelled').length;
  });
  expect(open).toBe(1);
});
