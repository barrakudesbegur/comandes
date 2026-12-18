import { expect, type Page, test } from '@playwright/test';

import { manualMock, mock } from './mock.ts';

/**
 * A card kept for later payments (Redsys's pay-by-reference), against the mock: «Recorda-la» on the bank's page keeps
 * a Visa ···4242, the next order pays with it in one tap, and each answer the bank can give leads where it should.
 */

test.beforeEach(async ({ page }) => {
  // Two orders and a trip to the pretend bank page each.
  test.slow();
  await manualMock(page);
});

/** A beer in the cart, to pick up, on Redsys with Bizum from our page and kept cards, with «Targeta» picked. */
async function cartWithCard(page: Page): Promise<void> {
  await page.goto('/quina-2026');
  const menu = page.getByRole('link', { name: /Veure el menú i demanar/u });
  await expect(menu).toBeVisible();
  await mock(page, 'setBizum', true);
  await menu.click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  await page
    .getByRole('dialog', { name: 'Cervesa' })
    .getByRole('button', { name: /^Afegir/u })
    .click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByText('Recollir a la barra').click();
  // Bizum from our page reaches the app through `event.updated`: the cards follow, live.
  await expect(page.getByRole('radio', { name: /^Bizum/u })).toBeAttached();
  await page.getByRole('radio', { name: 'Targeta', exact: true }).check();
}

/** Pays the cart on the bank's page with «Recorda-la» ticked, and lands it: a Visa ···4242 is kept. */
async function keepCard(page: Page): Promise<void> {
  await cartWithCard(page);
  const remember = page.getByRole('checkbox', { name: 'Recorda-la per a la propera' });
  await expect(remember).not.toBeChecked();
  await remember.check();
  await page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb targeta$/u }).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/quina-2026\/comanda\/ord_[0-9a-z]+$/u);
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
}

const keptButton = (page: Page) =>
  page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb la targeta acabada en 4242$/u });

test('keeps the card on the bank’s page, then pays the next order with it in one tap', async ({ page }) => {
  await keepCard(page);

  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  await expect(page.getByText('Visa acabada en 4242', { exact: true })).toBeAttached();
  await expect(page.getByRole('checkbox', { name: 'Recorda-la per a la propera' })).toHaveCount(0);
  await keptButton(page).click();

  await expect(page).toHaveURL(/\/quina-2026\/comanda\/ord_[0-9a-z]+/u);
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('pays an order left unpaid with the kept card, from its page', async ({ page }) => {
  await keepCard(page);
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  // Another card this time, on the bank's page, and it fails there.
  await page.getByRole('radio', { name: /^Una altra targeta/u }).check();
  await expect(page.getByRole('radio', { name: /Visa acabada en 4242/u })).not.toBeChecked();
  await page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb targeta$/u }).click();
  await page.getByRole('button', { name: 'Fallar' }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText("No s'ha pogut pagar", { exact: true })).toBeVisible();

  // The card, with the kept one on it.
  await page.getByRole('radio', { name: 'Targeta', exact: true }).check();
  await page.getByRole('button', { name: /^Pagar 2,50.* amb la targeta acabada en 4242$/u }).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('goes to the bank’s page when the bank wants them to confirm', async ({ page }) => {
  await keepCard(page);
  await mock(page, 'setSavedCardOutcome', 'confirm');
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  await keptButton(page).click();

  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…', { exact: true }).first()).toBeVisible();
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('waits on the order’s page when the bank doesn’t answer in time', async ({ page }) => {
  await keepCard(page);
  await mock(page, 'setSavedCardOutcome', 'pending');
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  await keptButton(page).click();

  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…', { exact: true }).first()).toBeVisible();
  // Nothing to pay again meanwhile.
  await expect(page.getByRole('button', { name: /Pagar/u })).toHaveCount(0);
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('falls back to the bank’s page when the card is refused, and drops a card the bank forgot', async ({ page }) => {
  await keepCard(page);
  await mock(page, 'setSavedCardOutcome', 'refused');
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  await keptButton(page).click();

  await expect(page.getByText('La targeta no ha funcionat')).toBeVisible();
  const bank = page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb targeta$/u });
  await expect(bank).toBeFocused();
  // Still kept: one tap away.
  await page.getByRole('radio', { name: /Visa acabada en 4242/u }).check();
  await mock(page, 'setSavedCardOutcome', 'forgotten');
  await keptButton(page).click();
  await expect(page.getByText('La targeta no ha funcionat')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Visa acabada en 4242/u })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Recorda-la per a la propera' })).toBeVisible();

  // The same order, paid on the bank's page.
  await bank.click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
});

test('forgets the card with its bin', async ({ page }) => {
  await keepCard(page);
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithCard(page);
  await page.getByRole('button', { name: /^Oblida la targeta: Visa acabada en 4242/u }).click();

  const remember = page.getByRole('checkbox', { name: 'Recorda-la per a la propera' });
  await expect(remember).toBeFocused();
  await expect(page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb targeta$/u })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const host: Window & { __mock?: { server: { state: { savedCards: Record<string, unknown> } } } } = window;
        return Object.keys(host.__mock?.server.state.savedCards ?? {}).length;
      }),
    )
    .toBe(0);
});
