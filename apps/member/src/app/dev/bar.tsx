import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import type { DemoBar } from '@/features/bar/DemoBar';

/**
 * The bar view on made-up data (fixtures.ts), to try it without an API: dev builds only, like /dev/ui. It's
 * `require`d inside the check, not imported: Expo inlines `__DEV__`, so in a release build the branch is dead and Metro
 * leaves the demo and its fixtures out of the bundle.
 */
export default function DemoBarRoute(): ReactNode {
  if (__DEV__) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the demo in release bundles (see above); the type comes from the type-only import.
    const demo: { readonly DemoBar: typeof DemoBar } = require('@/features/bar/DemoBar');
    return <demo.DemoBar />;
  }
  return <Redirect href="/" />;
}
