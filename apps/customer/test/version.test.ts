import { describe, expect, it } from 'vitest';

import {
  buildToLoad,
  IDLE_MS,
  jittered,
  JITTER_MS,
  mayReload,
  type Moment,
  readReload,
  RELOAD_GAP_MS,
  safeToReload,
  typingIn,
} from '../src/lib/version.ts';

/** A hotfix reaches every open page by itself (lib/version.ts, lib/updater.ts): the rules it reloads by. */

describe('a newer build', () => {
  const deployed = { build: 'b2c3', files: ['/assets/index-1a2b.js', '/assets/index-3c4d.css'] };

  it('is the deployed one when it differs from the page’s own', () => {
    expect(buildToLoad('a1b2', deployed)).toEqual(deployed);
  });

  it('is nothing when the page runs it already', () => {
    expect(buildToLoad('b2c3', deployed)).toBeUndefined();
  });

  it('is a rollback too: whatever is deployed, if it isn’t the page’s own', () => {
    expect(buildToLoad('c3d4', { build: 'a1b2', files: [] })).toEqual({ build: 'a1b2', files: [] });
  });

  it('is never looked for without a build of the page’s own (development)', () => {
    expect(buildToLoad(undefined, deployed)).toBeUndefined();
  });

  it('is nothing when /version.json isn’t one (a deploy from before it, an error page)', () => {
    expect(buildToLoad('a1b2', undefined)).toBeUndefined();
    expect(buildToLoad('a1b2', '<!doctype html>')).toBeUndefined();
    expect(buildToLoad('a1b2', { build: 'b2c3' })).toBeUndefined();
    expect(buildToLoad('a1b2', { build: '', files: [] })).toBeUndefined();
  });

  it('never fetches files from elsewhere first', () => {
    expect(buildToLoad('a1b2', { build: 'b2c3', files: ['https://example.com/x.js'] })).toBeUndefined();
    expect(buildToLoad('a1b2', { build: 'b2c3', files: ['/v1/events'] })).toBeUndefined();
    expect(buildToLoad('a1b2', { build: 'b2c3', files: ['/assets/../v1/x'] })).toBeUndefined();
  });
});

describe('the reload throttle', () => {
  const at = Date.UTC(2026, 11, 27, 21);

  it('lets the first reload through', () => {
    expect(mayReload(undefined, at)).toBe(true);
  });

  it('holds another for a minute, so a page that reloaded into the old build never loops', () => {
    expect(mayReload(at, at + 1_000)).toBe(false);
    expect(mayReload(at, at + RELOAD_GAP_MS - 1)).toBe(false);
    expect(mayReload(at, at + RELOAD_GAP_MS)).toBe(true);
  });

  it('takes a clock set back as long ago', () => {
    expect(mayReload(at, at - 5_000)).toBe(true);
  });
});

describe('a safe moment to reload in place', () => {
  const quiet: Moment = { held: false, mutations: 0, sheets: 0, typing: false, idleMs: IDLE_MS, online: true };

  it('is a page with nothing going on: the menu, an order, the ready board', () => {
    expect(safeToReload(quiet)).toBe(true);
    expect(safeToReload({ ...quiet, idleMs: 60_000 })).toBe(true);
  });

  it('is never while a page holds it: a payment going on, «Confirmant el pagament…»', () => {
    expect(safeToReload({ ...quiet, held: true })).toBe(false);
  });

  it('waits for the changes on their way to the API', () => {
    expect(safeToReload({ ...quiet, mutations: 1 })).toBe(false);
  });

  it('waits for an open sheet to close', () => {
    expect(safeToReload({ ...quiet, sheets: 1 })).toBe(false);
  });

  it('never comes mid-typing', () => {
    expect(safeToReload({ ...quiet, typing: true })).toBe(false);
  });

  it('waits to be online: offline, it would open the service worker’s copy of the old build', () => {
    expect(safeToReload({ ...quiet, online: false })).toBe(false);
  });

  it('never takes the place of a tap', () => {
    expect(safeToReload({ ...quiet, idleMs: IDLE_MS - 1 })).toBe(false);
    expect(safeToReload({ ...quiet, idleMs: 0 })).toBe(false);
  });
});

describe('typing', () => {
  function focused(html: string): Element | null {
    document.body.innerHTML = html;
    return document.body.firstElementChild;
  }

  it('is a text field, a select, an editable, or a frame (Stripe’s card form)', () => {
    expect(typingIn(focused('<input>'))).toBe(true);
    expect(typingIn(focused('<input type="text">'))).toBe(true);
    expect(typingIn(focused('<input type="email">'))).toBe(true);
    expect(typingIn(focused('<input inputmode="numeric">'))).toBe(true);
    expect(typingIn(focused('<textarea></textarea>'))).toBe(true);
    expect(typingIn(focused('<select></select>'))).toBe(true);
    // Not in the document: happy-dom would try to load it.
    expect(typingIn(document.createElement('iframe'))).toBe(true);
    expect(typingIn(focused('<div contenteditable="true"></div>'))).toBe(true);
  });

  it('isn’t a button, a radio or a checkbox, or nothing', () => {
    expect(typingIn(focused('<button>Pagar</button>'))).toBe(false);
    expect(typingIn(focused('<input type="radio">'))).toBe(false);
    expect(typingIn(focused('<input type="checkbox">'))).toBe(false);
    expect(typingIn(focused('<a href="/">Inici</a>'))).toBe(false);
    expect(typingIn(document.body)).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
});

describe('the jitter', () => {
  it('spreads checks over up to 30 s', () => {
    expect(JITTER_MS).toBe(30_000);
    expect(jittered(0, 0)).toBe(0);
    expect(jittered(0, 0.5)).toBe(15_000);
    expect(jittered(300_000, 0.999_999)).toBe(330_000);
  });
});

describe('what a page keeps across its update reload', () => {
  it('comes back as it was written', () => {
    const record = { at: 1, build: 'b2c3', y: 640, kept: { cart: { place: 'Escenari' } } };
    expect(readReload(JSON.stringify(record))).toEqual(record);
    expect(readReload(JSON.stringify({ at: 1 }))).toEqual({ at: 1 });
  });

  it('is nothing when there’s none, or it isn’t one', () => {
    expect(readReload(null)).toBeUndefined();
    expect(readReload('not json')).toBeUndefined();
    expect(readReload(JSON.stringify({ build: 'b2c3' }))).toBeUndefined();
    expect(readReload(JSON.stringify({ at: 1, y: 'top' }))).toBeUndefined();
  });
});
