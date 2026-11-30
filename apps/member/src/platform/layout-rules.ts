/**
 * Phone or tablet, by the window's size rather than the device model (ADR 0006): a tablet in split view, or a
 * narrow browser window, gets the phone layout. The bar view needs room for a masonry queue plus its sidebar.
 */
export type DeviceLayout = 'phone' | 'tablet';

/** The shortest side from which the bar view fits: an 11" iPad in either orientation, a laptop browser. */
export const TABLET_MIN_SHORT_SIDE = 600;
export const TABLET_MIN_WIDTH = 900;

export function layoutFor(width: number, height: number): DeviceLayout {
  return Math.min(width, height) >= TABLET_MIN_SHORT_SIDE && width >= TABLET_MIN_WIDTH ? 'tablet' : 'phone';
}

/** Phone screens stay this wide on tablets and the web, centred, like the mockups' 390 px artboards. */
export const PHONE_CONTENT_MAX_WIDTH = 560;

/** How many masonry columns the bar view's queue gets, about 340 px each (the mockup's three at 1194 px). */
export function masonryColumns(width: number): number {
  return Math.max(1, Math.min(5, Math.floor(width / 340)));
}
