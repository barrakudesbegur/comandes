import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

/**
 * A hotfix reaches open pages by itself (src/lib/updater.ts): `__mock.deploy()` puts out a new build and drops every
 * stream, as a deploy does. The streams come back, the page asks /version.json, and reloads into it at its next safe
 * moment: at once on the menu, never while a payment is confirmed or a field is being typed in.
 */

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

/** The event's home, once the mock has started (its controls are there then). */
async function home(page: Page): Promise<void> {
  await page.goto('/quina-2026');
  await expect(page.getByRole('link', { name: /Veure el menú i demanar/u })).toBeVisible();
}

/** Two beers in the cart, from the home's menu. */
async function twoBeers(page: Page): Promise<void> {
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  const sheet = page.getByRole('dialog', { name: 'Cervesa' });
  await sheet.getByRole('button', { name: 'Més' }).click();
  await sheet.getByRole('button', { name: /^Afegir 2 Cerveses/u }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('link', { name: /Veure la cistella/u })).toContainText('2 productes');
}

/** Marks this page load: gone once the page reloads. */
async function mark(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.assign(window, { loadedBeforeTheUpdate: true });
  });
}

async function reloaded(page: Page): Promise<boolean> {
  return page.evaluate(() => !('loadedBeforeTheUpdate' in window));
}

/** Deploys a new build, and waits for the page to ask for it (once its streams are back). */
async function deploy(page: Page): Promise<void> {
  const asked = page.waitForRequest(/\/version\.json$/u);
  await mock(page, 'deploy');
  await asked;
}

const build = (page: Page) => page.locator('meta[name="comandes-build"]');

test('a new build reloads the menu by itself, and keeps the cart', async ({ page }) => {
  await home(page);
  await twoBeers(page);
  await expect(build(page)).toHaveAttribute('content', 'mock-1');
  await mark(page);

  await deploy(page);
  await expect(page.getByText('Actualitzat', { exact: true })).toBeVisible();
  expect(await reloaded(page)).toBe(true);
  await expect(build(page)).toHaveAttribute('content', 'mock-2');
  await expect(page).toHaveURL(/\/quina-2026\/menu$/u);
  await expect(page.getByRole('link', { name: /Veure la cistella/u })).toContainText('2 productes');
});

test('a new build waits for the typing, then reloads the cart as it was left', async ({ page }) => {
  await home(page);
  await twoBeers(page);
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByText("Portar-m'ho").click();
  await page.getByPlaceholder('El teu nom').fill('Laia');
  const place = page.getByPlaceholder("Al costat de l'escenari, amb samarreta groga…");
  await place.fill('Escenari');
  await mark(page);

  // The field still has the focus: the keyboard is up.
  await deploy(page);
  await page.waitForTimeout(4_000);
  expect(await reloaded(page)).toBe(false);

  // Done typing: it reloads, and the form is as it was.
  await page.getByRole('heading', { name: 'La cistella' }).click();
  await expect(page.getByText('Actualitzat', { exact: true })).toBeVisible();
  expect(await reloaded(page)).toBe(true);
  await expect(page).toHaveURL(/\/quina-2026\/cistella$/u);
  await expect(page.getByRole('radio', { name: /Portar-m'ho/u })).toBeChecked();
  await expect(place).toHaveValue('Escenari');
  await expect(page.getByPlaceholder('El teu nom')).toHaveValue('Laia');
  await expect(page.getByRole('region', { name: 'Què demanes' }).getByText('Cerveses')).toBeVisible();
});

test('a new build waits while a payment is confirmed, then reloads onto the paid order', async ({ page }) => {
  await home(page);
  await mock(page, 'setPaycomet', true);
  await twoBeers(page);
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByText('Recollir a la barra').click();
  // The switch reaches the app through `event.updated`: the bank's page takes the payment then, not Stripe's form.
  await page.getByRole('radio', { name: 'Targeta' }).check();
  await expect(page.getByText('Targeta o Bizum, a la pàgina segura del banc.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Demanar i pagar 5,00/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/quina-2026\/comanda\/ord_[0-9a-z]+$/u);
  const orderId = orderIdFrom(page);
  const confirming = page.getByText('Confirmant el pagament…', { exact: true }).first();
  await expect(confirming).toBeVisible();
  await mark(page);

  // The page knows of the new build, and stays: the payment is on its way.
  await deploy(page);
  await page.waitForTimeout(4_000);
  expect(await reloaded(page)).toBe(false);
  await expect(confirming).toBeVisible();

  // Paid: it celebrates, then reloads, onto the order.
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page.getByText('Actualitzat', { exact: true })).toBeVisible();
  expect(await reloaded(page)).toBe(true);
  await expect(page).toHaveURL(new RegExp(`/quina-2026/comanda/${orderId}$`, 'u'));
  await expect(page.getByText(/Et cridarem pel \d+/u)).toBeVisible();
  await expect(build(page)).toHaveAttribute('content', 'mock-2');
});
