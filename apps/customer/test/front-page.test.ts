import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Front from '../src/components/site/Front.svelte';

/**
 * The front page (`/`) for someone without a table QR, such as a bank's reviewer: the events to order at, who sells
 * with their tax details, that nothing is shipped, and the sale terms. `fetch` is stubbed per URL.
 */

const ORGANIZATION = {
  name: 'Associació de prova',
  taxId: 'G00000000',
  address: 'Carrer de prova, 1',
  email: 'hola@example.org',
  phone: '+34 600 000 000',
};

const QUINA = {
  id: 'evt_01mawhdag10000000000000001',
  slug: 'quina-2026',
  name: 'Quina Musical',
  status: 'draft',
  startsAt: '2026-12-27T19:00:00.000Z',
  customerOrdering: { paused: false },
};

const OPEN = {
  id: 'evt_01mawhdag10000000000000002',
  slug: 'assaig',
  name: 'Assaig',
  status: 'open',
  customerOrdering: { paused: false },
};

const PAUSED = {
  id: 'evt_01mawhdag10000000000000003',
  slug: 'sopar',
  name: 'Sopar',
  status: 'open',
  customerOrdering: { paused: true, message: 'La barra està plena' },
};

function answer(status: number, body: unknown, type = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': type } });
}

const notFound = () => answer(404, { code: 'notFound', status: 404, title: 'Not found' }, 'application/problem+json');

type Responder = () => Response | Promise<Response>;

function stub(routes: Record<string, Responder>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : input.toString();
      const respond = routes[url];
      if (respond === undefined) throw new Error(`Unexpected request to ${url}`);
      return Promise.resolve(respond());
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the front page', () => {
  it('lists the events with a way into each, and who sells with their tax details', async () => {
    stub({
      '/v1/events/upcoming': () => answer(200, { events: [OPEN, QUINA] }),
      '/v1/organization': () => answer(200, ORGANIZATION),
    });
    render(Front);

    const list = screen.getByRole('region', { name: 'Esdeveniments' });
    const quina = await within(list).findByRole('link', { name: /Quina Musical/u });
    expect(quina.getAttribute('href')).toBe('/quina-2026');
    expect(quina.textContent).toContain('Aviat');
    expect(quina.textContent).toContain('diumenge, 27 de desembre · 20:00');
    expect(quina.textContent).toContain('Menú');
    const open = within(list).getByRole('link', { name: /Assaig/u });
    expect(open.getAttribute('href')).toBe('/assaig');
    expect(open.textContent).toContain('Comandes obertes');
    // Open first, as the API sends them.
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ).toEqual(['/assaig', '/quina-2026']);

    const seller = screen.getByRole('region', { name: 'Qui ven' });
    expect(await within(seller).findByText(ORGANIZATION.name)).toBeTruthy();
    for (const fact of ['NIF', ORGANIZATION.taxId, 'Adreça', ORGANIZATION.address]) {
      expect(within(seller).getByText(fact)).toBeTruthy();
    }
    expect(within(seller).getByRole('link', { name: ORGANIZATION.email }).getAttribute('href')).toBe(
      `mailto:${ORGANIZATION.email}`,
    );
    expect(within(seller).getByRole('link', { name: ORGANIZATION.phone })).toBeTruthy();
    expect(within(seller).getByText(/No enviem res a domicili/u)).toBeTruthy();
    expect(within(seller).getByText(/Els preus inclouen l'IVA/u)).toBeTruthy();
    expect(within(seller).getByRole('link', { name: 'Condicions de venda i devolucions' }).getAttribute('href')).toBe(
      '/condicions',
    );
  });

  it('says ordering is paused at an open event that has it paused, and never «Comandes obertes» there', async () => {
    stub({
      '/v1/events/upcoming': () => answer(200, { events: [OPEN, PAUSED] }),
      '/v1/organization': () => answer(200, ORGANIZATION),
    });
    render(Front);

    const paused = await screen.findByRole('link', { name: /Sopar/u });
    expect(paused.textContent).toContain('Comandes en pausa');
    expect(paused.textContent).not.toContain('Comandes obertes');
    expect(screen.getByRole('link', { name: /Assaig/u }).textContent).toContain('Comandes obertes');
  });

  it('says so when no event is coming up, or the association isn’t filled in yet', async () => {
    stub({ '/v1/events/upcoming': () => answer(200, { events: [] }), '/v1/organization': notFound });
    render(Front);

    expect(await screen.findByText(/Ara no n'hi ha cap a la vista/u)).toBeTruthy();
    expect(await screen.findByText(/Les dades de l'associació encara no hi són/u)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Condicions de venda i devolucions' })).toBeTruthy();
  });

  it('offers a retry when the events can’t be loaded', async () => {
    let calls = 0;
    stub({
      '/v1/events/upcoming': () => {
        calls += 1;
        if (calls === 1) throw new TypeError('Failed to fetch');
        return answer(200, { events: [QUINA] });
      },
      '/v1/organization': () => answer(200, ORGANIZATION),
    });
    render(Front);

    const list = screen.getByRole('region', { name: 'Esdeveniments' });
    const alert = await within(list).findByRole('alert');
    within(alert).getByRole('button', { name: 'Tornar-ho a provar' }).click();
    expect(await within(list).findByRole('link', { name: /Quina Musical/u })).toBeTruthy();
  });
});

describe('the bare domain', () => {
  beforeEach(() => {
    localStorage.clear();
    history.replaceState(null, '', '/');
  });

  it('opens the last event when the visit starts there, and the front page after that', async () => {
    stub({
      '/v1/events/upcoming': () => answer(200, { events: [QUINA] }),
      '/v1/organization': () => answer(200, ORGANIZATION),
    });
    localStorage.setItem('comandes:lastEvent', 'quina-2026');
    // Imported here, so that the module starts at `/` as a visit does (nothing else in this file imports it).
    const { default: Root } = await import('../src/routes/Root.svelte');

    render(Root);
    await vi.waitFor(() => {
      expect(location.pathname).toBe('/quina-2026');
    });
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
    cleanup();

    // Back to `/` (or «Inici») later in the same visit: the front page, with the way back into the event.
    history.replaceState(null, '', '/');
    render(Root);
    expect(screen.getByRole('heading', { level: 1, name: 'Comandes' })).toBeTruthy();
    expect(await screen.findByRole('link', { name: /Quina Musical/u })).toBeTruthy();
    expect(location.pathname).toBe('/');
    const nav = screen.getByRole('navigation', { name: 'Informació legal' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Condicions de venda', '/condicions'],
      ['Privadesa', '/privadesa'],
      ['Avís legal', '/avis-legal'],
      ['Galetes', '/galetes'],
    ]);
  });
});
