import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { parseId } from '@comandes/domain';

import { callRoom } from '../src/room/stub.ts';
import {
  addEntry,
  approval,
  createCategory,
  createProduct,
  createStation,
  CUSTOMER_APP,
  eventIdOf,
  lastLogEntries,
  managerCaller,
  person,
  secretKey,
  setPin,
  sharedDevice,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field } from './helpers.ts';

/** An event with a station and two catalog products: a beer (two sizes) and a combinat (with mixers). */
async function menuEvent() {
  const owner = await person({ admin: true });
  const event = await createEvent(owner);
  const categoryId = await createCategory(owner);
  const stationId = await createStation(owner, event.id);
  const beer = await createProduct(owner, {
    name: 'Cervesa',
    categoryId,
    alcohol: true,
    variants: [
      { name: 'Canya', defaultPriceCents: 250 },
      { name: 'Gerra', defaultPriceCents: 450 },
    ],
  });
  const combinat = await createProduct(owner, {
    name: 'Combinat',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Combinat', defaultPriceCents: 700 }],
    optionGroups: [
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { name: 'Tònica', defaultPriceDeltaCents: 0 },
          { name: 'Red Bull', defaultPriceDeltaCents: 100 },
        ],
      },
    ],
  });
  return { owner, event, categoryId, stationId, beer, combinat };
}

function patch(eventId: string, entryId: string, headers: Record<string, string>, json: unknown) {
  return call(`/events/${eventId}/menu/entries/${entryId}`, { method: 'PATCH', headers, json });
}

