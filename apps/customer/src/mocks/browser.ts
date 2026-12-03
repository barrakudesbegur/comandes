import { setupWorker } from 'msw/browser';

import { handlers } from './handlers.ts';
import { MockServer } from './server.ts';

/** Starts the mock API in the page (`vite --mode mock`). `window.__mock` drives it from the console and e2e tests. */
export async function startMock(): Promise<void> {
  const server = new MockServer();
  const worker = setupWorker(...handlers(server));
  await worker.start({ onUnhandledFrame: 'bypass', quiet: true });
  Object.assign(window, {
    __mock: {
      server,
      advance: (orderId: string) => server.advance(orderId),
      /** A member brings a pickup with a location instead (ADR 0014): `bring(orderId)`. */
      bring: (orderId: string) => server.bring(orderId),
      advanceAll: () => {
        for (const order of server.state.orders) server.advance(order.id);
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
      /** Counts a stock item again: `setStock('Nestea', 1)` leaves the last can, on Refresc and Combinat alike. */
      setStock: (name: string, remaining: number) => server.setStock(name, remaining),
      /** Other customers buy a stock item's units, by default all that's left: `sellStock('Nestea')`. */
      sellStock: (name: string, units?: number) => server.sellStock(name, units),
      /** quina's cloud reprices an entry with a price label: `reprice('Cartró normal', 900, 'Des de la Quina 5')`. */
      reprice: (name: string, priceCents: number, priceLabel: string | null) =>
        server.reprice(name, priceCents, priceLabel),
      reset: () => {
        server.reset();
      },
    },
  });
}
