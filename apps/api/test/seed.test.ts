import { describe, expect, it } from 'vitest';

import { call, expectStatus, field, text } from './helpers.ts';

const TOKEN = 'test-seed-token-0123456789abcdef0123';

describe('the seed', () => {
  it('needs its token', async () => {
    expectStatus(await call('/internal/seed', { method: 'POST', json: {} }), 404);
    const wrong = await call('/internal/seed', {
      method: 'POST',
      headers: { 'comandes-seed-token': 'wrong' },
      json: {},
    });
    expect(wrong.status).toBe(404);
  });

  it('loads the Quina test events with the card entries and quina’s keys, and can run again', async () => {
    const files = { 'product-cervesa.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' };
    const first = await call('/internal/seed', {
      method: 'POST',
      headers: { 'comandes-seed-token': TOKEN },
      json: { files },
    });
    expectStatus(first, 200);
    expect(field(first.body, 'uploadedIllustrations')).toBe(1);
    expect(text(first.body, 'apiClient', 'publishableKey')).toMatch(/^cpk_/u);
    expect(text(first.body, 'apiClient', 'secretKey')).toMatch(/^csk_/u);
    const quina = field(first.body, 'events', 0);
    expect(quina).toMatchObject({ slug: 'quina-prova', name: 'Quina Musical (prova)', status: 'open' });
    expect(field(quina, 'cards', 'normal')).toMatchObject({ priceCents: 1200 });
    expect(field(quina, 'tables')).toHaveLength(13);
    expect(field(first.body, 'events', 1)).toMatchObject({ slug: 'assaig', name: 'Assaig', status: 'open' });

    // quina reads the card entries' variant ids from the public menu, with its key, from its origin.
    const eventId = text(quina, 'id');
    const menu = await call(`/events/${eventId}/menu`, {
      headers: {
        'comandes-client': text(first.body, 'apiClient', 'publishableKey'),
        origin: 'https://quina.barrakudesbegur.org',
      },
    });
    expectStatus(menu, 200);
    const entries = field(menu.body, 'entries') as { name: string; variants: unknown[] }[]; // The contract's Menu.
    const cards = entries.filter((entry) => entry.name.startsWith('Cartró'));
    expect(cards.map((entry) => entry.variants.length)).toEqual([1, 1]);
    expect(entries.find((entry) => entry.name === 'Combinat')).toMatchObject({
      alcohol: true,
      optionGroups: [{ name: 'Amb què?', min: 1, max: 1 }],
      combinations: [{ illustration: { mediaType: 'image/svg+xml' } }],
    });
    const illustration = await call('/illustrations/product-cervesa.svg');
    expectStatus(illustration, 200);
    expect(illustration.headers.get('content-type')).toBe('image/svg+xml');

    const again = await call('/internal/seed', { method: 'POST', headers: { 'comandes-seed-token': TOKEN }, json: {} });
    expectStatus(again, 200);
    expect(field(again.body, 'events', 0, 'id')).toBe(eventId);
    expect(field(again.body, 'apiClient', 'id')).toBe(field(first.body, 'apiClient', 'id'));
    expect(again.body).not.toHaveProperty('apiClient.secretKey');
  });
});
