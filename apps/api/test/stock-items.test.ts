import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { callRoom } from '../src/room/stub.ts';
import {
  addEntry,
  createCategory,
  createProduct,
  creating,
  CUSTOMER_APP,
  eventIdOf,
  lastLogEntries,
  managerCaller,
  person,
  secretKey,
  sharedDevice,
} from './event-fixtures.ts';
import { call, type Call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import {
  expectProblem,
  list,
  memberOrder,
  type Night,
  openNight,
  orderAction,
  PICKUP,
  version,
} from './order-fixtures.ts';

/**
 * Stock items (domain.md › Stock items): one count shared by every variant and option linked to it. The Nestea can
 * is sold as Refresc · Nestea and as the Nestea in a Combinat; both take from one count, atomically with the order.
 */

interface Drinks {
  readonly night: Night;
  readonly refresc: { readonly id: string; readonly cocaCola: string; readonly nestea: string };
  readonly combinat: {
    readonly id: string;
    readonly variantId: string;
    readonly tonica: string;
    readonly nestea: string;
  };
}

async function drinks(): Promise<Drinks> {
  const night = await openNight();
  const { owner, eventId, stationId } = night;
  const categoryId = await createCategory(owner, 'Refrescs');
  const refrescProduct = await createProduct(owner, {
    name: 'Refresc',
    categoryId,
    variants: [
      { name: 'Coca-Cola', defaultPriceCents: 250 },
      { name: 'Nestea', defaultPriceCents: 250 },
    ],
  });
  const combinatProduct = await createProduct(owner, {
    name: 'Combinat de la casa',
    categoryId,
    alcohol: true,
    variants: [{ name: 'Got', defaultPriceCents: 700 }],
    optionGroups: [
      {
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { name: 'Tònica', defaultPriceDeltaCents: 0 },
          { name: 'Nestea', defaultPriceDeltaCents: 0 },
        ],
      },
    ],
  });
  const refresc = await addEntry(owner, eventId, { productId: refrescProduct.id, stationId });
  const combinat = await addEntry(owner, eventId, { productId: combinatProduct.id, stationId });
  const [cocaCola, nestea] = refrescProduct.variantIds;
  const [variantId] = combinatProduct.variantIds;
  const [tonica, withNestea] = combinatProduct.optionIds;
  if (cocaCola === undefined || nestea === undefined || variantId === undefined) throw new Error('No variants');
  if (tonica === undefined || withNestea === undefined) throw new Error('No options');
  return {
    night,
    refresc: { id: refresc.id, cocaCola, nestea },
    combinat: { id: combinat.id, variantId, tonica, nestea: withNestea },
  };
}

function createItem(d: Drinks, json: Record<string, unknown>): Promise<Call> {
  return call(`/events/${d.night.eventId}/stock-items`, { method: 'POST', headers: creating(d.night.owner), json });
}

/** Makes «Nestea» with `count` and links Refresc · Nestea and Combinat · Nestea to it. */
async function nesteaItem(d: Drinks, count: number): Promise<string> {
  const created = await createItem(d, { name: 'Nestea', remaining: count });
  expectStatus(created, 201);
  const stockItemId = text(created.body, 'id');
  const link = async (entryId: string, json: Record<string, unknown>) => {
    const result = await call(`/events/${d.night.eventId}/menu/entries/${entryId}`, {
      method: 'PATCH',
      headers: d.night.owner.auth,
      json: { stockLinks: json },
    });
    expectStatus(result, 200);
    return result;
  };
  await link(d.refresc.id, { variants: [{ variantId: d.refresc.nestea, stockItemId }] });
  await link(d.combinat.id, { options: [{ optionId: d.combinat.nestea, stockItemId, quantity: 1 }] });
  return stockItemId;
}

const refrescLine = (d: Drinks, quantity = 1) => ({
  kind: 'menuEntry',
  menuEntryId: d.refresc.id,
  variantId: d.refresc.nestea,
  optionIds: [],
  quantity,
});

