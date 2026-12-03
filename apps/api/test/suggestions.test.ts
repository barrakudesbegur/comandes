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
  CUSTOMER_APP,
  eventIdOf,
  lastLogEntries,
  person,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, fillOrganization, text } from './helpers.ts';
import { memberOrder, orderAction, PICKUP } from './order-fixtures.ts';

/**
 * Suggested combinations (domain.md › Menu entry › Suggestions): the room counts tonight's picks in memory and the
 * menu ranks them when it's read, then fills up with the catalog's combinations. Nothing is stored or streamed for
 * them on their own.
 */

const ALCOHOL = ['Ginebra', 'Ron', 'Vodka'] as const;
const MIXERS = ['Coca-Cola', 'Tònica', 'Fanta Llimona', 'Red Bull'] as const;

/** An open event whose Combinat has «Alcohol» and «Amb què?», and two combinations: «Gintònic» and Ron + Coca-Cola. */
async function combinatNight() {
  const owner = await person({ admin: true });
  await fillOrganization(owner);
  const event = await createEvent(owner, 'Quina de prova');
  const stationId = await createStation(owner, event.id);
  const categoryId = await createCategory(owner);
  const product = await createProduct(owner, {
    name: 'Combinat',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Combinat', defaultPriceCents: 500 }],
    optionGroups: [
      { name: 'Alcohol', min: 1, max: 1, options: ALCOHOL.map((name) => ({ name, defaultPriceDeltaCents: 0 })) },
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: MIXERS.map((name) => ({ name, defaultPriceDeltaCents: name === 'Red Bull' ? 100 : 0 })),
      },
    ],
  });
  const [ginebra, ron, vodka, cola, tonica, llimona, redBull] = product.optionIds;
  const variantId = product.variantIds[0];
  if (
    variantId === undefined ||
    ginebra === undefined ||
    ron === undefined ||
    vodka === undefined ||
    cola === undefined ||
    tonica === undefined ||
    llimona === undefined ||
    redBull === undefined
  ) {
    throw new Error('Combinat without its options');
  }
  const groups = field(product.body, 'optionGroups');
  const groupId = (index: number) => text(groups, index, 'id');
  const replaced = await call(`/products/${product.id}`, {
    method: 'PUT',
    headers: owner.auth,
    json: {
      name: 'Combinat',
      categoryId,
      alcohol: true,
      variants: [{ id: variantId, name: 'Combinat', defaultPriceCents: 500 }],
      optionGroups: [
        {
          id: groupId(0),
          name: 'Alcohol',
          min: 1,
          max: 1,
          options: ALCOHOL.map((name, index) => ({
            id: product.optionIds[index],
            name,
            defaultPriceDeltaCents: 0,
          })),
        },
        {
          id: groupId(1),
          name: 'Amb què?',
          min: 1,
          max: 1,
          options: MIXERS.map((name, index) => ({
            id: product.optionIds[ALCOHOL.length + index],
            name,
            defaultPriceDeltaCents: name === 'Red Bull' ? 100 : 0,
          })),
        },
      ],
      combinations: [
        {
          optionIds: [ginebra, tonica],
          illustrationKey: 'combination-combinat-gin-tonica.svg',
          lineName: { one: 'Gintònic', other: 'Gintònics' },
        },
        { optionIds: [ron, cola], illustrationKey: 'option-combinat-coca-cola.svg' },
      ],
    },
  });
  expectStatus(replaced, 200);
  expect(field(replaced.body, 'combinations')).toMatchObject([
    { optionIds: [ginebra, tonica], lineName: { one: 'Gintònic', other: 'Gintònics' } },
    { optionIds: [ron, cola] },
  ]);
  const entry = await addEntry(owner, event.id, { productId: product.id, stationId });
  const open = await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth });
  expectStatus(open, 200);
  const options = { ginebra, ron, vodka, cola, tonica, llimona, redBull };
  return { owner, eventId: event.id, entryId: entry.id, entry: entry.body, variantId, options };
}

type Night = Awaited<ReturnType<typeof combinatNight>>;

function order(night: Night, optionIds: readonly string[], quantity = 1) {
  return memberOrder(night.owner, night.eventId, {
    lines: [{ kind: 'menuEntry', menuEntryId: night.entryId, variantId: night.variantId, optionIds, quantity }],
    handover: PICKUP,
  });
}

async function placed(night: Night, optionIds: readonly string[], quantity = 1): Promise<string> {
  const result = await order(night, optionIds, quantity);
  expectStatus(result, 201);
  return text(result.body, 'order', 'id');
}

/** The entry's suggestion labels, as members and customers read the menu. */
async function labels(night: Night, headers: Record<string, string> = night.owner.auth): Promise<string[]> {
  const menu = await call(`/events/${night.eventId}/menu`, { headers });
  expectStatus(menu, 200);
  const entries = field(menu.body, 'entries');
  if (!Array.isArray(entries)) throw new Error('A menu without entries');
  const entry: unknown = entries.find((candidate) => field(candidate, 'id') === night.entryId);
  const suggestions = field(entry, 'suggestions') ?? [];
  if (!Array.isArray(suggestions)) throw new Error('Suggestions that are not a list');
  return suggestions.map((_, index) => text(suggestions, index, 'label'));
}

