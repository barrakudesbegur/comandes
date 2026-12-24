import { setupWorker } from 'msw/browser';
import { mount } from 'svelte';

import { deploy, handlers, mockBuild } from './handlers.ts';
import MockPaycometPage from './MockPaycometPage.svelte';
import { type CardFormOutcome, MockServer, type SavedCardOutcome } from './server.ts';

const PAYCOMET_PAGE = /^\/__mock\/paycomet\/pagar\/([A-Za-z0-9]{1,20})$/u;

/**
 * Starts the mock API in the page (`vite --mode mock`). `window.__mock` drives it from the console and e2e tests.
 * On `/__mock/paycomet/pagar/{ref}` it shows the pretend bank page (PAYCOMET's or Redsys's) instead of the app, and
 * returns `true`.
 */
export async function startMock(target: HTMLElement): Promise<boolean> {
  const server = new MockServer();
  const worker = setupWorker(...handlers(server));
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
  // The page's own build, as a built index.html carries it (vite.config.ts › buildVersion): the one deployed now.
  const meta = document.createElement('meta');
  meta.name = 'comandes-build';
  meta.content = mockBuild();
  document.head.append(meta);
  Object.assign(window, {
    __mock: {
      server,
      advance: (orderId: string) => server.advance(orderId),
      /** A member brings a pickup with a location instead (ADR 0014): `bring(orderId)`. */
      bring: (orderId: string) => server.bring(orderId),
      advanceAll: () => {
        for (const order of server.state.orders) server.advance(order.id);
      },
      /** A member puts an unpaid order on hold («Cobrar abans», ADR 0018): `hold(orderId)`. */
      hold: (orderId: string) => server.hold(orderId),
      /** A member takes in cash what an order owes: one on hold is prepared now. */
      collect: (orderId: string) => server.collect(orderId),
      /** Where cash payers are asked what they'll hand over: `setAskCashAmount('afterOrdering')`. */
      setAskCashAmount: (askCashAmount: 'always' | 'afterOrdering' | 'never') => {
        server.setAskCashAmount(askCashAmount);
      },
      /** Which unpaid orders are collected before they're prepared: `setPayFirst('always')`. */
      setPayFirst: (mode: 'never' | 'above' | 'always') => {
        server.setPayFirst(mode);
      },
      /** Redsys with Bizum from our own page. */
      setBizum: (on: boolean) => {
        server.setBizum(on);
      },
      setPaused: (paused: boolean) => {
        server.setPaused(paused);
      },
      crowdReady: () => {
        server.crowdReady();
      },
      crowdCollect: () => {
        server.crowdCollect();
      },
      seedPayLink: () => server.seedPayLink(),
      /** A manager switches online payments to PAYCOMET or back (ADR 0015); `silent` sends no `event.updated`. */
      setPaycomet: (on: boolean, silent?: boolean) => {
        server.setPaycomet(on, { silent: silent === true });
      },
      /** A manager switches online payments to Redsys or back (ADR 0017); `silent` sends no `event.updated`. */
      setRedsys: (on: boolean, silent?: boolean) => {
        server.setRedsys(on, { silent: silent === true });
      },
      /** What the kept card's next payment does: `setSavedCardOutcome('confirm')` (`paid` to start with). */
      setSavedCardOutcome: (outcome: SavedCardOutcome) => {
        server.setSavedCardOutcome(outcome);
      },
      /** Cards are typed on the page (lib/card-form.ts), or on the bank's: `setCardForm(true)`. */
      setCardForm: (on: boolean) => {
        server.setCardForm(on);
      },
      /** What the card typed does next: `setCardFormOutcome('confirm')` (`paid` to start with). */
      setCardFormOutcome: (outcome: CardFormOutcome) => {
        server.setCardFormOutcome(outcome);
      },
      /** A charge whose answer was lost (`pending`) never reached the bank: it fails, and no stream says so. */
      loseCharge: () => {
        server.loseCharge();
      },
      /** Nobody could say what became of it: it's let go, and the order can be paid again. */
      letGoCharge: () => {
        server.letGoCharge();
      },
      /** The bank can't start payments: «Pagar» gets `paymentProviderChanged` (`unavailable`). */
      setPaycometDown: (down: boolean) => {
        server.setPaycometDown(down);
      },
      /** The customer's stream opens `ms` late on this tab: a page shows before its orders arrive. */
      slowCustomerStream: (ms: number) => {
        server.slowCustomerStream(ms);
      },
      /** Lands «Pagar»'s notifications now (with `?mock=manual` they wait for this). */
      paycometNotify: (ref?: string) => {
        server.paycometNotify(ref);
      },
      /** Counts a stock item again: `setStock('Nestea', 1)` leaves the last can, on Refresc and Combinat alike. */
      setStock: (name: string, remaining: number) => server.setStock(name, remaining),
      /** Other customers buy a stock item's units, by default all that's left: `sellStock('Nestea')`. */
      sellStock: (name: string, units?: number) => server.sellStock(name, units),
      /** quina's cloud reprices an entry with a price label: `reprice('Cartró normal', 900, 'Des de la Quina 5')`. */
      reprice: (name: string, priceCents: number, priceLabel: string | null) =>
        server.reprice(name, priceCents, priceLabel),
      /** A manager saves a category: a new name or icon, live on open menus: `editCategory('Begudes', { icon: 'icon-aigua' })`. */
      editCategory: (name: string, changes: { name?: string; icon?: string }) => server.editCategory(name, changes),
      /** A hotfix goes out: a new build, and every stream drops. Open pages reload into it at their next safe moment. */
      deploy: () => deploy(),
      reset: () => {
        server.reset();
      },
    },
  });
  const page = PAYCOMET_PAGE.exec(location.pathname)?.[1];
  if (page === undefined) return false;
  mount(MockPaycometPage, { target, props: { server, reference: page } });
  return true;
}