const combinatLine = (d: Drinks, optionId = d.combinat.nestea, quantity = 1) => ({
  kind: 'menuEntry',
  menuEntryId: d.combinat.id,
  variantId: d.combinat.variantId,
  optionIds: [optionId],
  quantity,
});

async function itemOf(d: Drinks, stockItemId: string): Promise<unknown> {
  const result = await call(`/events/${d.night.eventId}/stock-items`, { headers: d.night.owner.auth });
  expectStatus(result, 200);
  return list(field(result.body, 'items')).find((item) => field(item, 'id') === stockItemId);
}

async function publicMenu(d: Drinks) {
  const result = await call(`/events/${d.night.eventId}/menu`, { headers: CUSTOMER_APP });
  expectStatus(result, 200);
  const entries = list(field(result.body, 'entries'));
  const entry = (id: string) => entries.find((candidate) => field(candidate, 'id') === id);
  const refresc = entry(d.refresc.id);
  const combinat = entry(d.combinat.id);
  return {
    nesteaVariant: list(field(refresc, 'variants')).find((variant) => field(variant, 'id') === d.refresc.nestea),
    nesteaOption: list(field(combinat, 'optionGroups', 0, 'options')).find(
      (option) => field(option, 'id') === d.combinat.nestea,
    ),
  };
}

