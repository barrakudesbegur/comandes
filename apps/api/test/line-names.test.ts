import { runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import type { EventRoom } from '../src/room/event-room.ts';
import { roomFor } from '../src/room/stub.ts';
import { addEntry, createCategory, creating, eventIdOf } from './event-fixtures.ts';
import { call, expectStatus, field, text } from './helpers.ts';
import { fakeStripe, getOrder, line, memberOrder, openNight, pay, TO_TABLE } from './order-fixtures.ts';

/**
 * Line names (ADR 0011): set in the catalog, copied into menu entries, resolved and kept on each line at placing,
 * given to lines placed before them when read, and on the pay page. The seed's line names: seed.test.ts.
 */

const GINEBRA = { one: 'Combinat de ginebra', other: 'Combinats de ginebra' };
const GINTONIC = { one: 'Gintònic', other: 'Gintònics' };

function ids(value: unknown, ...path: (string | number)[]): string[] {
  const list = field(value, ...path);
  if (!Array.isArray(list)) throw new Error(`${path.join('.')} is not a list`);
  return list.map((_, index) => text(list, index, 'id'));
}

describe('line names', () => {
  it('flow from the catalog to the menu, and each line keeps the one it was placed with', async () => {
    const night = await openNight();
    const { owner, eventId, stationId } = night;
    const categoryId = await createCategory(owner, 'Combinats');
    const body = {
      name: 'Combinat',
      categoryId,
      alcohol: true,
      lineName: { one: ' Combinat ', other: 'Combinats' },
      variants: [{ name: 'Combinat', defaultPriceCents: 500 }],
      optionGroups: [
        {
          name: 'Alcohol',
          min: 1,
          max: 1,
          options: [
            { name: 'Ginebra', defaultPriceDeltaCents: 0, lineName: GINEBRA },
            { name: 'Vodka', defaultPriceDeltaCents: 0 },
          ],
        },
        {
          name: 'Amb què?',
          min: 1,
          max: 1,
          options: [
            { name: 'Tònica', defaultPriceDeltaCents: 0 },
            { name: 'Fanta Taronja', defaultPriceDeltaCents: 0 },
          ],
        },
      ],
      combinations: [],
    };
    const made = await call('/products', { method: 'POST', headers: creating(owner), json: body });
    expectStatus(made, 201);
    // Trimmed, like every name.
    expect(field(made.body, 'lineName')).toEqual({ one: 'Combinat', other: 'Combinats' });
    const productId = text(made.body, 'id');
    const [variantId] = ids(made.body, 'variants');
    const [ginebra, vodka] = ids(made.body, 'optionGroups', 0, 'options');
    const [tonica, taronja] = ids(made.body, 'optionGroups', 1, 'options');
    if (variantId === undefined || ginebra === undefined || vodka === undefined) throw new Error('No ids');
    if (tonica === undefined || taronja === undefined) throw new Error('No mixers');

    // A combination names the gin and tonic; an empty name is refused.
    const withIds = {
      ...body,
      variants: [{ ...body.variants[0], id: variantId }],
      optionGroups: [
        {
          ...body.optionGroups[0],
          options: [
            { ...body.optionGroups[0]?.options[0], id: ginebra },
            { ...body.optionGroups[0]?.options[1], id: vodka },
          ],
        },
        {
          ...body.optionGroups[1],
          options: [
            { ...body.optionGroups[1]?.options[0], id: tonica },
            { ...body.optionGroups[1]?.options[1], id: taronja },
          ],
        },
      ],
    };
    const empty = await call(`/products/${productId}`, {
      method: 'PUT',
      headers: owner.auth,
      json: {
        ...withIds,
        combinations: [
          { optionIds: [ginebra, tonica], illustrationKey: 'gintonic.svg', lineName: { one: ' ', other: 'x' } },
        ],
      },
    });
    expectStatus(empty, 400);
    const saved = await call(`/products/${productId}`, {
      method: 'PUT',
      headers: owner.auth,
      json: {
        ...withIds,
        combinations: [{ optionIds: [ginebra, tonica], illustrationKey: 'gintonic.svg', lineName: GINTONIC }],
      },
    });
    expectStatus(saved, 200);
    expect(field(saved.body, 'combinations', 0, 'lineName')).toEqual(GINTONIC);
    expect(field(saved.body, 'optionGroups', 0, 'options', 0, 'lineName')).toEqual(GINEBRA);
    expect(field(saved.body, 'optionGroups', 0, 'options', 1)).not.toHaveProperty('lineName');

    // The menu entry copies them, and its suggestion is labelled with the singular.
    const entry = await addEntry(owner, eventId, { productId, stationId });
    expect(entry.body).toMatchObject({
      lineName: { one: 'Combinat', other: 'Combinats' },
      optionGroups: [{ options: [{ lineName: GINEBRA }, {}] }, {}],
      combinations: [{ lineName: GINTONIC }],
    });
    expect(field(entry.body, 'combinations', 0)).not.toHaveProperty('name');
    const menu = await call(`/events/${eventId}/menu`, { headers: owner.auth });
    const entries = field(menu.body, 'entries');
    if (!Array.isArray(entries)) throw new Error('No entries');
    const shown: unknown = entries.find((candidate) => field(candidate, 'id') === entry.id);
    expect(field(shown, 'suggestions', 0, 'label')).toBe('Gintònic');

    // At placing: the combination, then the option (with the mixer it doesn't say), then the product.
    const item = { id: entry.id, variantIds: [variantId], optionIds: [] };
    const placed = await memberOrder(owner, eventId, {
      lines: [
        line(item, 2, { optionIds: [tonica, ginebra] }),
        line(item, 1, { optionIds: [ginebra, taronja] }),
        line(item, 3, { optionIds: [vodka, taronja] }),
        line(night.cervesa, 2),
      ],
      handover: TO_TABLE,
    });
    expectStatus(placed, 201);
    const expected = [
      { lineName: GINTONIC, otherPicks: [] },
      { lineName: GINEBRA, otherPicks: ['Fanta Taronja'] },
      { lineName: { one: 'Combinat', other: 'Combinats' }, otherPicks: ['Vodka', 'Fanta Taronja'] },
      { lineName: { one: 'Cervesa', other: 'Cervesa' }, otherPicks: [] },
    ];
    expect(field(placed.body, 'order', 'lines')).toMatchObject(expected);

    // Renaming in the catalog changes no order.
    const renamed = await call(`/products/${productId}`, {
      method: 'PUT',
      headers: owner.auth,
      json: { ...withIds, lineName: { one: 'Cubata', other: 'Cubates' }, combinations: [] },
    });
    expectStatus(renamed, 200);
    const orderId = text(placed.body, 'order', 'id');
    expect(field(await getOrder(owner, eventId, orderId), 'lines')).toMatchObject(expected);
  });

  it('are on the pay page', async () => {
    fakeStripe();
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, { lines: [line(night.aigua, 2)], handover: TO_TABLE });
    const orderId = text(placed.body, 'order', 'id');
    await pay(owner, eventId, orderId, { method: 'cash', amountCents: 100 });
    const link = await call(`/events/${eventId}/orders/${orderId}/pay-link`, { method: 'POST', headers: owner.auth });
    expectStatus(link, 201);
    const shown = await call(`/events/${eventId}/pay/${text(link.body, 'payToken')}`);
    expectStatus(shown, 200);
    expect(shown.body).toMatchObject({
      lines: [{ name: 'Aigua', lineName: { one: 'Aigua', other: 'Aigua' }, otherPicks: [], quantity: 2 }],
    });
  });

  it('are given to lines placed before them, from their names, when read', async () => {
    const night = await openNight();
    const { owner, eventId } = night;
    const placed = await memberOrder(owner, eventId, {
      lines: [
        line(night.pizza, 1, { variantId: night.pizza.variantIds[1] }),
        line(night.combinat, 1, { optionIds: [night.combinat.optionIds[1]] }),
      ],
      handover: TO_TABLE,
    });
    expectStatus(placed, 201);
    const orderId = text(placed.body, 'order', 'id');
    // Rewrite its row as the room stored it before line names.
    await runInDurableObject(roomFor(env, eventIdOf(eventId)), (_room: EventRoom, state) => {
      const raw = state.storage.sql.exec('SELECT doc FROM orders WHERE id = ?', orderId).one()['doc'];
      if (typeof raw !== 'string') throw new Error('doc');
      const doc: unknown = JSON.parse(raw);
      if (typeof doc !== 'object' || doc === null || !('lines' in doc) || !Array.isArray(doc.lines)) {
        throw new Error('doc');
      }
      const lines: unknown[] = doc.lines;
      const legacy = {
        ...doc,
        lines: lines.map((stored) => {
          if (typeof stored !== 'object' || stored === null) throw new Error('line');
          const { lineName: _lineName, otherPicks: _otherPicks, ...rest } = stored as Record<string, unknown>; // An object, just checked.
          return rest;
        }),
      };
      state.storage.sql.exec('UPDATE orders SET doc = ? WHERE id = ?', JSON.stringify(legacy), orderId);
    });
    // A refused command rolls back, so the room reads its rows again.
    const refused = await call(`/events/${eventId}/orders/${orderId}/hand-over`, {
      method: 'POST',
      headers: owner.auth,
      json: { lineIds: ['lin_01aaaaaaaaaaaaaaaaaaaaaaaa'] },
    });
    expect(refused.status).toBeGreaterThanOrEqual(400);

    const read = await getOrder(owner, eventId, orderId);
    expect(field(read, 'lines')).toMatchObject([
      { productName: 'Pizza', lineName: { one: 'Pizza', other: 'Pizza' }, otherPicks: ['Pernil'] },
      { productName: 'Combinat', lineName: { one: 'Combinat', other: 'Combinat' }, otherPicks: ['Red Bull'] },
    ]);
  });

  it('take a combination’s name from before them, with no plural of its own (migration 0007)', async () => {
    const migration = env.TEST_MIGRATIONS.find((candidate) => candidate.name.startsWith('0007_'));
    if (migration === undefined) throw new Error('No migration 0007');
    const night = await openNight();
    const categoryId = await createCategory(night.owner, 'Xarrups');
    const made = await call('/products', {
      method: 'POST',
      headers: creating(night.owner),
      json: {
        name: 'Xarrup',
        categoryId,
        alcohol: true,
        variants: [{ name: 'Xarrup', defaultPriceCents: 200 }],
        optionGroups: [{ name: 'Què?', min: 1, max: 1, options: [{ name: 'Rom', defaultPriceDeltaCents: 0 }] }],
        combinations: [],
      },
    });
    expectStatus(made, 201);
    const productId = text(made.body, 'id');
    const [rom] = ids(made.body, 'optionGroups', 0, 'options');
    if (rom === undefined) throw new Error('No option');
    // Two combinations as 0006 stored them: one named, one not.
    const insert = env.DB.prepare(
      `INSERT INTO combinations (id, product_id, variant_id, option_ids, illustration_key, illustration_media_type, name, sort_order)
       VALUES (?, ?, NULL, ?, 'xarrup-rom.svg', 'image/svg+xml', ?, ?)`,
    );
    await env.DB.batch([
      insert.bind('cmb_01jfaaaaaaaaaaaaaaaaaaaaaa', productId, JSON.stringify([rom]), 'Xarrup de rom', 0),
      insert.bind('cmb_01jfbbbbbbbbbbbbbbbbbbbbbb', productId, JSON.stringify([rom]), null, 1),
    ]);
    // The migration's own statements, run again over them (the rest of it is already applied).
    for (const query of migration.queries.filter((sql) => /\bUPDATE combinations\b/u.test(sql))) {
      await env.DB.prepare(query).run();
    }
    const product = await call(`/products/${productId}`, { headers: night.owner.auth });
    expectStatus(product, 200);
    expect(field(product.body, 'combinations', 0, 'lineName')).toEqual({
      one: 'Xarrup de rom',
      other: 'Xarrup de rom',
    });
    expect(field(product.body, 'combinations', 1)).not.toHaveProperty('lineName');
  });
});
