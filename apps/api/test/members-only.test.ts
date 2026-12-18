import { describe, expect, it } from 'vitest';

import {
  addEntry,
  createCategory,
  createStation,
  creating,
  CUSTOMER_APP,
  lastLogEntries,
  person,
} from './event-fixtures.ts';
import { call, createEvent, expectStatus, field, fillOrganization, type Member, text } from './helpers.ts';
import { customerOrder, entryIn, expectProblem, list, memberOrder, ON_THE_SPOT, PICKUP } from './order-fixtures.ts';

/**
 * Members only (ADR 0019): a product, a variant or an option customers never see or order, while members still sell
 * it. Customer reads leave it out, customer orders naming it are refused, and member reads carry it with
 * `customerVisible: false`.
 */

async function createProduct(owner: Member, json: Record<string, unknown>) {
  const result = await call('/products', {
    method: 'POST',
    headers: creating(owner),
    json: { alcohol: true, optionGroups: [], combinations: [], ...json },
  });
  expectStatus(result, 201);
  return result.body;
}

function idsOf(items: unknown): string[] {
  return list(items).map((item) => text(item, 'id'));
}

/** An open event with Vermut (members only), a Combinat whose Ratafia is, and a Birra whose Daura is. */
async function night() {
  const owner = await person({ admin: true });
  await fillOrganization(owner);
  const event = await createEvent(owner, 'Quina de prova');
  const stationId = await createStation(owner, event.id);
  const categoryId = await createCategory(owner);
  const vermut = await createProduct(owner, {
    name: 'Vermut',
    categoryId,
    customerVisible: false,
    variants: [{ name: 'Vermut', defaultPriceCents: 300 }],
  });
  const combinatBody = {
    name: 'Combinat',
    categoryId,
    alcohol: true,
    combinations: [],
    variants: [{ name: 'Combinat', defaultPriceCents: 500 }],
    optionGroups: [
      {
        name: 'Alcohol',
        min: 1,
        max: 1,
        options: [
          { name: 'Rom', defaultPriceDeltaCents: 0 },
          { name: 'Ratafia', defaultPriceDeltaCents: 0, customerVisible: false },
        ],
      },
    ],
  };
  const combinat = await createProduct(owner, combinatBody);
  const birra = await createProduct(owner, {
    name: 'Birra',
    categoryId,
    variants: [
      { name: 'Estrella', defaultPriceCents: 250 },
      { name: 'Daura', defaultPriceCents: 250, customerVisible: false },
    ],
  });
  const entries = {
    vermut: (await addEntry(owner, event.id, { productId: text(vermut, 'id'), stationId })).id,
    combinat: (await addEntry(owner, event.id, { productId: text(combinat, 'id'), stationId })).id,
    birra: (await addEntry(owner, event.id, { productId: text(birra, 'id'), stationId })).id,
  };
  expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
  const [rom, ratafia] = idsOf(field(combinat, 'optionGroups', 0, 'options'));
  const [estrella, daura] = idsOf(field(birra, 'variants'));
  const [combinatVariant] = idsOf(field(combinat, 'variants'));
  const [vermutVariant] = idsOf(field(vermut, 'variants'));
  if (
    rom === undefined ||
    ratafia === undefined ||
    estrella === undefined ||
    daura === undefined ||
    combinatVariant === undefined ||
    vermutVariant === undefined
  ) {
    throw new Error('No ids');
  }
  return {
    owner,
    eventId: event.id,
    combinat: { productId: text(combinat, 'id'), body: combinatBody, variant: combinatVariant, rom, ratafia },
    birra: { estrella, daura },
    vermutVariant,
    entries,
  };
}

function pick(menuEntryId: string, variantId: string, optionIds: readonly string[] = []) {
  return { kind: 'menuEntry', menuEntryId, variantId, optionIds, quantity: 1 };
}

/** A customer's order of one line, at the price the app showed. */
function customerPick(eventId: string, line: ReturnType<typeof pick>, expectedTotalCents: number) {
  return customerOrder(eventId, { lines: [line], handover: PICKUP, paymentChoice: 'atHandover', expectedTotalCents });
}