describe('stock items', () => {
  it('share one count between a Refresc variant and a Combinat option, and sell both out at 0', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 2);
    expect(await itemOf(d, stockItemId)).toMatchObject({ name: 'Nestea', remaining: 2, initial: 2, version: 1 });
    expect(await publicMenu(d)).toMatchObject({
      nesteaVariant: { soldOut: false, remaining: 2, stockLink: { stockItemId, quantity: 1 } },
      nesteaOption: { soldOut: false, remaining: 2 },
    });

    const first = await memberOrder(d.night.owner, d.night.eventId, { lines: [refrescLine(d)], handover: PICKUP });
    expectStatus(first, 201);
    // The line's stock items are the room's own bookkeeping: never shown.
    expect(field(first.body, 'order', 'lines', 0)).not.toHaveProperty('stockItems');
    const second = await memberOrder(d.night.owner, d.night.eventId, { lines: [combinatLine(d)], handover: PICKUP });
    expectStatus(second, 201);
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 0, version: 3 });
    expect(await publicMenu(d)).toMatchObject({
      nesteaVariant: { soldOut: true, remaining: 0 },
      nesteaOption: { soldOut: true, soldOutCause: 'stock', remaining: 0 },
    });

    const third = await memberOrder(d.night.owner, d.night.eventId, { lines: [refrescLine(d)], handover: PICKUP });
    expectProblem(third, 409, 'soldOut');
    expect(third.body).toMatchObject({ variantId: d.refresc.nestea, stockItemId, remaining: 0, requested: 1 });
    const fourth = await memberOrder(d.night.owner, d.night.eventId, { lines: [combinatLine(d)], handover: PICKUP });
    expectProblem(fourth, 409, 'optionSoldOut');
    expect(fourth.body).toMatchObject({ optionId: d.combinat.nestea, stockItemId, remaining: 0, requested: 1 });
    // A Combinat with another mixer still sells.
    const tonica = await memberOrder(d.night.owner, d.night.eventId, {
      lines: [combinatLine(d, d.combinat.tonica)],
      handover: PICKUP,
    });
    expectStatus(tonica, 201);
  });

  it('give back what the order took when it’s cancelled, or a line is removed', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 3);
    const order = await memberOrder(d.night.owner, d.night.eventId, {
      lines: [refrescLine(d, 2), combinatLine(d)],
      handover: PICKUP,
    });
    expectStatus(order, 201);
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 0 });
    const orderId = text(order.body, 'order', 'id');
    const lineId = text(order.body, 'order', 'lines', 1, 'id');

    // The link changes meanwhile: what goes back is what the line took, not what the menu says now.
    const unlink = await call(`/events/${d.night.eventId}/menu/entries/${d.combinat.id}`, {
      method: 'PATCH',
      headers: d.night.owner.auth,
      json: { stockLinks: { options: [{ optionId: d.combinat.nestea, stockItemId: null }] } },
    });
    expectStatus(unlink, 200);
    const removed = await orderAction(d.night.owner, d.night.eventId, orderId, `lines/${lineId}/remove`, {
      version: version(field(order.body, 'order')),
      json: { reason: 'other' },
    });
    expectStatus(removed, 200);
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 1 });
    const cancelled = await orderAction(d.night.owner, d.night.eventId, orderId, 'cancel', {
      version: version(field(removed.body, 'order')),
    });
    expectStatus(cancelled, 200);
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 3 });
    expect(await publicMenu(d)).toMatchObject({ nesteaVariant: { soldOut: false, remaining: 3 } });
  });

  it('sell the last Nestea once when a Refresc and a Combinat race for it', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 1);
    const [viaRefresc, viaCombinat] = await Promise.all([
      memberOrder(d.night.owner, d.night.eventId, { lines: [refrescLine(d)], handover: PICKUP }),
      memberOrder(d.night.owner, d.night.eventId, { lines: [combinatLine(d)], handover: PICKUP }),
    ]);
    const statuses = [viaRefresc.status, viaCombinat.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 409]);
    const refused = viaRefresc.status === 409 ? viaRefresc : viaCombinat;
    expect(['soldOut', 'optionSoldOut']).toContain(field(refused.body, 'code'));
    expect(refused.body).toMatchObject({ stockItemId, remaining: 0 });
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 0 });
  });

  it('write one row per item an order takes from, and tell customers only when what they see changes', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 8);
    const room = eventIdOf(d.night.eventId);
    const caller = managerCaller(await person());
    const order = (lines: unknown[]) =>
      callRoom(env, room, 'orders.create', { lines, handover: PICKUP }, { caller, idempotencyKey: idempotencyKey() });

    const plain = await order([{ ...refrescLine(d), variantId: d.refresc.cocaCola }]);
    const twoLines = await order([refrescLine(d), combinatLine(d)]);
    // The order, the log and the Idempotency-Key, plus the one item both lines took from.
    expect(twoLines.rowsWritten).toBe(plain.rowsWritten + 1);
    expect(await itemOf(d, stockItemId)).toMatchObject({ remaining: 6 });
    let types = (await lastLogEntries(d.night.eventId)).map((entry) => field(entry, 'type'));
    expect(types).toContain('stock_item.updated');
    expect(types).not.toContain('menu.entry_updated'); // 6 left: nothing shown changed.

    await order([refrescLine(d)]); // 5 left: «Queden 5» shows on both.
    types = (await lastLogEntries(d.night.eventId)).map((entry) => field(entry, 'type'));
    expect(types.filter((type) => type === 'menu.entry_updated')).toHaveLength(2);
  });

  it('take a count by hand: absolute with If-Match, ± once per Idempotency-Key, never below 0', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 5);
    const path = `/events/${d.night.eventId}/stock-items/${stockItemId}`;
    const stale = await call(path, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"9"' },
      json: { remaining: 24 },
    });
    expectProblem(stale, 412, 'versionConflict');
    const missing = await call(path, { method: 'PATCH', headers: d.night.owner.auth, json: { remaining: 24 } });
    expectProblem(missing, 428, 'preconditionRequired');
    const set = await call(path, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"1"' },
      json: { remaining: 24, name: 'Nestea (llauna)' },
    });
    expectStatus(set, 200);
    expect(set.body).toMatchObject({ name: 'Nestea (llauna)', remaining: 24, initial: 5, version: 2 });

    const key = idempotencyKey();
    const adjust = (delta: number, headers: Record<string, string> = {}) =>
      call(`${path}/adjust`, {
        method: 'POST',
        headers: { ...d.night.owner.auth, 'idempotency-key': key, ...headers },
        json: { delta },
      });
    expectStatus(await adjust(-1), 200);
    const replay = await adjust(-1);
    expectStatus(replay, 200);
    expect(replay.body).toMatchObject({ remaining: 23, version: 3 });
    const clamped = await call(`${path}/adjust`, {
      method: 'POST',
      headers: { ...d.night.owner.auth, 'idempotency-key': idempotencyKey(), 'if-match': '"3"' },
      json: { delta: -100 },
    });
    expect(clamped.body).toMatchObject({ remaining: 0, version: 4 });
    expect(await publicMenu(d)).toMatchObject({ nesteaVariant: { soldOut: true } });

    const uncounted = await call(path, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"4"' },
      json: { remaining: null },
    });
    expectStatus(uncounted, 200);
    expect(uncounted.body).not.toHaveProperty('remaining');
    expect(await publicMenu(d)).toMatchObject({ nesteaVariant: { stockLink: { stockItemId } } });
    expect((await publicMenu(d)).nesteaVariant).not.toHaveProperty('soldOut');
    const notCounted = await call(`${path}/adjust`, {
      method: 'POST',
      headers: { ...d.night.owner.auth, 'idempotency-key': idempotencyKey() },
      json: { delta: 1 },
    });
    expectProblem(notCounted, 409, 'conflict');
  });

  it('are made with what takes from them, in one change', async () => {
    const d = await drinks();
    const links = [
      { kind: 'variant', menuEntryId: d.refresc.id, variantId: d.refresc.nestea },
      { kind: 'option', menuEntryId: d.combinat.id, optionId: d.combinat.nestea },
    ];
    const key = idempotencyKey();
    const create = () =>
      call(`/events/${d.night.eventId}/stock-items`, {
        method: 'POST',
        headers: { ...d.night.owner.auth, 'idempotency-key': key },
        json: { name: 'Nestea', remaining: 3, links },
      });
    const created = await create();
    expectStatus(created, 201);
    const stockItemId = text(created.body, 'id');
    expect(created.body).toMatchObject({ name: 'Nestea', remaining: 3, initial: 3, version: 1 });
    // One command: the item, then each entry it links, showing its count.
    expect(await lastLogEntries(d.night.eventId)).toMatchObject([
      { type: 'stock_item.created', members: { type: 'stock_item.updated', stockItem: { id: stockItemId } } },
      {
        type: 'menu.entry_updated',
        public: { entry: { id: d.refresc.id } },
        audit: {
          action: 'menu.edit',
          before: { stockLinks: {} },
          after: { stockLinks: { [d.refresc.nestea]: `${stockItemId} × 1` } },
        },
      },
      { type: 'menu.entry_updated', public: { entry: { id: d.combinat.id } } },
    ]);
    expect(await publicMenu(d)).toMatchObject({
      nesteaVariant: { remaining: 3, stockLink: { stockItemId, quantity: 1 } },
      nesteaOption: { remaining: 3, stockLink: { stockItemId, quantity: 1 } },
    });

    // The same key again gets the same item, and makes nothing more.
    const replay = await create();
    expectStatus(replay, 201);
    expect(text(replay.body, 'id')).toBe(stockItemId);
    const all = await call(`/events/${d.night.eventId}/stock-items`, { headers: d.night.owner.auth });
    expect(list(field(all.body, 'items'))).toHaveLength(1);
  });

  it('move a link from another item, and change all of theirs at once whatever sold meanwhile', async () => {
    const d = await drinks();
    const nestea = await nesteaItem(d, 5);
    const fanta = await createItem(d, {
      name: 'Fanta',
      links: [{ kind: 'variant', menuEntryId: d.refresc.id, variantId: d.refresc.nestea, quantity: 2 }],
    });
    expectStatus(fanta, 201);
    const fantaId = text(fanta.body, 'id');
    expect(await publicMenu(d)).toMatchObject({
      nesteaVariant: { stockLink: { stockItemId: fantaId, quantity: 2 } },
      nesteaOption: { stockLink: { stockItemId: nestea } },
    });

    // A sale moves Nestea's version; links don't depend on the count, so the old version still sets them.
    expectStatus(
      await memberOrder(d.night.owner, d.night.eventId, { lines: [combinatLine(d)], handover: PICKUP }),
      201,
    );
    const path = `/events/${d.night.eventId}/stock-items/${nestea}`;
    const relinked = await call(path, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"1"' },
      json: { links: [{ kind: 'variant', menuEntryId: d.refresc.id, variantId: d.refresc.nestea }] },
    });
    expectStatus(relinked, 200);
    expect(relinked.body).toMatchObject({ remaining: 4, version: 2 });
    const menu = await publicMenu(d);
    expect(menu).toMatchObject({ nesteaVariant: { stockLink: { stockItemId: nestea, quantity: 1 } } });
    expect(menu.nesteaOption).not.toHaveProperty('stockLink');
    const types = (await lastLogEntries(d.night.eventId)).map((entry) => field(entry, 'type'));
    expect(types).toEqual(['menu.entry_updated', 'menu.entry_updated']);

    // With a count against an old version, nothing of it applies.
    const stale = await call(path, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"1"' },
      json: { remaining: 10, links: [] },
    });
    expectProblem(stale, 412, 'versionConflict');
    expect(await publicMenu(d)).toMatchObject({ nesteaVariant: { stockLink: { stockItemId: nestea } } });
    expect(await itemOf(d, nestea)).toMatchObject({ remaining: 4 });
  });

  it('announce each entry once when a count and the links change together', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 8);
    const changed = await call(`/events/${d.night.eventId}/stock-items/${stockItemId}`, {
      method: 'PATCH',
      headers: { ...d.night.owner.auth, 'if-match': '"1"' },
      // Refresc keeps its link and shows the new count; the Combinat swaps Nestea for Tònica.
      json: {
        remaining: 2,
        links: [
          { kind: 'variant', menuEntryId: d.refresc.id, variantId: d.refresc.nestea },
          { kind: 'option', menuEntryId: d.combinat.id, optionId: d.combinat.tonica },
        ],
      },
    });
    expectStatus(changed, 200);
    const logged = await lastLogEntries(d.night.eventId);
    const updates = logged.filter((entry) => field(entry, 'type') === 'menu.entry_updated');
    // One each, in whichever order.
    const ids = updates.map((entry) => field(entry, 'members', 'entry', 'id'));
    expect(ids).toHaveLength(2);
    expect(new Set(ids)).toEqual(new Set([d.refresc.id, d.combinat.id]));
    // The relinked Combinat goes out already showing the new count.
    const combinat = updates.find((entry) => field(entry, 'members', 'entry', 'id') === d.combinat.id);
    expect(field(combinat, 'members', 'entry', 'optionGroups', 0, 'options')).toMatchObject([
      { id: d.combinat.tonica, remaining: 2, stockLink: { stockItemId } },
      { id: d.combinat.nestea },
    ]);
    expect(field(combinat, 'members', 'entry', 'optionGroups', 0, 'options', 1)).not.toHaveProperty('stockLink');
  });

  it('refuse links to what the menu hasn’t got, and then make nothing', async () => {
    const d = await drinks();
    const unknownEntry = await createItem(d, {
      name: 'Nestea',
      links: [{ kind: 'variant', menuEntryId: 'ent_01jfz6c0000000000000000000', variantId: d.refresc.nestea }],
    });
    expectProblem(unknownEntry, 400, 'validation');
    const wrongVariant = await createItem(d, {
      name: 'Nestea',
      links: [{ kind: 'variant', menuEntryId: d.combinat.id, variantId: d.refresc.nestea }],
    });
    expectProblem(wrongVariant, 422, 'invalidSelection');
    expect(wrongVariant.body).toMatchObject({ issue: 'unknownVariant', menuEntryId: d.combinat.id });
    const wrongOption = await createItem(d, {
      name: 'Nestea',
      links: [{ kind: 'option', menuEntryId: d.refresc.id, optionId: d.combinat.nestea }],
    });
    expectProblem(wrongOption, 422, 'invalidSelection');
    const all = await call(`/events/${d.night.eventId}/stock-items`, { headers: d.night.owner.auth });
    expect(list(field(all.body, 'items'))).toEqual([]);
  });

  it('let a member correct counts on a personal device and a shared tablet without changing stock setup', async () => {
    const d = await drinks();
    const stockItemId = await nesteaItem(d, 5);
    const member = await person();
    const path = `/events/${d.night.eventId}/stock-items/${stockItemId}`;
    const adjusted = await call(`${path}/adjust`, {
      method: 'POST',
      headers: { ...member.auth, 'idempotency-key': idempotencyKey() },
      json: { delta: 1 },
    });
    expectStatus(adjusted, 200);
    expect(adjusted.body).toMatchObject({ remaining: 6 });
    const tablet = await sharedDevice(d.night.owner, d.night.eventId, d.night.stationId);
    const acting = { ...tablet, 'comandes-acting-member': member.id };
    const counted = await call(path, {
      method: 'PATCH',
      headers: { ...acting, 'if-match': '"2"' },
      json: { remaining: 0 },
    });
    expectStatus(counted, 200);
    expect(counted.body).toMatchObject({ remaining: 0 });
    const [change] = await lastLogEntries(d.night.eventId);
    expect(change).toMatchObject({
      actor: { kind: 'member', memberId: member.id, identification: 'selected' },
      audit: { action: 'stock.count', target: { kind: 'stockItem', id: stockItemId } },
    });
    const add = (headers: Record<string, string>) =>
      call(`${path}/adjust`, {
        method: 'POST',
        headers: { ...headers, 'idempotency-key': idempotencyKey() },
        json: { delta: 2 },
      });
    expectStatus(await add(acting), 200);
    expect((await add(tablet)).status).toBe(403);
    const uncounted = await createItem(d, { name: 'Aigua' });
    const start = await call(`/events/${d.night.eventId}/stock-items/${text(uncounted.body, 'id')}`, {
      method: 'PATCH',
      headers: { ...acting, 'if-match': '"1"' },
      json: { remaining: 10 },
    });
    expectProblem(start, 403, 'approvalRequired');
    for (const json of [{ remaining: null }, { remaining: 4, name: 'Other' }, { remaining: 4, links: [] }]) {
      const refused = await call(path, { method: 'PATCH', headers: { ...acting, 'if-match': '"4"' }, json });
      expectProblem(refused, 403, 'approvalRequired');
    }
    const stale = await call(path, {
      method: 'PATCH',
      headers: { ...acting, 'if-match': '"3"' },
      json: { remaining: 9 },
    });
    expectProblem(stale, 412, 'versionConflict');
    const seen = await call(`/events/${d.night.eventId}/stock-items`, { headers: member.auth });
    expectStatus(seen, 200);

    const quina = await secretKey(d.night.owner, [
      {
        kind: 'menuEntries',
        productIds: [text(await entryProduct(d, d.refresc.id), 'productId')],
        fields: ['prices', 'availability'],
      },
    ]);
    const byKey = await call(`/events/${d.night.eventId}/menu/entries/${d.refresc.id}`, {
      method: 'PATCH',
      headers: quina.auth,
      json: { stockLinks: { variants: [{ variantId: d.refresc.nestea, stockItemId: null }] } },
    });
    expect(byKey.status).toBe(403);

    const unknown = await call(`/events/${d.night.eventId}/menu/entries/${d.refresc.id}`, {
      method: 'PATCH',
      headers: d.night.owner.auth,
      json: {
        stockLinks: { variants: [{ variantId: d.refresc.nestea, stockItemId: 'sti_01jfz6c0000000000000000000' }] },
      },
    });
    expectProblem(unknown, 400, 'validation');
    const twice = await createItem(d, { name: 'nestea' });
    expectProblem(twice, 409, 'conflict');
  });
});

async function entryProduct(d: Drinks, entryId: string): Promise<unknown> {
  const result = await call(`/events/${d.night.eventId}/menu/entries`, { headers: d.night.owner.auth });
  return list(field(result.body, 'items')).find((entry) => field(entry, 'id') === entryId);
}
