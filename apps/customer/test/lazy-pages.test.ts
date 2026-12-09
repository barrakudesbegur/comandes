import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * A page loaded on demand that can't load (a dropped connection, or a tab on a build a deploy replaced) says so and
 * offers a reload, rather than a blank page; and it takes the focus, as a page would.
 */

vi.mock('../src/routes/SitePage.svelte', () => {
  throw new TypeError('Failed to fetch dynamically imported module');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a page that fails to load', () => {
  it('says so, offers a reload, and takes the focus', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    history.replaceState(null, '', '/');
    // Imported here, so the router starts at `/`.
    const { default: App } = await import('../src/App.svelte');
    const { router } = await import('../src/lib/router.svelte.ts');
    render(App);
    expect(screen.getByRole('heading', { level: 1, name: 'Comandes' })).toBeTruthy();

    router.navigate('/privadesa');
    const heading = await screen.findByRole('heading', { level: 1, name: "No s'ha pogut carregar" });
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(screen.getByRole('button', { name: 'Tornar-ho a provar' })).toBeTruthy();
  });
});
