import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock } from './mock.ts';

/**
 * Price labels (ADR 0013): quina's cloud reprices the normal card through the night, with a label saying why. The menu
 * shows it next to the price; a card in the cart takes the new price and label in place, highlighted for a moment; the
 * order keeps the label it was placed with.
 */

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

async function openMenu(page: Page): Promise<void> {
  await page.goto('/quina-2026/t/k7m2q');
  await expect(page).toHaveURL(/\/quina-2026$/u);
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await expect(page.getByRole('heading', { name: 'Menú' })).toBeVisible();
}

test('a card repriced while in the cart takes the new price and label in place', async ({ page }) => {
  await openMenu(page);
  await page.getByRole('button', { name: 'Cartrons' }).click();
  const card = page.getByRole('button', { name: /^Cartró normal,/u });
  await expect(card).toContainText('Des de la Quina 4');
  await card.click();
  const sheet = page.getByRole('dialog', { name: 'Cartró normal' });
  await expect(sheet.getByText('Des de la Quina 4')).toBeVisible();
  await sheet.getByRole('button', { name: /^Afegir Cartró normal · 10,50/u }).click();
  await expect(sheet).toBeHidden();

  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  const line = page.locator('.line', { hasText: 'Cartró normal' });
  await expect(line).toContainText('Des de la Quina 4');
  await expect(line).toContainText('10,50');
  await expect(line).not.toHaveClass(/repriced/u);

  // The next Quina starts: one update brings the new price and its label together.
  await mock(page, 'reprice', 'Cartró normal', 900, 'Des de la Quina 5');
  await expect(line).toContainText('Des de la Quina 5');
  await expect(line).toContainText('9,00');
  await expect(line).toHaveClass(/repriced/u);
  await expect(line).not.toHaveClass(/repriced/u);

  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar 9,00.* en (?:rebre|recollir)-la$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  await expect(page.getByText('Des de la Quina 5')).toBeVisible();
});
