// What each screenshot shows: a scene opens a screen on a page that's already signed in (or a customer's phone, or
// the ready board) and brings it to the state worth showing. Scenes only look: none of them changes the night, except
// the flow (flow.ts), which runs last.
import type { Page } from 'playwright';

import { customerUrl, go, hideRow, memberUrl, settle, tap, text } from './browser.ts';
import type { MemberKey, Night } from './night.ts';

/** Who the page belongs to: a member on their own phone, the bar's shared tablet, a customer's phone, or a TV. */
export type Who =
  | { readonly kind: 'member'; readonly member: MemberKey }
  | { readonly kind: 'sharedTablet' }
  | { readonly kind: 'customer'; readonly name?: string; readonly table?: string }
  | { readonly kind: 'board' };

export interface Scene {
  readonly who: Who;
  readonly show: (page: Page, night: Night) => Promise<void>;
}

const pau: Who = { kind: 'member', member: 'pau' };
const jana: Who = { kind: 'member', member: 'jana' };
const martina: Who = { kind: 'member', member: 'martina' };

function event(night: Night, path: string): string {
  return memberUrl(`/${night.eventId}${path}`);
}

function orderOf(night: Night, customer: string): string {
  const found = night.customers.get(customer);
  if (found === undefined) throw new Error(`No order of ${customer} in the night`);
  return found.orderId;
}

/** «Nova» with three lines in the cart. */
async function cart(page: Page, night: Night): Promise<void> {
  // The cart outlives a reload (it's kept on the device): start from an empty one.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) if (key.includes('selling.cart.')) localStorage.removeItem(key);
  });
  await go(page, event(night, '/nova'));
  for (const entry of ['Clara', 'Clara', 'Palitos, fuet i formatge', 'Aigua']) await tap(text(page, entry), 500);
}

async function barStation(page: Page): Promise<void> {
  const picker = page.getByRole('radio', { name: 'Barra', exact: true });
  if (await picker.isVisible()) await tap(picker, 1500);
}

export const SCENES = {
  // The member app on a phone ----------------------------------------------------------------------------------------
  nova: {
    who: pau,
    show: async (page, night) => {
      await cart(page, night);
    },
  },
  novaEnd: {
    who: pau,
    show: async (page, night) => {
      await cart(page, night);
      // The end of the menu: sold out, «Queden 4», and the cards' price label.
      await page.getByText('Cartró especial', { exact: true }).first().scrollIntoViewIfNeeded();
      await settle(page);
    },
  },
  charge: {
    who: pau,
    show: async (page, night) => {
      await cart(page, night);
      await tap(text(page, 'Continuar'));
      await tap(text(page, 'Cobrar ara'));
      await tap(text(page, 'Efectiu'));
      await tap(text(page, '20 €'));
    },
  },
  orders: {
    who: pau,
    show: async (page, night) => {
      await go(page, event(night, '/comandes'));
    },
  },
  order: {
    who: pau,
    show: async (page, night) => {
      await go(page, event(night, `/comandes/${orderOf(night, 'Núria')}`));
    },
  },
  deliver: {
    who: pau,
    show: async (page, night) => {
      await go(page, event(night, '/per-portar'));
    },
  },
  handover: {
    who: pau,
    show: async (page, night) => {
      await go(page, event(night, '/per-portar'));
      await tap(text(page, /^Cobrar \d/u), 1200);
    },
  },
  barPhone: {
    who: jana,
    show: async (page, night) => {
      await go(page, event(night, '/bar'));
      await barStation(page);
    },
  },
  profile: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/profile'));
      // The UI gallery is a dev build's own entry.
      await hideRow(page, 'Components');
    },
  },
  metrics: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/metrics'));
    },
  },
  menuEditor: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/manage/menu'));
    },
  },
  map: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/manage/map'));
    },
  },
  assign: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/manage/map'));
      await tap(text(page, 'Assignar taules'), 1200);
    },
  },
  close: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/manage/close'));
    },
  },
  cash: {
    who: martina,
    show: async (page, night) => {
      await go(page, event(night, '/manage/cash'));
    },
  },

  // The bar's shared tablet ------------------------------------------------------------------------------------------
  bar: {
    who: { kind: 'sharedTablet' },
    show: async (page, night) => {
      await go(page, event(night, '/bar'));
    },
  },
  barSale: {
    who: { kind: 'sharedTablet' },
    show: async (page, night) => {
      await go(page, event(night, '/bar'));
      await tap(page.getByRole('button', { name: 'Venda al taulell' }), 1200);
      for (const entry of ['Clara', 'Clara', 'Aigua', 'Palitos, fuet i formatge']) {
        // The sale panel's menu, not the queue's lines.
        await tap(page.getByText(entry, { exact: true }).last(), 500);
      }
    },
  },

  // The customer's phone ---------------------------------------------------------------------------------------------
  customerHome: {
    who: { kind: 'customer', name: 'Laia', table: 'B1' },
    show: async (page, night) => {
      await go(page, customerUrl(`/${night.slug}`));
    },
  },
  customerMenu: {
    who: { kind: 'customer', table: 'B2' },
    show: async (page, night) => {
      await go(page, customerUrl(`/${night.slug}/menu`));
      // The food: the sold-out crisps and the last bikinis.
      await tap(text(page, 'Menjar'), 1200);
    },
  },
  customerProduct: {
    who: { kind: 'customer', table: 'B2' },
    show: async (page, night) => {
      await go(page, customerUrl(`/${night.slug}/menu`));
      // The menu reopens on the last category it showed.
      await tap(text(page, 'Begudes'), 800);
      await tap(text(page, /^Combinat/u), 1200);
      await tap(text(page, 'Gintònic'), 1200);
    },
  },
  customerOrder: {
    who: { kind: 'customer', name: 'Gerard' },
    show: async (page, night) => {
      await go(page, customerUrl(`/${night.slug}/comanda/${orderOf(night, 'Gerard')}`));
    },
  },

  // The ready board on a TV ------------------------------------------------------------------------------------------
  board: {
    who: { kind: 'board' },
    show: async (page, night) => {
      await go(page, customerUrl(`/${night.slug}/llestes`));
    },
  },
} satisfies Record<string, Scene>;

export type SceneName = keyof typeof SCENES;

/** The shared tablet: the manager makes this device the bar's tablet, and Jana picks her name. */
export async function enrolTablet(page: Page, night: Night): Promise<void> {
  await go(page, event(night, '/bar/enrol'));
  await tap(page.getByRole('radio', { name: 'Barra', exact: true }));
  await tap(text(page, 'Configurar'), 2500);
  await tap(text(page, 'Qui fa servir la tauleta?'), 1500);
  await tap(text(page, 'Jana'), 2000);
}