/** The type of every entry the event's log holds. */
async function loggedTypes(eventId: string): Promise<string[]> {
  return runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) =>
    state.storage.sql
      .exec('SELECT entries FROM log ORDER BY seq')
      .toArray()
      .flatMap((row) => {
        const entries = row['entries'];
        const parsed: unknown = typeof entries === 'string' ? JSON.parse(entries) : [];
        return Array.isArray(parsed) ? parsed.map((entry: unknown) => String(field(entry, 'type'))) : [];
      }),
  );
}

describe('suggested combinations', () => {
  it('start with the catalog’s combinations, named or named after their picks', async () => {
    const night = await combinatNight();
    const { ginebra, tonica } = night.options;
    expect(field(night.entry, 'combinations', 0, 'lineName', 'one')).toBe('Gintònic');
    expect(field(night.entry, 'suggestions')).toEqual([
      {
        optionIds: [ginebra, tonica],
        label: 'Gintònic',
        illustration: {
          url: expect.stringContaining('combination-combinat-gin-tonica.svg') as unknown,
          mediaType: 'image/svg+xml',
        },
      },
      expect.objectContaining({ label: 'Ron + Coca-Cola' }) as unknown,
    ]);
    expect(await labels(night)).toEqual(['Gintònic', 'Ron + Coca-Cola']);
    expect(await labels(night, CUSTOMER_APP)).toEqual(['Gintònic', 'Ron + Coca-Cola']);
  });

  it('rank tonight’s picks with 3 orders or more first, and forget cancelled ones', async () => {
    const night = await combinatNight();
    const { ron, vodka, llimona, redBull } = night.options;
    const vodkaOrders = [
      await placed(night, [vodka, llimona], 2),
      await placed(night, [llimona, vodka]),
      await placed(night, [vodka, llimona]),
    ];
    // Two big orders aren't enough: a pick needs 3 orders to rank.
    await placed(night, [ron, redBull], 6);
    await placed(night, [ron, redBull], 6);
    expect(await labels(night)).toEqual(['Vodka + Fanta Llimona', 'Gintònic', 'Ron + Coca-Cola']);

    // Placing them sent no menu change: suggestions are worked out when the menu is read.
    expect(await loggedTypes(night.eventId)).not.toContain('menu.entry_updated');

    const cancelled = await orderAction(night.owner, night.eventId, vodkaOrders[1] ?? '', 'cancel', {
      version: 1,
      json: {},
    });
    expectStatus(cancelled, 200);
    expect(await labels(night)).toEqual(['Gintònic', 'Ron + Coca-Cola']);

    await placed(night, [ron, redBull]);
    expect(await labels(night)).toEqual(['Ron + Red Bull', 'Gintònic', 'Ron + Coca-Cola']);
  });

  it('leave out what’s sold out, and come back with it', async () => {
    const night = await combinatNight();
    const { vodka, tonica, redBull } = night.options;
    for (let index = 0; index < 3; index += 1) await placed(night, [vodka, redBull]);
    const soldOut = await call(`/events/${night.eventId}/menu/entries/${night.entryId}`, {
      method: 'PATCH',
      headers: night.owner.auth,
      json: { soldOutOptionIds: [tonica, redBull] },
    });
    expectStatus(soldOut, 200);
    // The change's own answer and its stream message carry the suggestions as they are now.
    expect(field(soldOut.body, 'suggestions')).toEqual([expect.objectContaining({ label: 'Ron + Coca-Cola' })]);
    const entries = await lastLogEntries(night.eventId);
    expect(field(entries.at(-1), 'members', 'entry', 'suggestions')).toEqual([
      expect.objectContaining({ label: 'Ron + Coca-Cola' }),
    ]);

    const back = await call(`/events/${night.eventId}/menu/entries/${night.entryId}`, {
      method: 'PATCH',
      headers: night.owner.auth,
      json: { soldOutOptionIds: [] },
    });
    expectStatus(back, 200);
    expect(await labels(night)).toEqual(['Vodka + Red Bull', 'Gintònic', 'Ron + Coca-Cola']);
  });

  it('are rebuilt from the orders after the room drops its memory', async () => {
    const night = await combinatNight();
    const { ginebra, cola, tonica } = night.options;
    for (let index = 0; index < 3; index += 1) await placed(night, [ginebra, cola]);
    // A refused order rolls its command back, and the room drops every cache with it.
    const refused = await order(night, [ginebra, cola, tonica]);
    expectStatus(refused, 422);
    expect(await labels(night)).toEqual(['Ginebra + Coca-Cola', 'Gintònic', 'Ron + Coca-Cola']);
    await placed(night, [ginebra, tonica]);
    await placed(night, [ginebra, tonica]);
    await placed(night, [ginebra, tonica], 3);
    expect(await labels(night)).toEqual(['Gintònic', 'Ginebra + Coca-Cola', 'Ron + Coca-Cola']);
  });
});
