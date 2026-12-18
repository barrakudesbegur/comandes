import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock } from './mock.ts';

/**
 * Shared stock items: one Nestea count sold two ways, as Refresc · Nestea and as a Combinat's mixer. Customers never
 * see the count, only «Queden N» and «Esgotat» on both.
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

test('selling the last Nestea as a Combinat mixer sells out Refresc · Nestea', async ({ page }) => {
  await openMenu(page);
  await mock(page, 'setStock', 'Nestea', 1);

  await page.getByRole('button', { name: 'Combinats' }).click();
  await page.getByRole('button', { name: /^Combinat,/u }).click();
  const combinat = page.getByRole('dialog', { name: 'Combinat' });
  const mixer = combinat.getByRole('button', { name: /^Nestea/u });
  await expect(mixer).toContainText('Queda 1');
  await mixer.click();
  await combinat.getByRole('button', { name: /^Afegir Combinat de gin/u }).click();
  await expect(combinat).toBeHidden();

  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar .* en (?:rebre|recollir)-la$/u }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_/u);

  await page.getByRole('link', { name: 'Inici' }).click();
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await page.getByRole('button', { name: 'Begudes' }).click();
  await page.getByRole('button', { name: /^Refresc,/u }).click();
  const refresc = page.getByRole('dialog', { name: 'Refresc' });
  const can = refresc.getByRole('button', { name: /^Nestea/u });
  await expect(can).toBeDisabled();
  await expect(can).toContainText('Esgotat');
});

test('a pick that sells out while the sheet is open is unpicked, with a word', async ({ page }) => {
  await openMenu(page);
  await page.getByRole('button', { name: 'Begudes' }).click();
  await page.getByRole('button', { name: /^Refresc,/u }).click();
  const refresc = page.getByRole('dialog', { name: 'Refresc' });
  const can = refresc.getByRole('button', { name: /^Nestea/u });
  await expect(can).toContainText('Queden 3');
  await can.click();
  await expect(can).toHaveAttribute('aria-pressed', 'true');

  await mock(page, 'sellStock', 'Nestea');
  await expect(refresc.getByText('Ja no queda Nestea')).toBeVisible();
  await expect(can).toBeDisabled();
  await expect(can).toHaveAttribute('aria-pressed', 'false');
  await expect(refresc.getByRole('button', { name: 'Tria: Quin?' })).toBeVisible();
});
