import { expect, type Page, test } from '@playwright/test';

import { cardFrame, typeCard } from './card-frame.ts';
import { manualMock, mock } from './mock.ts';

/**
 * The card typed on our own page (Redsys's inSite, ADR 0021), against the mock and a frame that speaks Redsys's words:
 * paying without leaving the page, each answer the bank can give, and the bank's page wherever the frame can't work.
 */

test.beforeEach(async ({ page }) => {
  test.slow();
  await manualMock(page);
});

/** A beer in the cart, to pick up, with «Targeta» picked and its form on the page. */
async function cartWithForm(page: Page): Promise<void> {
  await page.goto('/quina-2026');
  const menu = page.getByRole('link', { name: /Veure el menú i demanar/u });
  await expect(menu).toBeVisible();
  await mock(page, 'setCardForm', true);
  await mock(page, 'setBizum', true);
  await menu.click();
  await page.getByRole('button', { name: /^Cervesa,/u }).click();
  await page
    .getByRole('dialog', { name: 'Cervesa' })
    .getByRole('button', { name: /^Afegir/u })
    .click();
  await page.getByRole('link', { name: /Veure la cistella/u }).click();
  await page.getByText('Recollir a la barra').click();
  // The event's change reaches the app live: the cards follow it.
  await expect(page.getByRole('radio', { name: /^Bizum/u })).toBeAttached();
  await page.getByRole('radio', { name: 'Targeta', exact: true }).check();
}

const form = (page: Page) => page.getByRole('group', { name: 'Targeta', exact: true });
const pay = (page: Page) => page.getByRole('button', { name: /^Demanar i pagar 2,50.* amb targeta$/u });

