import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import { UiGallery } from '@/features/dev/UiGallery';

/** The component gallery, in dev builds only. */
export default function UiGalleryRoute(): ReactNode {
  if (!__DEV__) return <Redirect href="/" />;
  return <UiGallery />;
}
