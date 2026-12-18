import { expect, test } from '@playwright/test';

import { manualMock, mock, orderIdFrom } from './mock.ts';

test.beforeEach(async ({ page }) => {
  await manualMock(page);
});

/** A pickup says where the customer will be, and a member brings it when they don't come (ADR 0014). */
test('a pickup at the table is brought when nobody comes for it', async ({ page }) => {
  await page.goto('/quina-2026/t/k7m2q');
  await page.getByRole('link', { name: /Veure el menú i demanar/u }).click();
  await page.getByRole('button', { name: 'Combinats' }).click();
  await page.getByRole('button', { name: /^Combinat,/u }).click();
  const sheet = page.getByRole('dialog', { name: 'Combinat' });
  await sheet.getByRole('button', { name: 'Tònica' }).click();
  await sheet.getByRole('button', { name: /^Afegir/u }).click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();

  await page.getByText('Recollir a la barra').click();
  await expect(page.getByText("Si no passes, t'ho portem a la taula 12.")).toBeVisible();
  await page.getByRole('radio', { name: 'Efectiu' }).check();
  await page.getByRole('button', { name: /^Demanar i pagar .* en (?:rebre|recollir)-la$/u }).click();

  await expect(page).toHaveURL(/\/comanda\/ord_/u);
  const orderId = orderIdFrom(page);
  await expect(page.getByText(/Si no passes, te la portem a la taula 12/u)).toBeVisible();
  await mock(page, 'advance', orderId);
  await expect(page.getByText('Llesta, passa a recollir-la')).toBeVisible();

  await mock(page, 'bring', orderId);
  await expect(page.getByText('Te la portem a la taula 12', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('De camí', { exact: true }).first()).toBeVisible();
});
