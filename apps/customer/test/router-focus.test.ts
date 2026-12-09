import { afterEach, describe, expect, it } from 'vitest';

import { router } from '../src/lib/router.svelte.ts';

/**
 * After a page change, focus goes to the new page's heading (WCAG 2.4.3). A page loaded on demand, or one waiting for
 * its event, has no heading yet when the change runs: it takes the focus once it's shown (`PageShown.svelte`).
 */

function showPage(title: string): HTMLElement {
  const main = document.createElement('main');
  const heading = document.createElement('h1');
  heading.textContent = title;
  main.append(heading);
  document.body.append(main);
  return heading;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('focus after a page change', () => {
  it('goes to the heading at once when the page is there', () => {
    const heading = showPage('Privadesa');
    router.navigate('/privadesa');
    expect(document.activeElement).toBe(heading);
    expect(heading.tabIndex).toBe(-1);
  });

  it('waits for a page loaded on demand, and takes it once it is shown', () => {
    router.navigate('/condicions');
    expect(document.activeElement).toBe(document.body);
    const heading = showPage('Condicions de venda');
    router.pageShown();
    expect(document.activeElement).toBe(heading);
  });

  it('keeps waiting when a page is shown before its heading is there', () => {
    // The event has loaded (EventGate's `PageShown`), but the page itself is still loading on demand.
    router.navigate('/quina-2026/qui-ven');
    router.pageShown();
    expect(document.activeElement).toBe(document.body);
    const heading = showPage('Qui ven');
    router.pageShown();
    expect(document.activeElement).toBe(heading);
  });

  it('skips a page leaving with an outro, and focuses the new one once it is there', () => {
    // The menu leaves with its cart bar flying out: Svelte makes the bar inert while it does.
    const old = showPage('Menú');
    const bar = document.createElement('div');
    bar.inert = true;
    old.parentElement?.append(bar);
    old.tabIndex = -1;
    old.focus();
    router.navigate('/quina-2026/privadesa');
    expect(document.activeElement).toBe(old);
    const heading = showPage('Privadesa');
    router.pageShown();
    expect(document.activeElement).toBe(heading);
  });

  it('leaves focus alone when no page change is waiting for it', () => {
    const first = showPage('Galetes');
    router.navigate('/galetes');
    expect(document.activeElement).toBe(first);
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    showPage('Una altra');
    router.pageShown();
    expect(document.activeElement).toBe(button);
  });
});
