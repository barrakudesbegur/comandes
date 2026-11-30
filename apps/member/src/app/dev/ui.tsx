import { Redirect } from 'expo-router';
import type { ReactNode } from 'react';

import type { UiGallery } from '@/features/dev/UiGallery';

/**
 * The component gallery, in dev builds only. It's `require`d inside the check, not imported: Expo inlines `__DEV__`,
 * so in a release build the branch is dead and Metro leaves the gallery out of the bundle.
 */
export default function UiGalleryRoute(): ReactNode {
  if (__DEV__) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment -- a static import would ship the gallery in release bundles (see above); the type comes from the type-only import.
    const gallery: { readonly UiGallery: typeof UiGallery } = require('@/features/dev/UiGallery');
    return <gallery.UiGallery />;
  }
  return <Redirect href="/" />;
}
