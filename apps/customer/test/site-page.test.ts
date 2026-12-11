import { cleanup, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SitePage from '../src/routes/SitePage.svelte';

/** The app-wide legal pages, with `GET /v1/organization` answered by a stubbed `fetch`. */

const ORGANIZATION = {
  name: 'Associació de prova',
  taxId: 'G00000000',
  address: 'Carrer de prova, 1',
  email: 'hola@example.org',
};

function answer(status: number, body: unknown, type = 'application/json'): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': type } });
}

function stubOrganization(response: () => Response | Promise<Response>): ReturnType<typeof vi.fn> {
  const fetch = vi.fn((input: RequestInfo | URL) => {
    expect(input instanceof Request ? input.url : input.toString()).toBe('/v1/organization');
    return Promise.resolve(response());
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const notFound = () => answer(404, { code: 'notFound', status: 404, title: 'Not found' }, 'application/problem+json');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('/privadesa', () => {
  it('names the association from the API, and covers customers and members', async () => {
    stubOrganization(() => answer(200, ORGANIZATION));
    render(SitePage, { page: 'privadesa' });

    expect(screen.getByRole('heading', { level: 1, name: 'Privadesa' })).toBeTruthy();
    expect(await screen.findByText(ORGANIZATION.name)).toBeTruthy();
    expect(screen.getByText(ORGANIZATION.taxId)).toBeTruthy();
    const mail = screen.getAllByRole('link', { name: ORGANIZATION.email });
    expect(mail.map((link) => link.getAttribute('href'))).toContain(`mailto:${ORGANIZATION.email}`);
    for (const heading of ['Si demanes com a client', 'Si ets membre', 'Fora de la Unió Europea', 'Els teus drets']) {
      expect(screen.getByRole('heading', { level: 2, name: heading })).toBeTruthy();
    }
    for (const recipient of ['Stripe', 'Banc Sabadell', 'Cloudflare', 'Google', 'Apple']) {
      expect(screen.getAllByText(recipient).length).toBeGreaterThan(0);
    }
    // The text is `privacyPolicy`'s spans: links and bold runs join the words around them without stray spaces.
    const rights = screen.getByText(/Escriu a/u);
    expect(rights.textContent).toContain(`Escriu a ${ORGANIZATION.email}. Si ets client, digues-nos`);
    const aepd = screen.getByRole('link', { name: 'Agència Espanyola de Protecció de Dades' });
    expect(aepd.parentElement?.textContent).toMatch(/pots reclamar a l'Agència Espanyola de Protecció de Dades\.$/u);
    expect(aepd.getAttribute('rel')).toBe('external noopener');
    expect(screen.getByText(/^Actualitzada el 11 de desembre del 2026\.$/u)).toBeTruthy();
  });

  it("says so when the association isn't filled in yet, and still shows the policy", async () => {
    stubOrganization(notFound);
    render(SitePage, { page: 'privadesa' });

    expect(await screen.findByText(/encara no hi són/u)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Els teus drets' })).toBeTruthy();
    expect(screen.getByText(/l'adreça de contacte de l'associació/u)).toBeTruthy();
    expect(screen.queryByText('NIF')).toBeNull();
  });

  it('offers a retry when the API is out of reach', async () => {
    let calls = 0;
    stubOrganization(() => {
      calls += 1;
      if (calls === 1) throw new TypeError('Failed to fetch');
      return answer(200, ORGANIZATION);
    });
    render(SitePage, { page: 'privadesa' });

    const alert = await screen.findByRole('alert');
    within(alert).getByRole('button', { name: 'Tornar-ho a provar' }).click();
    expect(await screen.findByText(ORGANIZATION.name)).toBeTruthy();
  });
});

describe('/condicions', () => {
  it('gives the sale terms for every event: who sells, no shipping, cancellations and refunds', async () => {
    stubOrganization(() => answer(200, ORGANIZATION));
    render(SitePage, { page: 'condicions' });

    expect(screen.getByRole('heading', { level: 1, name: 'Condicions de venda' })).toBeTruthy();
    expect(await screen.findByText(ORGANIZATION.name)).toBeTruthy();
    expect(screen.getByText(ORGANIZATION.taxId)).toBeTruthy();
    expect(screen.getByText(ORGANIZATION.address)).toBeTruthy();
    for (const heading of ['La venda', 'Sense enviaments', 'Pagar', 'Cancel·lacions i devolucions']) {
      expect(screen.getByRole('heading', { level: 2, name: heading })).toBeTruthy();
    }
    expect(screen.getByText(/^No enviem res a domicili/u)).toBeTruthy();
    expect(screen.getByText(/No hi ha dret de desistiment/u)).toBeTruthy();
    expect(screen.getByText(/^Si cancel·les una comanda pagada/u)).toBeTruthy();
    const refunds = screen.getByText(/pel mateix mitjà/u);
    expect(refunds.textContent).toContain(`escriu a ${ORGANIZATION.email}.`);
    const nav = screen.getByRole('navigation', { name: 'Informació legal' });
    expect(within(nav).getByRole('link', { name: 'Condicions de venda' }).getAttribute('aria-current')).toBe('page');
  });

  it("shows the terms while the association isn't filled in yet", async () => {
    stubOrganization(notFound);
    render(SitePage, { page: 'condicions' });

    expect(await screen.findByText(/encara no hi són/u)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Cancel·lacions i devolucions' })).toBeTruthy();
    expect(screen.getByText(/escriu a l'adreça de contacte de l'associació/u)).toBeTruthy();
  });
});

describe('/avis-legal and /galetes', () => {
  it('shows who is behind the app', async () => {
    stubOrganization(() => answer(200, { ...ORGANIZATION, phone: '+34 600 000 000' }));
    render(SitePage, { page: 'avis-legal' });

    expect(screen.getByRole('heading', { level: 1, name: 'Avís legal' })).toBeTruthy();
    expect(await screen.findByText(ORGANIZATION.address)).toBeTruthy();
    const phone = screen.getByRole('link', { name: '+34 600 000 000' });
    // `tel:` takes no spaces (RFC 3966), as in the domain's texts.
    expect(phone.getAttribute('href')).toBe('tel:+34600000000');
    expect(phone.parentElement?.textContent).toBe(`${ORGANIZATION.email}\u00A0· +34 600 000 000`);
    expect(screen.getByRole('link', { name: 'política de privadesa' }).getAttribute('href')).toBe('/privadesa');
    expect(screen.getByRole('link', { name: 'condicions de venda' }).getAttribute('href')).toBe('/condicions');
    // The card schemes' and PSD2's notice, which Banco Sabadell asks of the legal notice.
    expect(screen.getByRole('heading', { level: 2, name: 'Pagaments' })).toBeTruthy();
    expect(screen.getByText(/comuniquem al banc emissor de la targeta/u)).toBeTruthy();
  });

  it('lists only the strictly necessary cookies', () => {
    stubOrganization(notFound);
    render(SitePage, { page: 'galetes' });

    expect(screen.getByRole('heading', { level: 2, name: 'Només les imprescindibles' })).toBeTruthy();
    expect(screen.getByText('comandes_ct')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Informació legal' });
    expect(within(nav).getByRole('link', { name: 'Galetes' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByRole('link', { name: 'Privadesa' }).getAttribute('href')).toBe('/privadesa');
  });
});
