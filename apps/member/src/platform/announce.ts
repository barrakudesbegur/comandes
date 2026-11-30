import { useEffect, useRef } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/**
 * Telling screen-reader users about a change they can't see happen: a toast, a wrong PIN, a banner that appears, a
 * quantity that changed. Each platform has its own way:
 * - **iOS** has no live regions (`accessibilityLiveRegion` does nothing there), so VoiceOver is told directly.
 * - **Android** reads live regions (`accessibilityLiveRegion`), which Android 16 prefers to announcements. Text that's
 *   on screen inside one needs nothing more. For the rest, `announceForAccessibility` is still read by TalkBack;
 *   it's deprecated in Android 16, and React Native 0.88 has nothing to replace it yet.
 * - **The web** reads `aria-live` regions. Text on screen inside one needs nothing more; the rest goes through a
 *   hidden region, placed inside the open modal when there is one (`aria-modal` hides everything outside it).
 */
export interface AnnounceOptions {
  /** Interrupts what's being read (errors). Otherwise it waits its turn. */
  readonly assertive?: boolean;
  /**
   * The text is on screen inside a live region (`accessibilityLiveRegion` / `aria-live`), so Android and the web
   * already read it, and only iOS needs telling.
   */
  readonly liveRegion?: boolean;
}

export function announce(message: string, { assertive = false, liveRegion = false }: AnnounceOptions = {}): void {
  if (message === '') return;
  if (Platform.OS === 'ios') {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: !assertive });
    return;
  }
  if (liveRegion) return;
  if (Platform.OS === 'web') {
    announceOnWeb(message, assertive);
    return;
  }
  AccessibilityInfo.announceForAccessibility(message);
}

/**
 * Reads `message` out when it changes (not when it first shows): an amount typed on the keypad, the change to give
 * back. `liveRegion` (the default here) when the text is on screen in a live region, so only iOS is told.
 */
export function useAnnounceChange(
  message: string | undefined,
  { assertive = false, liveRegion = true }: AnnounceOptions = {},
): void {
  const previous = useRef(message);
  useEffect(() => {
    if (message !== undefined && message !== previous.current) announce(message, { assertive, liveRegion });
    previous.current = message;
  }, [message, assertive, liveRegion]);
}

// The web's hidden live regions -----------------------------------------------------------------------------------

const visuallyHidden: Partial<CSSStyleDeclaration> = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  margin: '-1px',
  padding: '0',
  overflow: 'hidden',
  clipPath: 'inset(50%)',
  whiteSpace: 'nowrap',
  border: '0',
};

const webTimers = new Map<string, ReturnType<typeof setTimeout>>();

function announceOnWeb(message: string, assertive: boolean): void {
  if (typeof document === 'undefined') return;
  const modals = document.querySelectorAll('[aria-modal="true"]');
  const host = modals.item(modals.length - 1) ?? document.body;
  const kind = assertive ? 'assertive' : 'polite';
  let region = host.querySelector<HTMLElement>(`:scope > [data-announcer="${kind}"]`);
  if (region === null) {
    region = document.createElement('div');
    region.setAttribute('data-announcer', kind);
    region.setAttribute('role', assertive ? 'alert' : 'status');
    region.setAttribute('aria-live', kind);
    region.setAttribute('aria-atomic', 'true');
    Object.assign(region.style, visuallyHidden);
    host.append(region);
  }
  // Emptied first, then filled a moment later: a region that's just been added, or that gets the same text twice,
  // is otherwise not read.
  const target = region;
  target.textContent = '';
  clearTimeout(webTimers.get(kind));
  webTimers.set(
    kind,
    setTimeout(() => {
      target.textContent = message;
    }, 120),
  );
}

// Whether a screen reader is on -------------------------------------------------------------------------------------

let screenReaderOn = false;

if (Platform.OS !== 'web') {
  void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
    screenReaderOn = enabled;
  });
  AccessibilityInfo.addEventListener('screenReaderChanged', (enabled) => {
    screenReaderOn = enabled;
  });
}

/**
 * Whether VoiceOver or TalkBack is on, for things that must wait longer for someone listening (a toast's «Desfer»).
 * The web can't tell, so it says yes there: waiting longer costs sighted people little.
 */
export function isScreenReaderOn(): boolean {
  return Platform.OS === 'web' || screenReaderOn;
}