describe('menu management', () => {
  it('shares versioned layouts only with members and leaves prices and menu order alone', async () => {
    const { owner, event, beer, stationId } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const path = `/events/${event.id}/menu`;
    const key = `${entry.id}:sheet`;
    const put = (rows: unknown, version = 0, id = crypto.randomUUID(), device = 'phone') =>
      call(`${path}/board`, {
        method: 'PUT',
        headers: { ...owner.auth, 'idempotency-key': id },
        json: { device, version, rows },
      });
    const rows = [
      [key, key, null],
      [null, null],
    ];
    const token = crypto.randomUUID();
    const saved = await put(rows, 0, token);
    expectStatus(saved, 200);
    expect(saved.body).toEqual({ version: 1, rows });
    expect((await put(rows, 0, token)).body).toEqual(saved.body);
    expect((await put(null)).body).toMatchObject({ code: 'versionConflict' });
    expectStatus(await put([[key]], 0, crypto.randomUUID(), 'tablet'), 200);
    const member = await call(path, { headers: owner.auth });
    expect(field(member.body, 'boards')).toEqual({ phone: saved.body, tablet: { version: 1, rows: [[key]] } });
    expect(field(member.body, 'entries', 0, 'id')).toEqual(entry.id);
    expect(field(member.body, 'entries', 0, 'variants', 0, 'priceCents')).toBe(250);
    const publicMenu = await call(path, { headers: CUSTOMER_APP });
    expect(publicMenu.body).not.toHaveProperty('boards');
    expect((await put(null, 1)).body).toEqual({ version: 2, rows: null });
  });

  it('adds a product from the catalog with its prices, once', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    expect(entry.body).toMatchObject({
      productId: beer.id,
      stationId,
      name: 'Cervesa',
      alcohol: true,
      vatRate: 10,
      customerVisible: true,
      sortOrder: 1,
      availability: { kind: 'available' },
      variants: [
        { id: beer.variantIds[0], name: 'Canya', priceCents: 250 },
        { id: beer.variantIds[1], name: 'Gerra', priceCents: 450 },
      ],
    });

    const again = await call(`/events/${event.id}/menu/entries`, {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': crypto.randomUUID() },
      json: { productId: beer.id, stationId },
    });
    expectStatus(again, 409);
    expect(field(again.body, 'code')).toBe('conflict');

    const listed = await call(`/events/${event.id}/menu/entries`, { headers: owner.auth });
    expectStatus(listed, 200);
    expect(field(listed.body, 'items', 0, 'id')).toBe(entry.id);

    // Customers see it on the menu, with its category.
    const menu = await call(`/events/${event.id}/menu`, { headers: CUSTOMER_APP });
    expectStatus(menu, 200);
    expect(field(menu.body, 'entries', 0, 'id')).toBe(entry.id);
    expect(field(menu.body, 'categories', 0, 'name')).toBe('Begudes');
  });

  it('starts an entry with its own prices, VAT, visibility and stock when asked', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, {
      productId: beer.id,
      stationId,
      vatRate: 21,
      customerVisible: false,
      availability: { kind: 'limited', remaining: 40 },
      prices: { variants: [{ variantId: beer.variantIds[1], priceCents: 500 }] },
    });
    expect(entry.body).toMatchObject({
      vatRate: 21,
      customerVisible: false,
      availability: { kind: 'limited', remaining: 40 },
      variants: [{ priceCents: 250 }, { priceCents: 500 }],
    });
    const menu = await call(`/events/${event.id}/menu`, { headers: CUSTOMER_APP });
    expect(field(menu.body, 'entries')).toEqual([]);
  });

  it('changes prices with their history, and repeating a change writes nothing', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const body = { prices: { variants: [{ variantId: beer.variantIds[0], priceCents: 300 }] } };
    const changed = await patch(event.id, entry.id, owner.auth, body);
    expectStatus(changed, 200);
    expect(field(changed.body, 'variants', 0, 'priceCents')).toBe(300);

    const history = await call(`/events/${event.id}/menu/entries/${entry.id}/price-history`, { headers: owner.auth });
    expectStatus(history, 200);
    expect(field(history.body, 'items')).toMatchObject([
      {
        menuEntryId: entry.id,
        target: { kind: 'variant', variantId: beer.variantIds[0] },
        beforeCents: 250,
        afterCents: 300,
        by: { kind: 'member', memberId: owner.id },
      },
    ]);

    // The log entry goes to members, the public stream and the menu.entry_updated webhook, with an audit diff.
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({
      type: 'menu.entry_updated',
      members: { type: 'menu.entry_updated', entry: { id: entry.id } },
      public: { type: 'menu.entry_updated', entry: { id: entry.id } },
      webhook: { type: 'menu.entry_updated', data: { entry: { id: entry.id } } },
      audit: { action: 'menu.edit', before: { prices: { [beer.variantIds[0] ?? '']: 250 } } },
    });

    // The same price again: harmless, nothing written.
    const room = eventIdOf(event.id);
    const entryId = parseId('menuEntry', entry.id);
    if (entryId === undefined) throw new Error('Not an entry id');
    const again = await callRoom(
      env,
      room,
      'menu.updateEntry',
      { entryId, patch: body },
      { caller: managerCaller(owner) },
    );
    expect(again.rowsWritten).toBe(0);

    // A new price: the entry, one price change and the log row.
    const next = await callRoom(
      env,
      room,
      'menu.updateEntry',
      { entryId, patch: { prices: { variants: [{ variantId: beer.variantIds[0] ?? '', priceCents: 320 }] } } },
      { caller: managerCaller(owner) },
    );
    expect(next.rowsWritten).toBe(3);
    const longer = await call(`/events/${event.id}/menu/entries/${entry.id}/price-history`, { headers: owner.auth });
    expect(field(longer.body, 'items', 0, 'afterCents')).toBe(320);
    expect(field(longer.body, 'items', 1, 'afterCents')).toBe(300);
  });

  it('sets availability: available, sold out, limited to N, unavailable with a reason', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const cases: [unknown, unknown][] = [
      [
        { kind: 'limited', remaining: 3 },
        { kind: 'limited', remaining: 3 },
      ],
      [
        { kind: 'limited', remaining: 0 },
        { kind: 'soldOut', cause: 'stock' },
      ],
      [{ kind: 'soldOut' }, { kind: 'soldOut', cause: 'manual' }],
      [
        { kind: 'unavailable', reason: 'Durant la quina' },
        { kind: 'unavailable', reason: 'Durant la quina' },
      ],
      [{ kind: 'available' }, { kind: 'available' }],
    ];
    for (const [input, expected] of cases) {
      const result = await patch(event.id, entry.id, owner.auth, { availability: input });
      expectStatus(result, 200);
      expect(field(result.body, 'availability')).toEqual(expected);
    }
    const negative = await patch(event.id, entry.id, owner.auth, { availability: { kind: 'limited', remaining: -1 } });
    expectStatus(negative, 400);
  });

  it('sells options out, and refuses options and variants the entry hasn’t', async () => {
    const { owner, event, stationId, combinat, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: combinat.id, stationId });
    const redBull = combinat.optionIds[1] ?? '';
    const soldOut = await patch(event.id, entry.id, owner.auth, {
      soldOutOptionIds: [redBull],
      prices: { options: [{ optionId: redBull, priceDeltaCents: 150 }] },
    });
    expectStatus(soldOut, 200);
    expect(field(soldOut.body, 'optionGroups', 0, 'options')).toMatchObject([
      { soldOut: false, priceDeltaCents: 0 },
      { soldOut: true, priceDeltaCents: 150 },
    ]);
    const back = await patch(event.id, entry.id, owner.auth, { soldOutOptionIds: [] });
    expect(field(back.body, 'optionGroups', 0, 'options', 1, 'soldOut')).toBe(false);

    const unknownOption = await patch(event.id, entry.id, owner.auth, {
      soldOutOptionIds: ['opt_01kb0000000000000000000000'],
    });
    expectStatus(unknownOption, 422);
    expect(field(unknownOption.body, 'issue')).toBe('unknownOption');
    const unknownVariant = await patch(event.id, entry.id, owner.auth, {
      prices: { variants: [{ variantId: beer.variantIds[0], priceCents: 100 }] },
    });
    expectStatus(unknownVariant, 422);
    expect(field(unknownVariant.body, 'issue')).toBe('unknownVariant');
  });

  it('moves an entry to another station, hides it, reorders it and changes its VAT', async () => {
    const { owner, event, stationId, beer, combinat } = await menuEvent();
    const first = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const second = await addEntry(owner, event.id, { productId: combinat.id, stationId });
    expect(field(second.body, 'sortOrder')).toBe(2);
    const terrace = await createStation(owner, event.id, 'Terrassa');

    const moved = await patch(event.id, first.id, owner.auth, {
      stationId: terrace,
      customerVisible: false,
      sortOrder: 5,
      vatRate: 21,
      allowNotes: true,
    });
    expectStatus(moved, 200);
    expect(moved.body).toMatchObject({
      stationId: terrace,
      customerVisible: false,
      sortOrder: 5,
      vatRate: 21,
      allowNotes: true,
    });
    // Hidden from customers: the public stream gets its removal.
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({ public: { type: 'menu.entry_removed', menuEntryId: first.id } });

    const listed = await call(`/events/${event.id}/menu/entries`, { headers: owner.auth });
    expect(field(listed.body, 'items', 0, 'id')).toBe(second.id);
    expect(field(listed.body, 'items', 1, 'id')).toBe(first.id);

    const noStation = await patch(event.id, first.id, owner.auth, { stationId: 'sta_01kb0000000000000000000000' });
    expectStatus(noStation, 400);
  });

  it('takes an entry off the menu, keeping its price history', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    await patch(event.id, entry.id, owner.auth, {
      prices: { variants: [{ variantId: beer.variantIds[0], priceCents: 300 }] },
    });
    const removed = await call(`/events/${event.id}/menu/entries/${entry.id}`, {
      method: 'DELETE',
      headers: owner.auth,
    });
    expectStatus(removed, 204);
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({
      type: 'menu.entry_removed',
      members: { type: 'menu.entry_removed', menuEntryId: entry.id },
      public: { type: 'menu.entry_removed', menuEntryId: entry.id },
    });
    const listed = await call(`/events/${event.id}/menu/entries`, { headers: owner.auth });
    expect(field(listed.body, 'items')).toEqual([]);
    const history = await call(`/events/${event.id}/menu/entries/${entry.id}/price-history`, { headers: owner.auth });
    expect(field(history.body, 'items', 0, 'afterCents')).toBe(300);
    const again = await call(`/events/${event.id}/menu/entries/${entry.id}`, { method: 'DELETE', headers: owner.auth });
    expectStatus(again, 404);
  });
});

