import type { installFakeApi } from './fake-api.ts';

/**
 * Dev builds started with `EXPO_PUBLIC_FAKE_API=1` run on the fake API (fake-api.ts). Imported first thing at startup
 * (by the orders feature's mutations, which src/features/mutations.ts loads before anything calls the API).
 *
 * The fake is `require`d inside the check, not imported: Expo inlines `__DEV__` and the variable, so in a release
 * build the branch is dead and Metro leaves the fake and its fixtures out of the bundle.
 */
export const usingFakeApi = __DEV__ && process.env.EXPO_PUBLIC_FAKE_API === '1';

if (__DEV__ && process.env.EXPO_PUBLIC_FAKE_API === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the fake in release bundles (see above); the type comes from the type-only import.
  const fake: { readonly installFakeApi: typeof installFakeApi } = require('./fake-api.ts');
  fake.installFakeApi();
}
