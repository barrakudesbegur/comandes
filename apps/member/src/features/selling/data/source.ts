import { api, type Api } from '@/api';

import type { createFakeApi } from '../fake/fake-api.ts';

/**
 * Where selling's calls go: the real API (`api` from @/api), or, in dev builds, the selling fake (fake/fake-api.ts):
 * an in-memory event behind the same typed client, built from the contract and the domain's rules. Every query and
 * mutation of this feature calls `sellingApi()`, so switching to the real API is invisible to the screens.
 *
 * The fake is on when a dev build sets `EXPO_PUBLIC_SELLING_FAKE=1`, and on the `/dev/selling` route. A release
 * build never uses it (`__DEV__` is false there). It's `require`d inside that check, not imported: Expo inlines
 * `__DEV__`, so in a release build the branch is dead and Metro leaves the fake out of the bundle.
 */
let fakeOn = __DEV__ && process.env.EXPO_PUBLIC_SELLING_FAKE === '1';
let fake: Api | undefined;

export function setFakeSelling(on: boolean): void {
  fakeOn = __DEV__ && on;
}

export function isFakeSelling(): boolean {
  return fakeOn;
}

export function sellingApi(): Api {
  if (__DEV__ && fakeOn) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the fake in release bundles (see above); the type comes from the type-only import.
    const module: { readonly createFakeApi: typeof createFakeApi } = require('../fake/fake-api.ts');
    fake ??= module.createFakeApi();
    return fake;
  }
  return api;
}
