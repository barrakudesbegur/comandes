import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

/** From the table QR to a Gin Tònica in the cart. */
async function fillCart(page: Page): Promise<void> {
  await page.goto('/quina-2026/t/k7m2q');
  await expect(page).toHaveURL(/\/quina-2026$/u);
  await expect(page.getByText('Taula 12', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await page.getByRole('button', { name: 'Combinats' }).click();
  await page.getByRole('button', { name: /^Combinat,/u }).click();

  const sheet = page.getByRole('dialog', { name: 'Combinat' });
  await expect(sheet).toBeVisible();
  // The sticker follows the most specific pick: Gin + Tònica has its own.
  await sheet.getByRole('button', { name: 'Tònica' }).click();
  await expect(sheet.locator('img').first()).toHaveAttribute('src', /combination-combinat-gin-tonica/u);
  await sheet.getByRole('button', { name: 'Més' }).click();
  // The button says what goes in, by its line name (ADR 0011).
  await sheet.getByRole('button', { name: /^Afegir 2 Gintònics · 10,00/u }).click();
  await expect(sheet).toBeHidden();

  await expect(page.getByRole('link', { name: /Veure la cistella/u })).toContainText('2 productes');
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await expect(page.getByRole('heading', { name: 'La cistella' })).toBeVisible();
  const line = page.getByRole('region', { name: 'Què demanes' });
  await expect(line.getByText('Gintònics')).toBeVisible();
  // The no-under-18 sign: drawn, and in words for screen readers.
  await expect(line.locator('.age-sign')).toBeVisible();
  await expect(line.getByText("per a majors d'edat")).toHaveCount(1);
}

test('orders from the table, pays at handover, and follows it live to the table', async ({ page }) => {
  await fillCart(page);
  await expect(page.getByText(/Ven: Associació Juvenil Barrakudes · NIF/u)).toBeVisible();
  await expect(page.getByText(/sense dret de desistiment/u)).toBeVisible();
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByPlaceholder('El teu nom').fill('Laia');
  await page.getByRole('button', { name: /^Demanar i pagar .* en (?:rebre|recollir)-la$/u }).click();

  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  const orderId = orderIdFrom(page);
  await expect(page.getByText('A nom de Laia')).toBeVisible();
  await expect(page.getByText('Rebuda', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/Te la portem a la taula 12/u).first()).toBeVisible();

  await mock(page, 'advance', orderId);
  await expect(page.getByText('Llesta', { exact: true }).first()).toBeVisible();
  await mock(page, 'advance', orderId);
  await expect(page.getByText('De camí', { exact: true }).first()).toBeVisible();
  // No word about ID: the line's no-under-18 sign says it, and a member asks only if they need to.
  await expect(page.getByText(/DNI/u)).toHaveCount(0);
  const lines = page.getByRole('region', { name: 'Has demanat' });
  await expect(lines.getByText('2 Gintònics')).toBeVisible();
  await expect(lines.locator('.age-sign')).toBeVisible();
  await mock(page, 'advance', orderId);
  await expect(page.getByText('Lliurada', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('Pagada', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Inici' }).click();
  await expect(page.getByRole('link', { name: /Lliurada/u })).toBeVisible();
});

test('pays now on the phone and celebrates', async ({ page }) => {
  await fillCart(page);
  await page.getByText('Recollir a la barra').click();
  await page.getByRole('radio', { name: 'Targeta' }).check();
  await page.getByRole('button', { name: /Apple Pay · 10,00/u }).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  await expect(page.getByText(/Et cridarem pel \d+/u)).toBeVisible();
  await expect(page.getByText('Pagada', { exact: true })).toBeVisible();
});

test('cancels an order before it is ready', async ({ page }) => {
  await fillCart(page);
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar .* en (?:rebre|recollir)-la$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  await page.getByRole('button', { name: 'Cancel·lar la comanda' }).click();
  await expect(page.getByText('No has de pagar res.')).toBeVisible();
  await page.getByRole('button', { name: 'Sí, cancel·la-la' }).click();
  await expect(page.getByText('Cancel·lada', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel·lar la comanda' })).toBeHidden();
});

test('while the bar is full, the menu shows but nothing can be ordered', async ({ page }) => {
  await fillCart(page);
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await mock(page, 'setPaused', true);
  // The banner on the page: screen readers' announcer (outside <main>) says the same words a moment later.
  await expect(page.getByRole('main').getByText('La barra està plena, torna-ho a provar en uns minuts')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ara no es pot demanar' })).toHaveAttribute('aria-disabled', 'true');
  await mock(page, 'setPaused', false);
  await expect(page.getByRole('button', { name: /Demanar i pagar 10,00/u })).toBeVisible();
});

test('reads «De camí» only on the lines a member carries', async ({ page }) => {
  await page.goto('/quina-2026/t/k7m2q');
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  await page
    .getByRole('dialog', { name: 'Cervesa' })
    .getByRole('button', { name: /^Afegir Cervesa/u })
    .click();
  await page.getByRole('button', { name: 'Menjar' }).click();
  await page.getByRole('button', { name: /^Patates xips,/u }).click();
  await page
    .getByRole('dialog', { name: 'Patates xips' })
    .getByRole('button', { name: /^Afegir Patates xips/u })
    .click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar .* en (?:rebre|recollir)-la$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  const orderId = orderIdFrom(page);
  const lines = page.getByRole('region', { name: 'Has demanat' });

  await mock(page, 'advance', orderId);
  await expect(page.getByText('Una part llesta', { exact: true })).toBeVisible();
  await mock(page, 'advance', orderId);
  await expect(page.getByText('Una part de camí', { exact: true })).toBeVisible();
  await expect(lines.getByText('De camí', { exact: true })).toHaveCount(1);
  await expect(lines.getByText('En preparació', { exact: true })).toHaveCount(1);
  // The crisps got ready after the member left with the beer: ready, not on their way.
  await mock(page, 'advance', orderId);
  await expect(lines.getByText('Llest', { exact: true })).toHaveCount(1);
  await expect(lines.getByText('De camí', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Una part de camí', { exact: true })).toBeVisible();
  await mock(page, 'advance', orderId);
  await expect(lines.getByText('Lliurat', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Llesta', { exact: true }).first()).toBeVisible();
});
