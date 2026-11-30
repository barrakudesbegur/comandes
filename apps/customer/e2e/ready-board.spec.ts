import { expect, test } from '@playwright/test';

import { manualMock, mock } from './mock.ts';

test('shows the ready numbers, highlights a new one and lets collected ones go', async ({ page }) => {
  await manualMock(page);
  await page.goto('/quina-2026/llestes');
  await expect(page.getByRole('heading', { name: 'Llestes per recollir' })).toBeVisible();
  await expect(page.getByText('Acaba de sortir')).toBeVisible();
  await expect(page.getByText('Comanda 33 · ja la pots recollir')).toBeVisible();
  await expect(page.locator('.tile', { hasText: /^12$/u })).toBeVisible();
  await expect(page.getByText('34 · 35 · 36 · 38')).toBeVisible();

  await mock(page, 'crowdReady');
  await expect(page.getByText('Comanda 34 · ja la pots recollir')).toBeVisible();
  await expect(page.locator('.tile', { hasText: /^33$/u })).toBeVisible();

  await mock(page, 'crowdCollect');
  await expect(page.locator('.tile', { hasText: /^12$/u })).toHaveCount(0);
});
