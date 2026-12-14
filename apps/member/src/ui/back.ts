import type { Href } from 'expo-router';

import { t } from '@/strings';

/**
 * Where «back» goes, read from the navigation state: the screen below this one in the nearest stack that has one.
 * Tab navigators are skipped (going back from a tab isn't a stack's back), so the profile, pushed over the tabs,
 * finds the tab it was opened from. The back button names that screen when it knows it, and says «Enrere» when it
 * doesn't, so its label is never another screen's.
 *
 * Only the shapes needed here are typed: React Navigation's own state matches them.
 */
export interface RouteLike {
  readonly name: string;
  readonly state?: StateLike | undefined;
}

export interface StateLike {
  readonly type?: string | undefined;
  readonly index?: number | undefined;
  readonly routes: readonly RouteLike[];
}

export interface NavigatorLike {
  readonly getState: () => StateLike | undefined;
  readonly getParent: () => NavigatorLike | undefined;
}

function focusedIndex(state: StateLike): number {
  return state.index ?? state.routes.length - 1;
}

/** The route names from a route down to the screen it shows: `['(tabs)', 'comandes', 'index']`. */
export function leafPath(route: RouteLike): readonly string[] {
  const names = [route.name];
  let state = route.state;
  while (state !== undefined) {
    const next = state.routes[focusedIndex(state)];
    if (next === undefined) break;
    names.push(next.name);
    state = next.state;
  }
  return names;
}

/** The names of the routes that hold a navigator, from the root down to it. */
function ancestors(navigator: NavigatorLike): readonly string[] {
  const names: string[] = [];
  let parent = navigator.getParent();
  while (parent !== undefined) {
    const state = parent.getState();
    const name = state === undefined ? undefined : state.routes[focusedIndex(state)]?.name;
    if (name !== undefined) names.unshift(name);
    parent = parent.getParent();
  }
  return names;
}

/**
 * The screen below the current one, as its route names from the root (`['(app)', '[eventId]', '(tabs)', 'nova']`);
 * undefined when there's nothing to go back to.
 */
export function previousScreen(navigation: NavigatorLike | undefined): readonly string[] | undefined {
  let current = navigation;
  while (current !== undefined) {
    const state = current.getState();
    if (state !== undefined && state.type !== 'tab') {
      const index = focusedIndex(state);
      const below = index > 0 ? state.routes[index - 1] : undefined;
      if (below !== undefined) return [...ancestors(current), ...leafPath(below)];
    }
    current = current.getParent();
  }
  return undefined;
}

/** expo-router's own root route, above `(app)`: it's in the navigation state but never in a URL. */
const ROOT_ROUTE = '__root';

/** A route path as its URL pattern: groups and `index` dropped, `['(app)', '[eventId]', 'manage', 'index']` → `/[eventId]/manage`. */
export function routePattern(path: readonly string[]): string {
  const parts = path
    .flatMap((name) => name.split('/'))
    .filter(
      (part) => part !== '' && part !== 'index' && part !== ROOT_ROUTE && !(part.startsWith('(') && part.endsWith(')')),
    );
  return `/${parts.join('/')}`;
}

/** An href's pattern, to compare with `routePattern`: `{ pathname: '/[eventId]/manage', … }` → `/[eventId]/manage`. */
export function hrefPattern(href: Href): string {
  const pathname = typeof href === 'string' ? (href.split(/[?#]/u)[0] ?? href) : href.pathname;
  const trimmed = pathname.replace(/\/index$/u, '').replace(/\/$/u, '');
  return trimmed === '' ? '/' : trimmed;
}

const TAB_NAMES: Readonly<Record<string, string>> = {
  comandes: t.tabs.comandes,
  nova: t.tabs.nova,
  'per-portar': t.tabs.perPortar,
};

/** The names of the screens reached from many places (the tabs, the profile, the metrics, the hubs). */
const SCREEN_NAMES: Readonly<Record<string, string>> = {
  '/[eventId]/profile': t.titles.profile,
  '/[eventId]/metrics': t.titles.metrics,
  '/[eventId]/manage': t.titles.manage,
  '/[eventId]/bar': t.titles.bar,
  '/[eventId]/cercar': t.titles.find,
  '/admin': t.titles.admin,
  '/events': t.events.title,
};

/** The name of a screen, when the back button can say it. */
export function screenName(path: readonly string[]): string | undefined {
  const pattern = routePattern(path);
  const tab = /^\/\[eventId\]\/([a-z-]+)$/u.exec(pattern)?.[1];
  if (tab !== undefined && path.includes('(tabs)')) return TAB_NAMES[tab];
  return SCREEN_NAMES[pattern];
}

/**
 * What the back button says: the fallback's name when that's the screen below (or there's none), the screen's own
 * name when it's one of the known ones, and otherwise just «Enrere».
 */
export function backLabel(
  below: readonly string[] | undefined,
  fallback: { readonly href: Href; readonly label: string },
): string {
  if (below === undefined || routePattern(below) === hrefPattern(fallback.href)) return fallback.label;
  return screenName(below) ?? t.common.back;
}
