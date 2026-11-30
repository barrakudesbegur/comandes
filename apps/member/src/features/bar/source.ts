import { api } from '@/api';

import type { BarClient } from './types.ts';

/**
 * Which client the bar view's changes go through: the app's (`api`, from `@/api`) or, in the `/dev/bar` demo, a fake
 * with the contract's signatures (fake.ts). The mutations read it when they run, so a change queued offline and
 * resumed after a restart always goes to the real API.
 */
let current: BarClient = api;

export function barClient(): BarClient {
  return current;
}

/** The demo's fake; `undefined` puts the real client back. */
export function setBarClient(client: BarClient | undefined): void {
  current = client ?? api;
}
