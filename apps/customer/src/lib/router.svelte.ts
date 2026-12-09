import { flushSync } from 'svelte';
import { prefersReducedMotion } from 'svelte/motion';

import { matchRoute, paths, type Route } from './routes.ts';
import { savedTable } from './storage.ts';
import { reloadOnPageChange } from './updater.ts';

/**
 * A small history router. Page changes run inside a View Transition where the browser has them (Chrome, Safari 18+)
 * and motion isn't reduced; `data-nav` on <html> says which way, so the CSS slides forward or back. Scroll positions
 * are kept per history entry, so going back lands where you were.
 */

interface HistoryState {
  readonly key: string;
  /** How many app pages deep this entry is: 0 for the page the visit started on. */
  readonly index: number;
}

function isHistoryState(value: unknown): value is HistoryState {
  return (
    typeof value === 'object' &&
    value !== null &&
    'key' in value &&
    typeof value.key === 'string' &&
    'index' in value &&
    typeof value.index === 'number'
  );
}

/**
 * A page leaving with an outro (the cart bar's) stays in the DOM until the outro ends, before the new page. Svelte
 * makes the element it animates out inert, so a page holding an inert element is on its way out.
 */
function leaving(page: Element): boolean {
  return page.querySelector('[inert]') !== null;
}

/**
 * After a page change the link that was tapped is gone, so focus moves to the new page's heading: a screen reader
 * then reads where you are, and the keyboard carries on from the top of the page. Whether there was one to focus:
 * the newest page that isn't leaving may have none yet (loaded on demand, or waiting for its event).
 */
function focusHeading(): boolean {
  const page = [...document.querySelectorAll('main')].filter((main) => !leaving(main)).at(-1);
  const heading = page?.querySelector('h1');
  if (!(heading instanceof HTMLElement)) return false;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  return true;
}

/** Scroll positions by history entry. Plain data, not reactive state. */
const scrolls: Record<string, number> = {};

/**
 * The current URL's route, after redirects. A table QR (`/quina-2026/t/k7m2q`) saves the table on the phone and
 * becomes the event's home, replacing the QR link in history so Back doesn't land on it again.
 */
function resolve(): Route {
  const route = matchRoute(location.pathname);
  if (route.name !== 'table') return route;
  savedTable.set(route.slug, route.tableId);
  const home = paths.home(route.slug);
  history.replaceState(history.state, '', home);
  return matchRoute(home);
}

function currentState(): HistoryState {
  const state: unknown = history.state;
  return isHistoryState(state) ? state : { key: 'initial', index: 0 };
}

class Router {
  route: Route = $state(resolve());
  search: URLSearchParams = $state(new URLSearchParams(location.search));

  #index: number;
  #path = location.pathname;
  /** A page change found no heading to focus: its page loads on demand, or waits for its event. */
  #focusPending = false;

  constructor() {
    history.scrollRestoration = 'manual';
    if (!isHistoryState(history.state)) history.replaceState({ key: crypto.randomUUID(), index: 0 }, '');
    this.#index = currentState().index;
    window.addEventListener('popstate', () => {
      const state = currentState();
      const direction = state.index < this.#index ? 'back' : 'forward';
      this.#index = state.index;
      const sameScreen = location.pathname === this.#path;
      // A newer build waiting (lib/updater.ts): Back opens the page from it, at its scroll.
      if (!sameScreen && reloadOnPageChange(scrolls[state.key] ?? 0)) return;
      this.#apply(direction, sameScreen ? window.scrollY : (scrolls[state.key] ?? 0), sameScreen);
    });
    document.addEventListener('click', (event) => {
      this.#intercept(event);
    });
  }

  /** Goes to an app path. `replace` swaps the current entry (redirects, sheets that shouldn't stack). */
  navigate(to: string, options: { readonly replace?: boolean; readonly direction?: 'forward' | 'back' } = {}): void {
    const url = new URL(to, location.origin);
    if (url.pathname + url.search === location.pathname + location.search) return;
    const from = currentState();
    scrolls[from.key] = window.scrollY;
    const replace = options.replace === true;
    const state: HistoryState = { key: crypto.randomUUID(), index: replace ? from.index : from.index + 1 };
    const sameScreen = url.pathname === location.pathname;
    if (replace) history.replaceState(state, '', url);
    else history.pushState(state, '', url);
    this.#index = state.index;
    // A newer build waiting (lib/updater.ts): the new page opens from it. Not for a sheet on the same page.
    if (!sameScreen && reloadOnPageChange(0)) return;
    this.#apply(options.direction ?? 'forward', sameScreen ? window.scrollY : 0, sameScreen);
  }

  /**
   * A page that comes a moment after its page change (loaded on demand, or once its event has loaded) is on screen:
   * it takes the focus the change couldn't move (`PageShown.svelte`).
   */
  pageShown(): void {
    // Shown too early (the event loaded, but its page is still on its way), it waits for the next one.
    if (this.#focusPending) this.#focusPending = !focusHeading();
  }

  /** Back in history if the previous entry is ours, else to `fallback`. */
  back(fallback: string): void {
    if (currentState().index > 0) history.back();
    else this.navigate(fallback, { replace: true, direction: 'back' });
  }

  #apply(direction: 'forward' | 'back', scrollTo: number, sameScreen = false): void {
    this.#path = location.pathname;
    const update = () => {
      this.route = resolve();
      this.search = new URLSearchParams(location.search);
      flushSync();
      window.scrollTo({ top: scrollTo, behavior: 'instant' });
      if (!sameScreen) this.#focusPending = !focusHeading();
    };
    const animate = !sameScreen && !prefersReducedMotion.current && typeof document.startViewTransition === 'function';
    if (!animate) {
      update();
      return;
    }
    document.documentElement.dataset['nav'] = direction;
    const transition = document.startViewTransition(update);
    void transition.finished.finally(() => {
      delete document.documentElement.dataset['nav'];
    });
  }

  #intercept(event: MouseEvent): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target instanceof Element ? event.target.closest('a') : null;
    if (target?.target !== '' || target.hasAttribute('download')) return;
    const url = new URL(target.href, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/v1/') || url.pathname.startsWith('/.well-known/')) {
      return;
    }
    event.preventDefault();
    this.navigate(url.pathname + url.search + url.hash, {
      ...(target.dataset['direction'] === 'back' ? { direction: 'back' as const } : {}),
    });
  }
}

export const router = new Router();
