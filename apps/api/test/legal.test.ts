import { describe, expect, it } from 'vitest';

import { LegalTexts } from '@comandes/contract';

import { person } from './event-fixtures.ts';
import { call, createEvent, expectStatus, fillOrganization, idempotencyKey, ORIGIN, text, unique } from './helpers.ts';

describe('GET /events/{eventId}/legal', () => {
  it('serves «Qui ven» and the privacy policy with the seller and the event’s own notices, to customers and quina', async () => {
    const owner = await person({ admin: true });
    await fillOrganization(owner);
    const event = await createEvent(owner, 'Quina de prova');

    // A customer of our own app (same origin, no key).
    const ours = await call(`/events/${event.id}/legal`, { headers: { origin: ORIGIN } });
    expectStatus(ours, 200);
    const { documents } = LegalTexts.parse(ours.body);
    expect(documents.map((d) => [d.id, d.title, d.language])).toEqual([
      ['sale', 'Qui ven', 'ca'],
      ['privacy', 'Privadesa', 'ca'],
    ]);
    const [sale, privacy] = documents;
    expect(sale?.blocks[0]).toMatchObject({
      type: 'facts',
      items: [
        { label: 'Nom', spans: [{ text: 'Barrakudes (prova)' }] },
        { label: 'NIF', spans: [{ text: 'G00000000' }] },
        { label: 'Adreça', spans: [{ text: 'Begur' }] },
        { label: 'Contacte', spans: [{ text: 'prova@example.org', href: 'mailto:prova@example.org' }] },
      ],
    });
    const saleText = JSON.stringify(sale);
    expect(saleText).toContain("l'esdeveniment Quina de prova");
    const publicEvent = await call(`/events/${event.id}`, { headers: { origin: ORIGIN } });
    expect(saleText).toContain(text(publicEvent.body, 'notices', 'noWithdrawal'));
    expect(saleText).toContain(text(publicEvent.body, 'notices', 'notAnInvoice'));
    expect(privacy?.blocks.some((block) => block.type === 'facts')).toBe(true);

    // An API client such as quina, from its own origin.
    const quina = await call('/api-clients', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { name: unique('quina'), allowedOrigins: ['https://quina.example.org'], scopes: [{ kind: 'orders' }] },
    });
    expectStatus(quina, 201);
    const theirs = await call(`/events/${event.id}/legal`, {
      headers: {
        origin: 'https://quina.example.org',
        'comandes-client': text(quina.body, 'client', 'publishableKey'),
      },
    });
    expectStatus(theirs, 200);
    expect(theirs.body).toEqual(ours.body);
  });

  it('answers notFound for an event that doesn’t exist', async () => {
    const result = await call('/events/evt_00000000000000000000000000/legal', { headers: { origin: ORIGIN } });
    expect(result.status).toBe(404);
  });
});
