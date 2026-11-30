import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import type * as Playground from '@/features/selling/dev/SellingPlayground';

/**
 * Nova on the selling fake, in dev builds only. It's `require`d inside the check, not imported: Expo inlines
 * `__DEV__`, so in a release build the branch is dead and Metro leaves the playground and the fake out of the bundle.
 */
export default function SellingPlaygroundRoute(): ReactNode {
  if (__DEV__) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the playground in release bundles (see above); the type comes from the type-only import.
    const playground: typeof Playground = require('@/features/selling/dev/SellingPlayground');
    return <playground.SellingPlayground />;
  }
  return <Redirect href="/" />;
}
