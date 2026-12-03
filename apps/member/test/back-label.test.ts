import { describe, expect, it } from 'vitest';

import {
  backLabel,
  hrefPattern,
  previousScreen,
  routePattern,
  screenName,
  type NavigatorLike,
  type StateLike,
} from '../src/ui/back.ts';

/** A navigator over a state, with its parents: enough of React Navigation's object for back.ts. */
function navigator(state: StateLike, parent?: NavigatorLike): NavigatorLike {
  return { getState: () => state, getParent: () => parent };
}

const tabs = (focused: string): StateLike => ({
  type: 'tab',
  index: ['comandes', 'nova', 'per-portar'].indexOf(focused),
  routes: [{ name: 'comandes' }, { name: 'nova' }, { name: 'per-portar' }],
});

describe('what the back button finds below a screen', () => {
  it('finds the tab the profile was opened from, skipping the tab navigator', () => {
    const root = navigator({ index: 0, routes: [{ name: '(app)' }] });
    const app = navigator({ index: 0, routes: [{ name: '[eventId]' }] }, root);
    const event = navigator(
      { index: 1, routes: [{ name: '(tabs)', state: tabs('per-portar') }, { name: 'profile' }] },
      app,
    );
    const below = previousScreen(event);
    expect(below).toEqual(['(app)', '[eventId]', '(tabs)', 'per-portar']);
    expect(below === undefined ? undefined : screenName(below)).toBe('Per portar');
  });

  it('climbs out of a stack whose first screen is showing (the admin hub, over the profile)', () => {
    const root = navigator({ index: 0, routes: [{ name: '(app)' }] });
    const app = navigator(
      {
        index: 1,
        routes: [
          { name: '[eventId]', state: { index: 1, routes: [{ name: '(tabs)' }, { name: 'profile' }] } },
          { name: 'admin' },
        ],
      },
      root,
    );
    const admin = navigator({ index: 0, routes: [{ name: 'index' }] }, app);
    const below = previousScreen(admin);
    expect(below).toEqual(['(app)', '[eventId]', 'profile']);
    expect(backLabel(below, { href: '/events', label: 'Esdeveniments' })).toBe('Perfil');
  });

  it('finds nothing at the bottom of every stack (a reload on the web)', () => {
    const root = navigator({ index: 0, routes: [{ name: '(app)' }] });
    const app = navigator({ index: 0, routes: [{ name: 'admin' }] }, root);
    const admin = navigator({ index: 0, routes: [{ name: 'index' }] }, app);
    expect(previousScreen(admin)).toBeUndefined();
    expect(backLabel(undefined, { href: '/events', label: 'Esdeveniments' })).toBe('Esdeveniments');
  });
});

describe('what the back button says', () => {
  const hub = {
    href: { pathname: '/[eventId]/manage', params: { eventId: 'evt_1' } },
    label: 'Eines de responsable',
  } as const;

  it('names its usual screen when that is the one below', () => {
    expect(backLabel(['(app)', '[eventId]', 'manage', 'index'], hub)).toBe('Eines de responsable');
  });

  it('names a screen reached from many places, wherever it was opened from', () => {
    expect(backLabel(['(app)', '[eventId]', 'bar'], hub)).toBe('Barra');
    expect(backLabel(['(app)', '[eventId]', 'metrics'], hub)).toBe('Xifres');
    expect(backLabel(['(app)', '[eventId]', '(tabs)', 'nova'], hub)).toBe('Nova');
    expect(backLabel(['(app)', 'events'], hub)).toBe('Esdeveniments');
  });

  it('says «Enrere» rather than another screen’s name when it doesn’t know the one below', () => {
    expect(backLabel(['(app)', '[eventId]', 'manage', 'menu/[entryId]'], hub)).toBe('Enrere');
    // An order's detail is inside the Comandes tab, but it isn't the tab.
    expect(backLabel(['(app)', '[eventId]', '(tabs)', 'comandes', '[orderId]'], hub)).toBe('Enrere');
  });
});

describe('route patterns', () => {
  it('drops groups and index, and splits nested names', () => {
    expect(routePattern(['(app)', '[eventId]', '(tabs)', 'comandes', 'index'])).toBe('/[eventId]/comandes');
    expect(routePattern(['(app)', '[eventId]', 'manage', 'menu/index'])).toBe('/[eventId]/manage/menu');
    expect(routePattern(['(app)', 'admin', 'index'])).toBe('/admin');
    // expo-router's root route is in the real navigation state, above (app).
    expect(routePattern(['__root', '(app)', '[eventId]', '(tabs)', 'nova'])).toBe('/[eventId]/nova');
  });

  it('reads an href the same way', () => {
    expect(hrefPattern('/admin')).toBe('/admin');
    expect(hrefPattern('/events?pick=1')).toBe('/events');
    expect(hrefPattern({ pathname: '/[eventId]/manage/menu', params: { eventId: 'evt_1' } })).toBe(
      '/[eventId]/manage/menu',
    );
  });
});
