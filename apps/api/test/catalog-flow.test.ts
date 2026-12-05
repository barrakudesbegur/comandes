import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import {
  addEntry,
  createCategory,
  createProduct,
  createStation,
  creating,
  eventIdOf,
  person,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, fillOrganization, type Member, text } from './helpers.ts';

/**
 * The catalog flowing into the menus (domain.md › Menu entry › What flows from the catalog): saving a product
 * brings its entry at every event that isn't closed in line with what the catalog owns, keeping the entry's id and
 * everything the event owns.
 */

const ESTRELLA = { one: 'Estrella', other: 'Estrelles' };
const GERRA = { one: 'Gerra', other: 'Gerres' };

/** Every log entry the room has, oldest first, as stored. */
async function storedLog(eventId: string): Promise<unknown[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
    const rows = state.storage.sql.exec('SELECT entries FROM log ORDER BY seq').toArray();
    return rows.flatMap((row) => {
      const entries = row['entries'];
      if (typeof entries !== 'string') return [];
      const parsed: unknown = JSON.parse(entries);
      return Array.isArray(parsed) ? parsed.map((entry: unknown) => entry) : [];
    });
  });
}

/** Every log entry the room has, oldest first: its type, and the id its audit is about. */
async function logEntries(eventId: string): Promise<{ readonly type: string; readonly id?: string }[]> {
  return (await storedLog(eventId)).map((entry) => {
    const audit = field(entry, 'audit');
    const target = audit === undefined ? undefined : field(audit, 'target', 'id');
    return { type: text(entry, 'type'), ...(typeof target === 'string' ? { id: target } : {}) };
  });
}

async function entryOf(owner: Member, eventId: string, entryId: string): Promise<unknown> {
  const result = await call(`/events/${eventId}/menu/entries`, { headers: owner.auth });
  expectStatus(result, 200);
  const items = field(result.body, 'items');
  if (!Array.isArray(items)) throw new Error('No entries');
  const found: unknown = items.find((item) => field(item, 'id') === entryId);
  if (found === undefined) throw new Error(`No entry ${entryId}`);
  return found;
}

async function put(owner: Member, productId: string, json: unknown) {
  const result = await call(`/products/${productId}`, { method: 'PUT', headers: owner.auth, json });
  expectStatus(result, 200);
  return result.body;
}

/** A beer (two sizes) and a combinat (one mixer group), on the menu of a draft, an open and a closed event. */
async function threeEvents() {
  const owner = await person({ admin: true });
  await fillOrganization(owner);
  const categoryId = await createCategory(owner);
  const beerBody = {
    name: 'Cervesa',
    categoryId,
    alcohol: true,
    variants: [
      { name: 'Canya', defaultPriceCents: 250 },
      { name: 'Gerra', defaultPriceCents: 450 },
    ],
    optionGroups: [],
  };
  const beer = await createProduct(owner, beerBody);
  const mixers = [
    { name: 'Tònica', defaultPriceDeltaCents: 0 },
    { name: 'Llimona', defaultPriceDeltaCents: 0 },
  ];
  const combinatBody = {
    name: 'Combinat',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Combinat', defaultPriceCents: 700 }],
    optionGroups: [{ name: 'Amb què?', min: 1, max: 1, options: mixers }],
  };
  const combinat = await createProduct(owner, combinatBody);
  const events = [];
  for (const name of ['Esborrany', 'Oberta', 'Tancada']) {
    const event = await createEvent(owner, name);
    const stationId = await createStation(owner, event.id);
    const beerEntry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const combinatEntry = await addEntry(owner, event.id, { productId: combinat.id, stationId });
    events.push({ id: event.id, stationId, beerEntry: beerEntry.id, combinatEntry: combinatEntry.id });
  }
  const [draft, open, closed] = events;
  if (draft === undefined || open === undefined || closed === undefined) throw new Error('No events');
  for (const event of [open, closed]) {
    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
  }
  expectStatus(await call(`/events/${closed.id}/close`, { method: 'POST', headers: owner.auth }), 200);
  const [canya, gerra] = beer.variantIds;
  const [tonica, llimona] = combinat.optionIds;
  const [combinatVariant] = combinat.variantIds;
  if (canya === undefined || gerra === undefined || tonica === undefined || llimona === undefined) {
    throw new Error('No ids');
  }
  if (combinatVariant === undefined) throw new Error('No variant');
  const combinatGroup = text(combinat.body, 'optionGroups', 0, 'id');
  return {
    owner,
    categoryId,
    draft,
    open,
    closed,
    beer: { id: beer.id, body: beerBody, canya, gerra },
    combinat: { id: combinat.id, body: combinatBody, variant: combinatVariant, group: combinatGroup, tonica, llimona },
  };
}

