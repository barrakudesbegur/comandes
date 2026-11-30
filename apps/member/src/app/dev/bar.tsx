import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { DemoBar } from '@/features/bar/DemoBar';

/** The bar view on made-up data (fixtures.ts), to try it without an API: dev builds only, like /dev/ui. */
export default function DemoBarRoute(): ReactNode {
  if (!__DEV__) return <Redirect href="/" />;
  return <DemoBar />;
}
