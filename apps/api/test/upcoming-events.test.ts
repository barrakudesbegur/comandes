import { describe, expect, it } from 'vitest';

import { EventSummaries, UpcomingEvents } from '@comandes/contract';
import { DEMO_EVENT_SLUG, RESERVED_EVENT_SLUGS } from '@comandes/domain';

import {
  admin,
  call,
  createEvent,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  type Member,
  ORIGIN,
  text,
  unique,
} from './helpers.ts';

/**
 * The customer app's front page: the events someone without a table QR can find, open or coming up (the rule itself
 * is `isUpcoming`, tested in the domain), and the slugs no event may take.
 */

const HOUR = 60 * 60 * 1000;
const at = (offset: number) => new Date(Date.now() + offset).toISOString();

async function newEvent(owner: Member, json: Record<string, string>) {
  return call('/events', {
    method: 'POST',
    headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
    json,
  });
}

async function draft(owner: Member, name: string, dates: { startsAt?: string; endsAt?: string }) {
  const slug = unique('event');
  const result = await newEvent(owner, { slug, name, ...dates });
  expectStatus(result, 201);
  return { id: text(result.body, 'id'), slug };
}

async function upcoming(headers: Record<string, string> = { origin: ORIGIN }) {
  const result = await call('/events/upcoming', { headers });
  expectStatus(result, 200);
  return UpcomingEvents.parse(result.body).events;
}

describe('GET /events/upcoming', () => {
  it('lists the open events first, then the dated drafts still ahead, soonest first', async () => {
    const owner = await admin();
    await fillOrganization(owner);

    const later = await draft(owner, 'Quina de l’any que ve', { startsAt: at(400 * 24 * HOUR) });
    const soon = await draft(owner, 'Quina Musical', { startsAt: at(18 * 24 * HOUR) });
    const tonight = await draft(owner, 'Començada fa poc', { startsAt: at(-2 * HOUR) });
    const longOne = await draft(owner, 'Dura dos dies', { startsAt: at(-30 * HOUR), endsAt: at(10 * HOUR) });
    const past = await draft(owner, 'Ja passada', { startsAt: at(-13 * HOUR) });
    const ended = await draft(owner, 'Acabada', { startsAt: at(-5 * HOUR), endsAt: at(-1 * HOUR) });
    const undated = await createEvent(owner, 'Sense data');
    const open = await createEvent(owner, 'Oberta ara');
    expectStatus(await call(`/events/${open.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const closed = await createEvent(owner, 'Tancada');
    expectStatus(await call(`/events/${closed.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    expectStatus(await call(`/events/${closed.id}/close`, { method: 'POST', headers: owner.auth }), 200);
    // The demo event stays open (ADR 0009). Another test file may have made it already.
    const demo = await newEvent(owner, { slug: DEMO_EVENT_SLUG, name: 'Demostració' });
    if (demo.status === 201) {
      expectStatus(await call(`/events/${text(demo.body, 'id')}/open`, { method: 'POST', headers: owner.auth }), 200);
    }

    const mine = new Set(
      [later, soon, tonight, longOne, past, ended, undated, open, closed]
        .map((event) => event.slug)
        .concat(DEMO_EVENT_SLUG),
    );
    const listed = (await upcoming()).filter((event) => mine.has(event.slug));
    expect(listed.map((event) => [event.slug, event.status])).toEqual([
      [open.slug, 'open'],
      [longOne.slug, 'draft'],
      [tonight.slug, 'draft'],
      [soon.slug, 'draft'],
      [later.slug, 'draft'],
    ]);
    const quina = listed.find((event) => event.slug === soon.slug);
    expect(quina).toMatchObject({
      id: soon.id,
      slug: soon.slug,
      name: 'Quina Musical',
      status: 'draft',
      customerOrdering: { paused: false },
    });
    expect(Number.isNaN(Date.parse(quina?.startsAt ?? ''))).toBe(false);
    expect(quina?.endsAt).toBeUndefined();
    expect(listed.find((event) => event.slug === longOne.slug)?.endsAt).toBeDefined();
  });

  it('says when an open event has customer ordering paused', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner, 'Pausada');
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    const pause = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: owner.auth,
      json: { paused: true, message: 'Tornem de seguida' },
    });
    expectStatus(pause, 200);

    const listed = (await upcoming()).find((summary) => summary.slug === event.slug);
    expect(listed?.customerOrdering).toEqual({ paused: true, message: 'Tornem de seguida' });
  });

  it('answers our own customer app and API clients, but not a stranger without a key', async () => {
    expect(Array.isArray(await upcoming())).toBe(true);
    const stranger = await call('/events/upcoming');
    expect(stranger.status).toBe(401);
  });
});

describe('reserved slugs', () => {
  it('refuses a site page’s name, or a path the Worker runs, as a new event’s slug', async () => {
    const owner = await admin();
    for (const slug of RESERVED_EVENT_SLUGS) {
      const result = await newEvent(owner, { slug, name: 'No' });
      expectStatus(result, 400);
      expect(field(result.body, 'code')).toBe('validation');
      expect(field(result.body, 'issues', 0, 'path')).toEqual(['slug']);
    }
  });

  it('refuses renaming an event to one, and leaves the rest of the change alone', async () => {
    const owner = await admin();
    const event = await createEvent(owner, 'Quina');
    const renamed = await call(`/events/${event.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { slug: 'condicions' },
    });
    expectStatus(renamed, 400);
    expect(field(renamed.body, 'code')).toBe('validation');
    const named = await call(`/events/${event.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { name: 'Quina Musical', slug: event.slug },
    });
    expectStatus(named, 200);
    expect(field(named.body, 'slug')).toBe(event.slug);
  });
});

describe('GET /events/summaries', () => {
  it('lists every event to a secret key, drafts and closed ones too, never the demo event', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const created = await call('/api-clients', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { name: unique('quina'), allowedOrigins: ['https://quina.example.org'], scopes: [{ kind: 'orders' }] },
    });
    expectStatus(created, 201);
    const server = { authorization: `Bearer ${text(created.body, 'secretKey')}` };
    const undated = await createEvent(owner, 'Assaig sense data');
    const closed = await createEvent(owner, 'Tancada');
    expectStatus(await call(`/events/${closed.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    expectStatus(await call(`/events/${closed.id}/close`, { method: 'POST', headers: owner.auth }), 200);

    const result = await call('/events/summaries', { headers: server });
    expectStatus(result, 200);
    const listed = EventSummaries.parse(result.body).events;
    expect(listed.find((event) => event.id === undated.id)).toMatchObject({
      name: 'Assaig sense data',
      status: 'draft',
    });
    expect(listed.find((event) => event.id === closed.id)).toMatchObject({ status: 'closed' });
    expect(listed.some((event) => event.slug === DEMO_EVENT_SLUG)).toBe(false);

    expectStatus(await call('/events/summaries', { headers: { origin: ORIGIN } }), 403);
  });
});
