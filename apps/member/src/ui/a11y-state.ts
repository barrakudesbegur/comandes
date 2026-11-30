import { useEffect, type RefObject } from 'react';
import { Platform, type AccessibilityState } from 'react-native';

/** What `accessibilityState` becomes: itself on native, ARIA attributes on the web. */
export interface StateProps {
  readonly accessibilityState?: AccessibilityState;
  readonly 'aria-selected'?: boolean;
  readonly 'aria-checked'?: boolean | 'mixed';
  readonly 'aria-disabled'?: boolean;
  readonly 'aria-busy'?: boolean;
  readonly 'aria-expanded'?: boolean;
  readonly 'aria-pressed'?: boolean;
  readonly 'aria-current'?: 'page';
}

const CHECKABLE = new Set(['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio']);
const SELECTABLE = new Set(['tab', 'option', 'gridcell', 'row', 'treeitem']);
const NAVIGATION = new Set(['menuitem', 'link']);

/**
 * A control's state for screen readers on every platform. React Native Web ignores `accessibilityState`, so on the
 * web it's spelled out with the ARIA attribute the role allows: a picked button is `aria-pressed`, a tab
 * `aria-selected`, a radio, checkbox or switch `aria-checked` (a radio that says `selected` means checked), the current
 * menu item or link `aria-current`.
 */
export function stateProps(role: string | undefined, state: AccessibilityState | undefined): StateProps {
  if (state === undefined) return {};
  if (Platform.OS !== 'web') return { accessibilityState: state };
  const kind = role ?? 'button';
  const checked = state.checked ?? (CHECKABLE.has(kind) ? state.selected : undefined);
  return {
    ...(state.disabled === true ? { 'aria-disabled': true } : {}),
    ...(state.busy === undefined ? {} : { 'aria-busy': state.busy }),
    ...(state.expanded === undefined ? {} : { 'aria-expanded': state.expanded }),
    ...(CHECKABLE.has(kind) && checked !== undefined ? { 'aria-checked': checked } : {}),
    ...(state.selected === undefined || CHECKABLE.has(kind)
      ? {}
      : SELECTABLE.has(kind)
        ? { 'aria-selected': state.selected }
        : NAVIGATION.has(kind)
          ? state.selected
            ? { 'aria-current': 'page' as const }
            : {}
          : { 'aria-pressed': state.selected }),
  };
}

/**
 * Several texts read as one, as `label` («Hi hauria d'haver: 26,50 €»). Native merges them into one element, which
 * VoiceOver and TalkBack read by its label. The web reads the texts as they are: a label on a plain element isn't
 * allowed there, and the texts already say it.
 */
export function readAs(label: string): { readonly accessible?: true; readonly accessibilityLabel?: string } {
  return Platform.OS === 'web' ? {} : { accessible: true, accessibilityLabel: label };
}

/**
 * A drawing that only its label explains (a chart, a map, a QR code): one element read by `label` everywhere, an
 * image on the web (where a plain element can't carry a label).
 */
export function drawing(label: string): {
  readonly accessible: true;
  readonly accessibilityLabel: string;
  readonly role?: 'img';
} {
  return { accessible: true, accessibilityLabel: label, ...(Platform.OS === 'web' ? { role: 'img' as const } : {}) };
}

/**
 * On the web, puts the focus on the first control inside `ref` when it appears, unless the focus is already in it. A
 * modal's own focus trap tries this too, but it gives up on a card that's still animating in (hidden for its first
 * frames) and focuses the whole modal instead. It retries for a moment while the card becomes focusable.
 */
export function useInitialFocusOnWeb(ref: RefObject<unknown>, open: boolean): void {
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (): void => {
      const node = ref.current;
      if (!(node instanceof HTMLElement)) return;
      if (node.contains(document.activeElement)) return;
      const target = node.querySelector<HTMLElement>('[tabindex="0"], input:not([disabled]), textarea, button');
      target?.focus();
      tries += 1;
      if (target !== null && document.activeElement !== target && tries < 8) timer = setTimeout(attempt, 50);
    };
    timer = setTimeout(attempt, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [ref, open]);
}
