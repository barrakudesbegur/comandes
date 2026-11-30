import { useWindowDimensions } from 'react-native';

import { layoutFor, type DeviceLayout } from './layout-rules.ts';

export {
  layoutFor,
  masonryColumns,
  PHONE_CONTENT_MAX_WIDTH,
  TABLET_MIN_SHORT_SIDE,
  TABLET_MIN_WIDTH,
  type DeviceLayout,
} from './layout-rules.ts';

/** The layout for the window as it is now; it changes with rotation, split view and resizing the browser. */
export function useDeviceLayout(): DeviceLayout {
  const { width, height } = useWindowDimensions();
  return layoutFor(width, height);
}