describe('who may change the menu', () => {
  it('needs a manager: other members get approvalRequired, and may still read it', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const someone = await person();
    const refused = await patch(event.id, entry.id, someone.auth, { availability: { kind: 'soldOut' } });
    expectStatus(refused, 403);
    expect(field(refused.body, 'code')).toBe('approvalRequired');
    expect(field(refused.body, 'action')).toBe('menu.edit');
    const create = await call(`/events/${event.id}/menu/entries`, {
      method: 'POST',
      headers: { ...someone.auth, 'idempotency-key': crypto.randomUUID() },
      json: { productId: beer.id, stationId },
    });
    expectStatus(create, 403);
    const history = await call(`/events/${event.id}/menu/entries/${entry.id}/price-history`, { headers: someone.auth });
    expectStatus(history, 403);
    const listed = await call(`/events/${event.id}/menu/entries`, { headers: someone.auth });
    expectStatus(listed, 200);
  });

  it('on a shared device, takes a manager’s PIN approval for that entry, once', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const entry = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const pin = await setPin(owner);
    const device = await sharedDevice(owner, event.id, stationId);
    const someone = await person();
    const acting = { ...device, 'comandes-acting-member': someone.id };
    const json = { availability: { kind: 'soldOut' } };
    const refused = await patch(event.id, entry.id, acting, json);
    expect(field(refused.body, 'code')).toBe('approvalRequired');

    const token = await approval(acting, {
      memberId: owner.id,
      pin,
      action: 'menu.edit',
      eventId: event.id,
      targetId: entry.id,
    });
    const approved = await patch(event.id, entry.id, { ...acting, 'comandes-approval': token }, json);
    expectStatus(approved, 200);
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({ actor: { kind: 'member', memberId: someone.id, approverId: owner.id } });

    // One use: the same approval again is refused.
    const reused = await patch(
      event.id,
      entry.id,
      { ...acting, 'comandes-approval': token },
      { availability: { kind: 'available' } },
    );
    expect(field(reused.body, 'code')).toBe('approvalRequired');
  });
});