describe('members only', () => {
  it('is saved in the catalog and flows to the menu, where members read it with its marker', async () => {
    const { owner, eventId, combinat, birra, entries } = await night();
    const product = await call(`/products/${combinat.productId}`, { headers: owner.auth });
    expectStatus(product, 200);
    expect(field(product.body, 'optionGroups', 0, 'options')).toMatchObject([
      { name: 'Rom' },
      { name: 'Ratafia', customerVisible: false },
    ]);
    expect(field(product.body, 'optionGroups', 0, 'options', 0, 'customerVisible')).toBeUndefined();

    const menu = await call(`/events/${eventId}/menu`, { headers: owner.auth });
    expectStatus(menu, 200);
    expect(entryIn(menu.body, entries.vermut)).toMatchObject({ name: 'Vermut', customerVisible: false });
    expect(field(entryIn(menu.body, entries.combinat), 'optionGroups', 0, 'options')).toMatchObject([
      { id: combinat.rom },
      { id: combinat.ratafia, customerVisible: false },
    ]);
    expect(field(entryIn(menu.body, entries.birra), 'variants')).toMatchObject([
      { id: birra.estrella },
      { id: birra.daura, customerVisible: false },
    ]);
  });

  it('is left out of what customers read', async () => {
    const { eventId, combinat, birra, entries } = await night();
    const menu = await call(`/events/${eventId}/menu`, { headers: CUSTOMER_APP });
    expectStatus(menu, 200);
    expect(entryIn(menu.body, entries.vermut)).toBeUndefined();
    expect(idsOf(field(entryIn(menu.body, entries.combinat), 'optionGroups', 0, 'options'))).toEqual([combinat.rom]);
    expect(idsOf(field(entryIn(menu.body, entries.birra), 'variants'))).toEqual([birra.estrella]);
  });

  it('is refused in customers’ orders and sold by members', async () => {
    const { owner, eventId, combinat, birra, vermutVariant, entries } = await night();
    const ratafia = pick(entries.combinat, combinat.variant, [combinat.ratafia]);
    const refusedOption = await customerPick(eventId, ratafia, 500);
    expectProblem(refusedOption, 422, 'invalidSelection');
    expect(field(refusedOption.body, 'issue')).toBe('unknownOption');
    const daura = pick(entries.birra, birra.daura);
    const refusedVariant = await customerPick(eventId, daura, 250);
    expectProblem(refusedVariant, 422, 'invalidSelection');
    expect(field(refusedVariant.body, 'issue')).toBe('unknownVariant');
    const vermut = pick(entries.vermut, vermutVariant);
    expectProblem(await customerPick(eventId, vermut, 300), 409, 'unavailable');

    const rom = pick(entries.combinat, combinat.variant, [combinat.rom]);
    expectStatus(await customerPick(eventId, rom, 500), 201);
    const sold = await memberOrder(owner, eventId, { lines: [ratafia, daura, vermut], handover: ON_THE_SPOT });
    expectStatus(sold, 201);
  });

  it('reaches the public stream as customers see it, and as a removal once nothing is left for them', async () => {
    const { owner, combinat, eventId, entries } = await night();
    const options = field(combinat.body, 'optionGroups', 0, 'options');
    const saved = await call(`/products/${combinat.productId}`, { headers: owner.auth });
    const optionIds = idsOf(field(saved.body, 'optionGroups', 0, 'options'));
    const groupId = text(saved.body, 'optionGroups', 0, 'id');
    const variantId = text(saved.body, 'variants', 0, 'id');
    const body = (hideRom: boolean) => ({
      ...combinat.body,
      variants: [{ id: variantId, name: 'Combinat', defaultPriceCents: 500 }],
      optionGroups: [
        {
          id: groupId,
          name: 'Alcohol',
          min: 1,
          max: 1,
          options: list(options).map((option, index) => ({
            ...(typeof option === 'object' ? option : {}),
            id: optionIds[index],
            ...(index === 0 ? { customerVisible: !hideRom } : {}),
          })),
        },
      ],
    });

    // Rom hidden too: «Alcohol» needs a pick customers can no longer make, so the entry leaves their menu.
    const hidden = await call(`/products/${combinat.productId}`, {
      method: 'PUT',
      headers: owner.auth,
      json: body(true),
    });
    expectStatus(hidden, 200);
    const [removed] = await lastLogEntries(eventId);
    expect(field(removed, 'public')).toEqual({ type: 'menu.entry_removed', menuEntryId: entries.combinat });
    expect(field(removed, 'members', 'entry', 'optionGroups', 0, 'options', 0, 'customerVisible')).toBe(false);
    const menu = await call(`/events/${eventId}/menu`, { headers: CUSTOMER_APP });
    expect(entryIn(menu.body, entries.combinat)).toBeUndefined();

    // Rom back: customers get the entry again, without Ratafia.
    const shown = await call(`/products/${combinat.productId}`, {
      method: 'PUT',
      headers: owner.auth,
      json: body(false),
    });
    expectStatus(shown, 200);
    const [back] = await lastLogEntries(eventId);
    expect(field(back, 'public', 'type')).toBe('menu.entry_updated');
    expect(idsOf(field(back, 'public', 'entry', 'optionGroups', 0, 'options'))).toEqual([optionIds[0]]);
  });
});
