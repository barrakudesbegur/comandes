import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { SellingPlayground } from '@/features/selling/dev/SellingPlayground';

/** Nova on the selling fake, in dev builds only. */
export default function SellingPlaygroundRoute(): ReactNode {
  if (!__DEV__) return <Redirect href="/" />;
  return <SellingPlayground />;
}