describe('the catalog flowing into the menus', () => {
  it('brings a saved line name and drawing to the entries, keeping ids, prices and availability', async () => {
    const { owner, draft, open, closed, beer } = await threeEvents();
    // What the open event owns: a price of its own, a price label, and availability.
    const patched = await call(`/events/${open.id}/menu/entries/${open.beerEntry}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: {
        prices: { variants: [{ variantId: beer.canya, priceCents: 300 }] },
        priceLabel: 'Preu de festa',
        availability: { kind: 'limited', remaining: 40 },
        customerVisible: false,
      },
    });
    expectStatus(patched, 200);
    const openBefore = await entryOf(owner, open.id, open.beerEntry);
    const closedBefore = await entryOf(owner, closed.id, closed.beerEntry);
    const openLog = (await logEntries(open.id)).length;
    const closedLog = (await logEntries(closed.id)).length;

    const saved = await put(owner, beer.id, {
      ...beer.body,
      description: 'Ben freda',
      lineName: ESTRELLA,
      illustrationKey: 'product-cervesa.svg',
      variants: [
        { id: beer.canya, name: 'Canya', defaultPriceCents: 260 },
        { id: beer.gerra, name: 'Gerra gran', defaultPriceCents: 450, lineName: GERRA },
      ],
      combinations: [],
    });
    const drawing = field(saved, 'illustration');

    for (const event of [draft, open]) {
      const entry = await entryOf(owner, event.id, event.beerEntry);
      expect(entry).toMatchObject({
        id: event.beerEntry,
        name: 'Cervesa',
        description: 'Ben freda',
        lineName: ESTRELLA,
        illustration: drawing,
        variants: [
          { id: beer.canya, name: 'Canya' },
          { id: beer.gerra, name: 'Gerra gran', lineName: GERRA, priceCents: 450 },
        ],
      });
    }
    // The open event's own: its price (not the catalog's new 260), price label, availability and visibility.
    const openAfter = await entryOf(owner, open.id, open.beerEntry);
    expect(openAfter).toMatchObject({
      priceLabel: 'Preu de festa',
      availability: field(openBefore, 'availability'),
      customerVisible: false,
      stationId: open.stationId,
      variants: [{ priceCents: 300 }, { priceCents: 450 }],
    });
    expect(field(await entryOf(owner, draft.id, draft.beerEntry), 'variants', 0, 'priceCents')).toBe(250);

    // One `menu.entry_updated` for the changed entry, and none for the combinat, which didn't change.
    const added = (await logEntries(open.id)).slice(openLog);
    expect(added).toEqual([{ type: 'menu.entry_updated', id: open.beerEntry }]);

    // The closed event is left as it was.
    expect(await entryOf(owner, closed.id, closed.beerEntry)).toEqual(closedBefore);
    expect((await logEntries(closed.id)).length).toBe(closedLog);

    // The same product again changes nothing anywhere.
    const draftLog = (await logEntries(draft.id)).length;
    const again = (await logEntries(open.id)).length;
    await put(owner, beer.id, {
      ...beer.body,
      description: 'Ben freda',
      lineName: ESTRELLA,
      illustrationKey: 'product-cervesa.svg',
      variants: [
        { id: beer.canya, name: 'Canya', defaultPriceCents: 260 },
        { id: beer.gerra, name: 'Gerra gran', defaultPriceCents: 450, lineName: GERRA },
      ],
      combinations: [],
    });
    expect((await logEntries(open.id)).length).toBe(again);
    expect((await logEntries(draft.id)).length).toBe(draftLog);

    // Taking the line name and description off in the catalog takes them off the entries.
    await put(owner, beer.id, {
      ...beer.body,
      variants: [
        { id: beer.canya, name: 'Canya', defaultPriceCents: 260 },
        { id: beer.gerra, name: 'Gerra', defaultPriceCents: 450 },
      ],
      combinations: [],
    });
    const plain = await entryOf(owner, open.id, open.beerEntry);
    expect(plain).not.toHaveProperty('lineName');
    expect(plain).not.toHaveProperty('description');
    expect(plain).not.toHaveProperty('illustration');
    expect(field(plain, 'variants', 1)).not.toHaveProperty('lineName');
    expect(plain).toMatchObject({ priceLabel: 'Preu de festa', variants: [{ priceCents: 300 }, {}] });
  });

  it('changes the structure fully at a draft event, and only what keeps a cart’s pick valid at an open one', async () => {
    const { owner, draft, open, combinat } = await threeEvents();
    // The open event's own sold-out and price for the mixer that's about to leave the catalog.
    expectStatus(
      await call(`/events/${open.id}/menu/entries/${open.combinatEntry}`, {
        method: 'PATCH',
        headers: owner.auth,
        json: {
          prices: { options: [{ optionId: combinat.tonica, priceDeltaCents: 50 }] },
          soldOutOptionIds: [combinat.llimona],
        },
      }),
      200,
    );
    // Llimona leaves, Cola joins; a second variant joins; a required group and an optional one join; the mixer group
    // goes from exactly one pick to up to two; a combination names Tònica.
    const saved = await put(owner, combinat.id, {
      ...combinat.body,
      variants: [
        { id: combinat.variant, name: 'Combinat', defaultPriceCents: 700 },
        { name: 'Doble', defaultPriceCents: 1000 },
      ],
      optionGroups: [
        {
          id: combinat.group,
          name: 'Refresc',
          min: 0,
          max: 2,
          options: [
            { id: combinat.tonica, name: 'Tònica', defaultPriceDeltaCents: 0 },
            { name: 'Cola', defaultPriceDeltaCents: 20 },
          ],
        },
        { name: 'Alcohol', min: 1, max: 1, options: [{ name: 'Ginebra', defaultPriceDeltaCents: 0 }] },
        { name: 'Gel', min: 0, max: 1, options: [{ name: 'Sense gel', defaultPriceDeltaCents: 0 }] },
      ],
      combinations: [{ optionIds: [combinat.tonica], illustrationKey: 'gintonic.svg' }],
    });
    const doble = text(saved, 'variants', 1, 'id');
    const cola = text(saved, 'optionGroups', 0, 'options', 1, 'id');
    const alcohol = text(saved, 'optionGroups', 1, 'id');
    const gel = text(saved, 'optionGroups', 2, 'id');
    const combination = text(saved, 'combinations', 0, 'id');

    // Draft: the catalog's structure, new things at catalog prices.
    const atDraft = await entryOf(owner, draft.id, draft.combinatEntry);
    expect(atDraft).toMatchObject({
      id: draft.combinatEntry,
      variants: [
        { id: combinat.variant, priceCents: 700 },
        { id: doble, name: 'Doble', priceCents: 1000 },
      ],
      optionGroups: [
        {
          id: combinat.group,
          name: 'Refresc',
          min: 0,
          max: 2,
          options: [
            { id: combinat.tonica, priceDeltaCents: 0 },
            { id: cola, name: 'Cola', priceDeltaCents: 20, soldOut: false },
          ],
        },
        { id: alcohol, min: 1 },
        { id: gel, min: 0 },
      ],
      combinations: [{ id: combination, optionIds: [combinat.tonica] }],
    });
    expect(field(atDraft, 'optionGroups', 0, 'options')).toHaveLength(2);

    // Open: Llimona stays (still sold out by hand), Cola and the second variant join, the group loosens, the optional
    // group joins, and the required one waits.
    const atOpen = await entryOf(owner, open.id, open.combinatEntry);
    expect(atOpen).toMatchObject({
      id: open.combinatEntry,
      variants: [
        { id: combinat.variant, priceCents: 700 },
        { id: doble, priceCents: 1000 },
      ],
      optionGroups: [
        {
          id: combinat.group,
          name: 'Refresc',
          min: 0,
          max: 2,
          options: [
            { id: combinat.tonica, name: 'Tònica', priceDeltaCents: 50 },
            { id: cola, priceDeltaCents: 20 },
            { id: combinat.llimona, name: 'Llimona', soldOut: true },
          ],
        },
        { id: gel },
      ],
      combinations: [{ id: combination }],
    });
    expect(field(atOpen, 'optionGroups')).toHaveLength(2);

    // Tightening back at the open event waits too: the group keeps up to two picks.
    await put(owner, combinat.id, {
      ...combinat.body,
      variants: [
        { id: combinat.variant, name: 'Combinat', defaultPriceCents: 700 },
        { id: doble, name: 'Doble', defaultPriceCents: 1000 },
      ],
      optionGroups: [
        {
          id: combinat.group,
          name: 'Refresc',
          min: 1,
          max: 1,
          options: [
            { id: combinat.tonica, name: 'Tònica', defaultPriceDeltaCents: 0 },
            { id: cola, name: 'Cola', defaultPriceDeltaCents: 20 },
          ],
        },
      ],
      combinations: [],
    });
    expect(await entryOf(owner, open.id, open.combinatEntry)).toMatchObject({
      optionGroups: [{ id: combinat.group, min: 0, max: 2 }, { id: gel }],
      combinations: [],
    });
    expect(await entryOf(owner, draft.id, draft.combinatEntry)).toMatchObject({
      optionGroups: [{ id: combinat.group, min: 1, max: 1 }],
    });
  });

  it('brings a product’s tone to its entries, and takes it off with it', async () => {
    const { owner, draft, open, closed, beer } = await threeEvents();
    const closedBefore = await entryOf(owner, closed.id, closed.beerEntry);
    const variants = [
      { id: beer.canya, name: 'Canya', defaultPriceCents: 250 },
      { id: beer.gerra, name: 'Gerra', defaultPriceCents: 450 },
    ];
    const saved = await put(owner, beer.id, { ...beer.body, tone: 'beer', variants, combinations: [] });
    expect(field(saved, 'tone')).toBe('beer');
    for (const event of [draft, open]) {
      expect(field(await entryOf(owner, event.id, event.beerEntry), 'tone')).toBe('beer');
    }
    expect(await entryOf(owner, closed.id, closed.beerEntry)).toEqual(closedBefore);

    const plain = await put(owner, beer.id, { ...beer.body, variants, combinations: [] });
    expect(plain).not.toHaveProperty('tone');
    expect(await entryOf(owner, open.id, open.beerEntry)).not.toHaveProperty('tone');
  });

  it('renames the menus’ copy of a category at the events that aren’t closed, and sends it live there', async () => {
    const { owner, categoryId, draft, open, closed } = await threeEvents();
    const menuOf = async (eventId: string) => {
      const result = await call(`/events/${eventId}/menu`, { headers: owner.auth });
      expectStatus(result, 200);
      return field(result.body, 'categories');
    };
    const save = async (iconKey: string) => {
      const result = await call(`/categories/${categoryId}`, {
        method: 'PUT',
        headers: creating(owner),
        json: { name: 'Begudes', sortOrder: 0, tone: 'drink', iconKey },
      });
      expectStatus(result, 200);
      return result.body;
    };
    const logLengths = async () =>
      Promise.all([draft, open, closed].map(async (event) => (await storedLog(event.id)).length));
    const closedBefore = await menuOf(closed.id);
    const [draftLog = 0, openLog = 0, closedLog = 0] = await logLengths();

    const renamed = await save('icon-copa.svg');
    const category = { id: categoryId, name: 'Begudes', sortOrder: 0, tone: 'drink', icon: field(renamed, 'icon') };
    const message = { type: 'menu.category_updated', category };
    for (const [event, from] of [
      [draft, draftLog],
      [open, openLog],
    ] as const) {
      expect(await menuOf(event.id)).toEqual([category]);
      // To members, and to customers, who see entries in it; the audit keeps why.
      expect((await storedLog(event.id)).slice(from)).toMatchObject([
        {
          type: 'menu.category_updated',
          members: message,
          public: message,
          audit: { action: 'menu.edit', target: { kind: 'category', id: categoryId }, reason: 'catalog' },
        },
      ]);
    }
    expect(await menuOf(closed.id)).toEqual(closedBefore);

    // The same category again changes nothing and sends nothing; the closed event never hears of it.
    const before = await logLengths();
    await save('icon-copa.svg');
    expect(await logLengths()).toEqual(before);
    expect(before[2]).toBe(closedLog);

    // A new icon for a category customers see no entry in reaches members only.
    for (const entryId of [open.beerEntry, open.combinatEntry]) {
      const hidden = await call(`/events/${open.id}/menu/entries/${entryId}`, {
        method: 'PATCH',
        headers: owner.auth,
        json: { customerVisible: false },
      });
      expectStatus(hidden, 200);
    }
    const hiddenFrom = (await storedLog(open.id)).length;
    const redrawn = await save('icon-cervesa.3f9a1c0b7d22.svg');
    const [sent] = (await storedLog(open.id)).slice(hiddenFrom);
    expect(sent).toMatchObject({
      type: 'menu.category_updated',
      members: { category: { id: categoryId, icon: field(redrawn, 'icon') } },
    });
    expect(sent).not.toHaveProperty('public');
    expect(field(redrawn, 'icon', 'url')).not.toBe(field(renamed, 'icon', 'url'));
  });
});