test('pays with the card typed on the page, without leaving it', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await expect(form(page)).toBeVisible();
  await expect(page.getByText('A la pàgina segura del banc.')).toHaveCount(0);
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/quina-2026\/comanda\/ord_[0-9a-z]+/u);
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('says what’s wrong with the card before ordering anything', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await expect(form(page)).toBeVisible();
  await pay(page).click();
  await expect(page.getByRole('alert').getByText('Omple les dades de la targeta.')).toBeVisible();
  await typeCard(page, '4548 8100 0000 0004');
  await pay(page).click();
  await expect(page.getByRole('alert').getByText('Repassa el número de la targeta.')).toBeVisible();
  await expect(page).toHaveURL(/\/quina-2026\/cistella$/u);
  // Touching the card takes the words away, and the right one pays.
  await typeCard(page);
  await expect(page.getByText('Repassa el número de la targeta.')).toHaveCount(0);
  await pay(page).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('goes to the bank for its check, and comes back paid', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await mock(page, 'setCardFormOutcome', 'confirm');
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
  await page.getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('refused: an empty form for another card, and the same order', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await mock(page, 'setCardFormOutcome', 'refused');
  await typeCard(page);
  await pay(page).click();
  await expect(page.getByText('La targeta no ha funcionat. Prova-ho amb una altra.')).toBeVisible();
  await expect(page).toHaveURL(/\/quina-2026\/cistella$/u);
  const number = page.frameLocator('iframe[title="Dades de la targeta"]').getByLabel('Número');
  await expect(number).toHaveValue('');
  await mock(page, 'setCardFormOutcome', 'paid');
  await typeCard(page);
  await pay(page).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('on its way: the order’s page waits, and nothing pays again', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await mock(page, 'setCardFormOutcome', 'pending');
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Com pagues?' })).toHaveCount(0);
  await mock(page, 'paycometNotify');
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('a charge the bank never got: no other way to pay until it’s known, then another card pays it', async ({
  page,
}) => {
  await cardFrame(page);
  await cartWithForm(page);
  await mock(page, 'setCardFormOutcome', 'pending');
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  // Nothing on this phone remembers it: the order itself says a card is being charged.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.includes('return:')) localStorage.removeItem(key);
  });
  await page.reload();
  await expect(page.getByText('Confirmant el pagament…').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Com pagues?' })).toHaveCount(0);
  // The cart's button again: the same order, which waits.
  await page.goto('/quina-2026/cistella');
  await page.getByRole('radio', { name: 'Targeta', exact: true }).check();
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…').first()).toBeVisible();
  // It fails, and no stream says so: the page finds out by itself.
  await mock(page, 'loseCharge');
  await expect(page.getByText("No s'ha pogut pagar", { exact: false }).first()).toBeVisible();
  await page.getByRole('radio', { name: 'Targeta', exact: true }).check();
  await mock(page, 'setCardFormOutcome', 'paid');
  await typeCard(page);
  await page.getByRole('button', { name: /^Pagar 2,50/u }).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
});

test('the pay QR of an order being charged: waits, then offers to pay once it’s known it failed', async ({ page }) => {
  await cardFrame(page);
  await page.goto('/quina-2026');
  await expect(page.getByRole('link', { name: /Veure el menú i demanar/u })).toBeVisible();
  await mock(page, 'setCardForm', true);
  await mock(page, 'setBizum', true);
  await mock(page, 'setCardFormOutcome', 'pending');
  const token = await page.evaluate(() => {
    const host: Window & { __mock?: { seedPayLink: () => string } } = window;
    return host.__mock?.seedPayLink() ?? '';
  });
  await page.goto(`/quina-2026/pagar/${token}`);
  await typeCard(page);
  await page.getByRole('button', { name: /amb targeta$/u }).click();
  await expect(page.getByRole('heading', { name: 'Confirmant el pagament…' })).toBeVisible();
  // Another phone opens the same QR, or this one again.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Confirmant el pagament…' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Pagar/u })).toHaveCount(0);
  await mock(page, 'loseCharge');
  // The page asks again every 5 s.
  await expect(page.getByRole('main').getByText("No s'ha pogut pagar.")).toBeVisible({ timeout: 12_000 });
  await expect(page.getByRole('button', { name: /amb Bizum$/u })).toBeVisible();
});

test('a charge nobody could tell about is let go: the order can be paid again, here and after a reload', async ({
  page,
}) => {
  await cardFrame(page);
  await cartWithForm(page);
  await mock(page, 'setCardFormOutcome', 'pending');
  await typeCard(page);
  await pay(page).click();
  await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
  await expect(page.getByText('Confirmant el pagament…').first()).toBeVisible();
  await mock(page, 'letGoCharge');
  // The page asks every 4 s, and what the phone keeps about the charge counts for 10.
  await expect(page.getByRole('heading', { name: 'Com pagues?' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Encara no ens ha arribat')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Com pagues?' })).toBeVisible();
});

for (const kind of ['notListed', 'blocked'] as const) {
  test(`goes back to the bank’s page by itself where the frame is ${kind}`, async ({ page }) => {
    await cardFrame(page, kind);
    await cartWithForm(page);
    // Whether they tap before or after it gives up, the bank's page opens.
    await pay(page).click();
    await expect(page).toHaveURL(/\/__mock\/paycomet\/pagar\//u);
    await page.getByRole('button', { name: 'Pagar' }).click();
    await expect(page).toHaveURL(/\/comanda\/ord_[0-9a-z]+$/u);
    await mock(page, 'paycometNotify');
    await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  });
}

test('keeps the card typed here when it’s ticked, and pays the next order with it', async ({ page }) => {
  await cardFrame(page);
  await cartWithForm(page);
  await typeCard(page);
  await page.getByRole('checkbox', { name: 'Recorda-la per a la propera' }).check();
  await pay(page).click();
  await expect(page.getByText('Pagada!', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Inici' }).click();
  await cartWithForm(page);
  await expect(page.getByText('Visa acabada en 4242', { exact: true })).toBeAttached();
  await expect(form(page)).toHaveCount(0);
  // Another card: typed here too.
  await page.getByRole('radio', { name: /^Una altra targeta/u }).check();
  await expect(form(page)).toBeVisible();
});