describe('a secret key (quina’s cloud)', () => {
  it('sets the scoped products’ prices and availability with absolute values, and nothing else', async () => {
    const { owner, event, stationId, beer, combinat } = await menuEvent();
    const card = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const other = await addEntry(owner, event.id, { productId: combinat.id, stationId });
    const quina = await secretKey(owner, [
      { kind: 'menuEntries', productIds: [beer.id], fields: ['prices', 'availability'] },
    ]);

    // quina's round: the card entry is not on sale while the round is played, at a new price.
    const body = {
      prices: { variants: [{ variantId: beer.variantIds[0], priceCents: 200 }] },
      availability: { kind: 'unavailable', reason: 'Durant la quina' },
    };
    const set = await patch(event.id, card.id, quina.auth, body);
    expectStatus(set, 200);
    expect(set.body).toMatchObject({
      availability: { kind: 'unavailable', reason: 'Durant la quina' },
      variants: [{ priceCents: 200 }, { priceCents: 450 }],
    });
    const history = await call(`/events/${event.id}/menu/entries/${card.id}/price-history`, { headers: owner.auth });
    expect(field(history.body, 'items', 0, 'by')).toEqual({ kind: 'apiClient', apiClientId: quina.clientId });
    const [logged] = await lastLogEntries(event.id);
    expect(logged).toMatchObject({
      actor: { kind: 'apiClient', apiClientId: quina.clientId },
      webhook: { type: 'menu.entry_updated' },
    });

    // Sending the same again is harmless: same entry, no new price change.
    const again = await patch(event.id, card.id, quina.auth, body);
    expectStatus(again, 200);
    expect(field(again.body, 'updatedAt')).toBe(field(set.body, 'updatedAt'));
    const same = await call(`/events/${event.id}/menu/entries/${card.id}/price-history`, { headers: owner.auth });
    expect(field(same.body, 'items')).toHaveLength(1);

    // Outside its scopes: another product, a field it wasn't given, a field no key may change.
    const otherProduct = await patch(event.id, other.id, quina.auth, { availability: { kind: 'available' } });
    expectStatus(otherProduct, 403);
    const soldOutOptions = await patch(event.id, card.id, quina.auth, { soldOutOptionIds: [] });
    expectStatus(soldOutOptions, 403);
    const visibility = await patch(event.id, card.id, quina.auth, { customerVisible: false });
    expectStatus(visibility, 403);
    expect(field(visibility.body, 'code')).toBe('forbidden');

    // A key can't add or remove entries.
    const remove = await call(`/events/${event.id}/menu/entries/${card.id}`, { method: 'DELETE', headers: quina.auth });
    expectStatus(remove, 403);
  });

  it('is limited to the events its scope names', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const card = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const elsewhere = await createEvent(owner);
    const key = await secretKey(owner, [
      { kind: 'menuEntries', productIds: [beer.id], fields: ['availability'], eventIds: [elsewhere.id] },
    ]);
    const refused = await patch(event.id, card.id, key.auth, { availability: { kind: 'soldOut' } });
    expectStatus(refused, 403);
    expect(field(refused.body, 'code')).toBe('forbidden');
  });

  it('writes the entry, one price change and the log row for quina’s PATCH', async () => {
    const { owner, event, stationId, beer } = await menuEvent();
    const card = await addEntry(owner, event.id, { productId: beer.id, stationId });
    const entryId = parseId('menuEntry', card.id);
    const productId = parseId('product', beer.id);
    const apiClientId = parseId('apiClient', 'cli_01kb0000000000000000000000');
    if (entryId === undefined || productId === undefined || apiClientId === undefined) throw new Error('Bad ids');
    const caller = {
      kind: 'secret' as const,
      apiClientId,
      scopes: [
        { kind: 'menuEntries' as const, productIds: [productId], fields: ['prices' as const, 'availability' as const] },
      ],
    };
    const input = {
      entryId,
      patch: {
        prices: { variants: [{ variantId: beer.variantIds[0] ?? '', priceCents: 200 }] },
        availability: { kind: 'unavailable' as const, reason: 'Durant la quina' },
      },
    };
    const first = await callRoom(env, eventIdOf(event.id), 'menu.updateEntry', input, { caller });
    expect(first.rowsWritten).toBe(3);
    const repeat = await callRoom(env, eventIdOf(event.id), 'menu.updateEntry', input, { caller });
    expect(repeat.rowsWritten).toBe(0);
    const availabilityOnly = await callRoom(
      env,
      eventIdOf(event.id),
      'menu.updateEntry',
      { entryId, patch: { availability: { kind: 'available' as const } } },
      { caller },
    );
    expect(availabilityOnly.rowsWritten).toBe(2);
  });
});
