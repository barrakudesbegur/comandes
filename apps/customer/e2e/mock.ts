import type { Page } from '@playwright/test';

/** What the mock exposes on `window.__mock` (src/mocks/browser.ts). */
interface MockControls {
  advance: (orderId: string) => unknown;
  bring: (orderId: string) => unknown;
  hold: (orderId: string) => unknown;
  collect: (orderId: string) => unknown;
  setPayFirst: (mode: 'never' | 'above' | 'always') => void;
  setAskCashAmount: (askCashAmount: 'always' | 'afterOrdering' | 'never') => void;
  setBizum: (on: boolean) => void;
  setSavedCardOutcome: (outcome: 'paid' | 'confirm' | 'pending' | 'refused' | 'forgotten') => void;
  setCardForm: (on: boolean) => void;
  setCardFormOutcome: (outcome: 'paid' | 'confirm' | 'pending' | 'refused') => void;
  loseCharge: () => void;
  letGoCharge: () => void;
  setPaused: (paused: boolean) => void;
  crowdReady: () => void;
  crowdCollect: () => void;
  setStock: (name: string, remaining: number) => unknown;
  sellStock: (name: string, units?: number) => unknown;
  reprice: (name: string, priceCents: number, priceLabel: string | null) => unknown;
  setPaycomet: (on: boolean, silent?: boolean) => void;
  setPaycometDown: (down: boolean) => void;
  paycometNotify: (ref?: string) => void;
  slowCustomerStream: (ms: number) => void;
  deploy: () => string;
}

/** Turns the mock's timers off for the page, so the test moves the bar by hand. */
export async function manualMock(page: Page): Promise<void> {
  await page.addInitScript(() => {
    sessionStorage.setItem('comandes-mock-manual', '1');
  });
}

export async function mock<K extends keyof MockControls>(
  page: Page,
  control: K,
  ...args: Parameters<MockControls[K]>
): Promise<void> {
  await page.evaluate(
    ([name, values]) => {
      const host: Window & { __mock?: Record<string, (...input: unknown[]) => unknown> } = window;
      const fn = host.__mock?.[name];
      if (fn === undefined) throw new Error(`No mock control ${name}`);
      fn(...values);
    },
    [control, args] as const,
  );
}

export function orderIdFrom(page: Page): string {
  const match = /\/comanda\/(ord_[0-9a-z]+)/u.exec(page.url());
  if (match?.[1] === undefined) throw new Error(`Not on an order page: ${page.url()}`);
  return match[1];
}
