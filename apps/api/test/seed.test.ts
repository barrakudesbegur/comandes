import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import { Menu, ProductId as ProductIdSchema, verifyCustomerProof } from '@comandes/contract';
import type { EventId } from '@comandes/domain';

import { newId } from '../src/auth/crypto.ts';
import {
  createCategory,
  getProduct,
  listCategories,
  type ProductView,
  saveProduct,
  setProductArchived,
} from '../src/db/catalog.ts';
import { config } from '../src/env.ts';
import { entryFromProduct } from '../src/room/menu-entries.ts';
import { callRoom, queryRoom } from '../src/room/stub.ts';
import { QUINA_WEBHOOK, SPIRITS } from '../src/seed/quina.ts';
import { runSeed, SeedInput } from '../src/seed/run.ts';
import { call, expectStatus, field, idempotencyKey, text } from './helpers.ts';
import { stubFetch } from './integrations-host.ts';

const TOKEN = 'test-seed-token-0123456789abcdef0123';
const QUINA_ORIGIN = 'https://quina.barrakudesbegur.org';

afterEach(() => {
  vi.restoreAllMocks();
});

/** The seed as the tests' environment runs it: local. */
function seed(json: Record<string, unknown>) {
  return call('/internal/seed', { method: 'POST', headers: { 'comandes-seed-token': TOKEN }, json });
}

/** The seed as staging runs it: the same code and storage, with a staging config. */
function seedStaging(input: z.input<typeof SeedInput>) {
  return runSeed(env, { ...config(env), environment: 'staging' }, SeedInput.parse(input), newId('request'));
}

/** The seed as a local run makes it, answered as it is (not as JSON). */
function seedLocal() {
  return runSeed(env, config(env), SeedInput.parse({}), newId('request'));
}

/** A catalog product by its name, as D1 keeps it (archived ones too). */
/** A value without its line name, as it was stored before line names (ADR 0011). */
function withoutLineName<T extends { readonly lineName?: unknown }>(value: T): Omit<T, 'lineName'> {
  const { lineName: _lineName, ...rest } = value;
  return rest;
}

async function productNamed(name: string): Promise<ProductView> {
  const row = await env.DB.prepare('SELECT id FROM products WHERE name = ?').bind(name).first();
  const id = ProductIdSchema.parse(field(row, 'id'));
  const product = await getProduct(env.DB, id, config(env).publicOrigin);
  if (product === undefined) throw new Error(`No product ${name}`);
  return product;
}

/** An event's stations and menu entries, as its room keeps them. */
async function room(eventId: EventId) {
  const template = await queryRoom(env, eventId, 'template.export', {}, { kind: 'system' });
  const entries = template.entries ?? [];
  const entry = (productId: string) => {
    const found = entries.find((candidate) => candidate.productId === productId);
    if (found === undefined) throw new Error(`No entry for ${productId}`);
    return found;
  };
  return { stations: template.stations ?? [], entries, entry };
}

/** What D1 keeps for quina's client and its endpoints. */
async function stored(clientId: string) {
  const client = await env.DB.prepare('SELECT proof_key FROM api_clients WHERE id = ?').bind(clientId).first();
  const endpoints = await env.DB.prepare('SELECT * FROM webhook_endpoints WHERE api_client_id = ?')
    .bind(clientId)
    .all();
  return { proofKey: String(field(client, 'proof_key')), endpoints: endpoints.results };
}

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
    expect(text(first.body, 'apiClient', 'proofKey')).toMatch(/^cpr_/u);
    expect(first.body).not.toHaveProperty('webhook');
    const quina = field(first.body, 'events', 0);
    expect(quina).toMatchObject({ slug: 'quina-prova', name: 'Quina Musical (prova)', status: 'open' });
    expect(field(quina, 'cards', 'normal')).toMatchObject({ priceCents: 1500 });
    expect(field(quina, 'tables')).toHaveLength(13);
    expect(field(first.body, 'events', 1)).toMatchObject({ slug: 'assaig', name: 'Assaig', status: 'open' });

    // quina reads the card entries' variant ids from the public menu, with its key, from its origin.
    const eventId = text(quina, 'id');
    const menu = await call(`/events/${eventId}/menu`, {
      headers: {
        'comandes-client': text(first.body, 'apiClient', 'publishableKey'),
        origin: QUINA_ORIGIN,
      },
    });
    expectStatus(menu, 200);
    const entries = Menu.parse(menu.body).entries;
    const cards = entries.filter((entry) => entry.name.startsWith('Cartró'));
    expect(cards.map((entry) => entry.variants.length)).toEqual([1, 1]);
    const combinat = entries.find((entry) => entry.name === 'Combinat');
    expect(combinat).toMatchObject({
      alcohol: true,
      optionGroups: [
        { name: 'Alcohol', min: 1, max: 1 },
        { name: 'Amb què?', min: 1, max: 1 },
      ],
    });
    expect(combinat?.combinations.map((combination) => combination.lineName?.one)).toEqual([
      'Gintònic',
      'Roncola',
      'Vodka llimona',
      'Whisky-cola',
      'Vodka Red Bull',
      'Jäger Red Bull',
    ]);
    expect(combinat?.optionGroups[0]?.options[1]?.lineName).toEqual({
      one: 'Combinat de rom',
      other: 'Combinats de rom',
    });
    expect(entries.find((entry) => entry.name === 'Birra')?.variants[0]?.lineName).toEqual({
      one: 'Estrella',
      other: 'Estrelles',
    });
    expect(cards.map((entry) => entry.lineName?.other)).toEqual(['Cartrons normals', 'Cartrons especials']);
    // No subline on the Quina's menu (the user, 4 Dec): the feature stays, these two don't need one.
    for (const name of ['Clara', 'Palitos, fuet i formatge']) {
      expect(entries.find((entry) => entry.name === name)).not.toHaveProperty('description');
    }
    expect(entries.map((entry) => entry.name)).not.toContain('Tall de pizza');
    // One Nestea count and one Red Bull count, each shared by Refresc's variant and Combinat's mixer.
    expect(field(first.body, 'stock')).toEqual([
      { event: 'quina-prova', created: 2, linked: 2 },
      { event: 'assaig', created: 2, linked: 2 },
    ]);
    const refresc = entries.find((entry) => entry.name === 'Refresc');
    const mixers = combinat?.optionGroups.find((group) => group.name === 'Amb què?')?.options ?? [];
    const linkOf = (items: readonly { readonly name: string; readonly stockLink?: unknown }[], name: string) =>
      items.find((item) => item.name === name)?.stockLink;
    const nestea = linkOf(refresc?.variants ?? [], 'Nestea');
    expect(nestea).toMatchObject({ quantity: 1 });
    expect(linkOf(mixers, 'Nestea')).toEqual(nestea);
    expect(linkOf(mixers, 'Red Bull')).toEqual(linkOf(refresc?.variants ?? [], 'Red Bull'));
    expect(linkOf(mixers, 'Red Bull')).not.toEqual(nestea);
    const illustration = await call('/illustrations/product-cervesa.svg');
    expectStatus(illustration, 200);
    expect(illustration.headers.get('content-type')).toBe('image/svg+xml');

    const again = await call('/internal/seed', { method: 'POST', headers: { 'comandes-seed-token': TOKEN }, json: {} });
    expectStatus(again, 200);
    expect(field(again.body, 'events', 0, 'id')).toBe(eventId);
    expect(field(again.body, 'apiClient', 'id')).toBe(field(first.body, 'apiClient', 'id'));
    expect(again.body).not.toHaveProperty('apiClient.secretKey');
  });

  it('brings what an older seed loaded in line with quina.ts, keeping ids, and then changes nothing', async () => {
    const first = await seedLocal();
    const eventId = first.events[0]?.id;
    if (eventId === undefined) throw new Error('No event');
    const now = new Date().toISOString();
    const origin = config(env).publicOrigin;

    // Back to the mockups' catalog: Combinat with a variant per spirit and «Llimona», «Fruits secs», a pizza.
    const combinat = await productNamed('Combinat');
    const ambQue = combinat.optionGroups.find((group) => group.name === 'Amb què?');
    const mixer = (name: string) => {
      const option = ambQue?.options.find((candidate) => candidate.name === name);
      if (option === undefined) throw new Error(`No mixer ${name}`);
      return option;
    };
    const [cocaCola, llimona, redBull] = [mixer('Coca-Cola'), mixer('Fanta Llimona'), mixer('Red Bull')];
    await saveProduct(
      env.DB,
      {
        name: 'Combinat',
        categoryId: combinat.categoryId,
        alcohol: true,
        illustrationKey: 'product-combinat.svg',
        variants: ['Gin', 'Rom', 'Vodka', 'Whisky'].map((name) => ({ name, defaultPriceCents: 500 })),
        optionGroups: [
          {
            ...(ambQue === undefined ? {} : { id: ambQue.id }),
            name: 'Amb què?',
            min: 1,
            max: 1,
            options: [
              { id: cocaCola.id, name: 'Coca-Cola', defaultPriceDeltaCents: 0 },
              { id: llimona.id, name: 'Llimona', defaultPriceDeltaCents: 0 },
              { id: redBull.id, name: 'Red Bull', defaultPriceDeltaCents: 100 },
            ],
          },
        ],
        combinations: [],
      },
      now,
      combinat.id,
    );
    const nuts = await productNamed('Barreja de fruits secs');
    await env.DB.prepare('UPDATE products SET name = ? WHERE id = ?').bind('Fruits secs', nuts.id).run();
    const pizzaId = await saveProduct(
      env.DB,
      {
        name: 'Tall de pizza',
        categoryId: nuts.categoryId,
        alcohol: false,
        variants: [{ name: 'Tall de pizza', defaultPriceCents: 300 }],
        optionGroups: [],
        combinations: [],
      },
      now,
    );

    // And the menu as it was then: one station for everything, the old Combinat with Coca-Cola sold out, Refresc at
    // 1,50, the pizza, Crispetes sold out, and the normal card at the price quina gave it.
    const before = await room(eventId);
    const barra = before.stations.find((station) => station.name === 'Barra');
    if (barra === undefined) throw new Error('No Barra');
    const oldCombinat = await getProduct(env.DB, combinat.id, origin);
    const pizza = await getProduct(env.DB, pizzaId, origin);
    if (oldCombinat === undefined || pizza === undefined) throw new Error('No products');
    const combinatEntry = before.entry(combinat.id);
    const oldEntry = entryFromProduct(oldCombinat, { id: combinatEntry.id, stationId: barra.id, sortOrder: 5, now });
    const refresc = before.entry((await productNamed('Refresc')).id);
    const crispetes = before.entry((await productNamed('Crispetes')).id);
    const card = before.entry((await productNamed('Cartró normal')).id);
    await callRoom(
      env,
      eventId,
      'template.import',
      {
        entries: [
          {
            ...oldEntry,
            optionGroups: oldEntry.optionGroups.map((group) => ({
              ...group,
              options: group.options.map((option) => ({ ...option, soldOut: option.id === cocaCola.id })),
            })),
          },
          { ...refresc, variants: refresc.variants.map((variant) => ({ ...variant, priceCents: 150 })) },
          { ...crispetes, availability: { kind: 'soldOut', cause: 'manual' } },
          {
            // Loaded before line names (ADR 0011): the card entry has none.
            ...withoutLineName(card),
            stationId: barra.id,
            variants: card.variants.map((variant) => ({ ...variant, priceCents: 1350 })),
          },
          entryFromProduct(pizza, { id: newId('menuEntry'), stationId: barra.id, sortOrder: 20, now }),
        ],
      },
      { caller: { kind: 'system' } },
    );

    const again = await seedLocal();
    expect(again.catalog).toMatchObject({ productsCreated: 0, productsUpdated: 2, productsArchived: 1 });
    expect(again.menus[0]).toMatchObject({ added: 0, updated: 3, removed: 1 });

    // The catalog: the same products, reshaped; «Llimona» kept its id as «Fanta Llimona»; the pizza archived.
    const reshaped = await productNamed('Combinat');
    expect(reshaped.id).toBe(combinat.id);
    expect(reshaped.variants.map((variant) => variant.name)).toEqual(['Combinat']);
    expect(reshaped.optionGroups.map((group) => group.name)).toEqual(['Alcohol', 'Amb què?']);
    const spirits = SPIRITS.map((spirit) => spirit.name);
    expect(reshaped.optionGroups[0]?.options.map((option) => option.name)).toEqual(spirits);
    expect((await productNamed('Xarrup')).optionGroups[0]?.options.map((option) => option.name)).toEqual(spirits);
    expect(reshaped.optionGroups[1]?.options.find((option) => option.name === 'Fanta Llimona')?.id).toBe(llimona.id);
    expect(reshaped.combinations.map((combination) => combination.lineName)).toEqual([
      { one: 'Gintònic', other: 'Gintònics' },
      { one: 'Roncola', other: 'Roncoles' },
      { one: 'Vodka llimona', other: 'Vodkes llimona' },
      { one: 'Whisky-cola', other: 'Whisky-coles' },
      { one: 'Vodka Red Bull', other: 'Vodkes Red Bull' },
      { one: 'Jäger Red Bull', other: 'Jägers Red Bull' },
    ]);
    expect(reshaped.optionGroups[0]?.options.map((option) => option.lineName?.one)).toEqual([
      'Combinat de ginebra',
      'Combinat de rom',
      'Combinat de vodka',
      'Combinat de Jäger',
      'Combinat de whisky',
      'Combinat de ratafia',
    ]);
    expect((await productNamed('Barreja de fruits secs')).id).toBe(nuts.id);
    expect((await productNamed('Tall de pizza')).archived).toBe(true);

    // The menu: the same entries, made again from the catalog, keeping what the night set; the pizza gone; the card
    // at «Cartrons» at quina's price.
    const after = await room(eventId);
    const cartrons = after.stations.find((station) => station.name === 'Cartrons');
    expect(cartrons?.prepares).toBe(false);
    const combinatAfter = after.entry(combinat.id);
    expect(combinatAfter.id).toBe(combinatEntry.id);
    expect(combinatAfter.optionGroups.map((group) => group.name)).toEqual(['Alcohol', 'Amb què?']);
    expect(combinatAfter.combinations).toHaveLength(6);
    // Made again from the catalog, its line names with it (ADR 0011): the old entry had none.
    expect(oldEntry).not.toHaveProperty('lineName');
    expect(combinatAfter.lineName).toEqual({ one: 'Combinat', other: 'Combinats' });
    expect(combinatAfter.optionGroups[0]?.options[0]?.lineName).toEqual({
      one: 'Combinat de ginebra',
      other: 'Combinats de ginebra',
    });
    expect(combinatAfter.combinations[0]?.lineName).toEqual({ one: 'Gintònic', other: 'Gintònics' });
    const soldOut = combinatAfter.optionGroups.flatMap((group) => group.options.filter((option) => option.soldOut));
    expect(soldOut.map((option) => option.id)).toEqual([cocaCola.id]);
    expect(after.entry(refresc.productId).variants.map((variant) => variant.priceCents)).toEqual(
      Array.from({ length: 7 }, () => 200),
    );
    expect(after.entry(crispetes.productId).availability).toEqual({ kind: 'soldOut', cause: 'manual' });
    expect(after.entry(card.productId)).toMatchObject({
      id: card.id,
      stationId: cartrons?.id,
      variants: [{ priceCents: 1350 }],
      lineName: { one: 'Cartró normal', other: 'Cartrons normals' },
    });
    expect(after.entries.some((entry) => entry.productId === pizzaId)).toBe(false);

    // Once in line, a rerun changes nothing.
    const third = await seedLocal();
    expect(third.catalog).toEqual({
      categoriesCreated: 0,
      categoriesUpdated: 0,
      categoriesDeleted: 0,
      productsCreated: 0,
      productsUpdated: 0,
      productsArchived: 0,
    });
    expect(third.menus).toEqual([
      { event: 'quina-prova', added: 0, updated: 0, removed: 0 },
      { event: 'assaig', added: 0, updated: 0, removed: 0 },
    ]);
    expect(third.stock).toEqual([
      { event: 'quina-prova', created: 0, linked: 0 },
      { event: 'assaig', created: 0, linked: 0 },
    ]);
  });

  it('merges the drinks into «Begudes» (the old «Refrescs»), keeping each one’s colour, on the catalog and menus', async () => {
    const first = await seedLocal();
    const eventId = first.events[0]?.id;
    if (eventId === undefined) throw new Error('No event');
    const now = new Date().toISOString();
    const origin = config(env).publicOrigin;
    const begudesId = (await listCategories(env.DB, origin)).find((category) => category.name === 'Begudes')?.id;
    if (begudesId === undefined) throw new Error('No Begudes');

    // Back to six categories: «Refrescs» (now «Begudes»), the beers, the mixes and the shots, each drink in its own,
    // with no tones of their own, and a retired beer archived in «Cerveses».
    await env.DB.prepare("UPDATE categories SET name = 'Refrescs', icon_key = 'icon-refresc.svg' WHERE id = ?")
      .bind(begudesId)
      .run();
    const old = {
      cerveses: await createCategory(env.DB, { name: 'Cerveses', sortOrder: 1, tone: 'beer' }, now),
      combinats: await createCategory(env.DB, { name: 'Combinats', sortOrder: 2, tone: 'mix' }, now),
      xarrups: await createCategory(env.DB, { name: 'Xarrups', sortOrder: 3, tone: 'mix' }, now),
    };
    const homes: Record<string, keyof typeof old> = {
      Clara: 'cerveses',
      Birra: 'cerveses',
      'Vi blanc': 'cerveses',
      Combinat: 'combinats',
      Xarrup: 'xarrups',
    };
    for (const [name, home] of Object.entries(homes)) {
      await env.DB.prepare('UPDATE products SET category_id = ?, tone = NULL WHERE name = ?')
        .bind(old[home], name)
        .run();
    }
    const freeDamm = await saveProduct(
      env.DB,
      {
        name: 'Free Damm',
        categoryId: old.cerveses,
        alcohol: false,
        variants: [{ name: 'Free Damm', defaultPriceCents: 250 }],
        optionGroups: [],
        combinations: [],
      },
      now,
    );
    await setProductArchived(env.DB, freeDamm, { archived: true }, now);
    const before = await room(eventId);
    const productIds = new Map<string, string>();
    for (const name of [...Object.keys(homes), 'Aigua', 'Refresc']) productIds.set(name, (await productNamed(name)).id);
    const nameOf = (productId: string) => [...productIds].find(([, id]) => id === productId)?.[0];
    await callRoom(
      env,
      eventId,
      'template.import',
      {
        categories: [
          { id: begudesId, name: 'Refrescs', sortOrder: 0, tone: 'drink' },
          { id: old.cerveses, name: 'Cerveses', sortOrder: 1, tone: 'beer' },
          { id: old.combinats, name: 'Combinats', sortOrder: 2, tone: 'mix' },
          { id: old.xarrups, name: 'Xarrups', sortOrder: 3, tone: 'mix' },
        ],
        entries: before.entries.flatMap((entry) => {
          const name = nameOf(entry.productId);
          if (name === undefined) return [];
          const { tone: _tone, ...untoned } = entry;
          const home = homes[name];
          return [{ ...untoned, categoryId: home === undefined ? begudesId : old[home] }];
        }),
      },
      { caller: { kind: 'system' } },
    );

    const again = await seedLocal();
    expect(again.catalog).toMatchObject({ categoriesCreated: 0, categoriesUpdated: 1, categoriesDeleted: 3 });

    // The catalog: three categories, «Begudes» with Refrescs' id; every drink in it, the retired beer too.
    const categories = await listCategories(env.DB, origin);
    expect(categories.map((category) => [category.name, category.tone])).toEqual([
      ['Begudes', 'drink'],
      ['Menjar', 'food'],
      ['Cartrons', 'card'],
    ]);
    expect(categories[0]?.id).toBe(begudesId);
    expect(categories[0]?.icon?.url).toMatch(/icon-copa\.svg$/u);
    const left = await env.DB.prepare('SELECT count(*) AS n FROM categories WHERE name IN (?, ?, ?)')
      .bind('Cerveses', 'Combinats', 'Xarrups')
      .first();
    expect(field(left, 'n')).toBe(0);
    expect((await getProduct(env.DB, freeDamm, origin))?.categoryId).toBe(begudesId);
    expect((await productNamed('Birra')).tone).toBe('beer');
    expect((await productNamed('Combinat')).tone).toBe('mix');
    expect((await productNamed('Aigua')).tone).toBeUndefined();

    // The menu: three pills, «Begudes» renamed in the room's copy too; the drinks in it, in order, with their colours.
    const { publishableKey } = first.apiClient;
    if (publishableKey === undefined) throw new Error('No publishable key');
    const menu = await call(`/events/${eventId}/menu`, {
      headers: { 'comandes-client': publishableKey, origin: QUINA_ORIGIN },
    });
    expectStatus(menu, 200);
    const shown = Menu.parse(menu.body);
    expect(shown.categories.map((category) => category.name)).toEqual(['Begudes', 'Menjar', 'Cartrons']);
    expect(shown.categories[0]?.icon?.url).toMatch(/icon-copa\.svg$/u);
    const drinks = shown.entries.filter((entry) => entry.categoryId === begudesId);
    expect(drinks.map((entry) => [entry.name, entry.tone])).toEqual([
      ['Aigua', undefined],
      ['Refresc', undefined],
      ['Birra', 'beer'],
      ['Clara', 'beer'],
      ['Vi blanc', 'beer'],
      ['Ratafia', 'beer'],
      ['Combinat', 'mix'],
      ['Xarrup', 'mix'],
    ]);
    // The entries kept their ids.
    const after = await room(eventId);
    for (const id of productIds.values()) expect(after.entry(id).id).toBe(before.entry(id).id);
  });

  it('locally gives quina its proof key, sealed, rotated only when asked, and no webhook endpoint', async () => {
    // quina's webhook URL is its production cloud: never subscribed from a local run, and an old one is removed.
    stubFetch(`${QUINA_ORIGIN}/`, () => new Response(null, { status: 204 }));
    const first = await seed({});
    expectStatus(first, 200);
    const clientId = text(first.body, 'apiClient', 'id');
    // A database seeded before (or copied from staging) still has quina's endpoint.
    await seedStaging({});
    expect((await stored(clientId)).endpoints).toHaveLength(1);
    // A run before this test (same storage) may have made the proof key: rotating gives a fresh one either way.
    const made = await seed({ rotateQuinaSecrets: true });
    expectStatus(made, 200);
    expect(made.body).not.toHaveProperty('webhook');
    const proofKey = text(made.body, 'apiClient', 'proofKey');
    expect(proofKey).toMatch(/^cpr_/u);
    const kept = await stored(clientId);
    expect(kept.endpoints).toEqual([]);
    expect(kept.proofKey).toMatch(/^v1\./u);
    expect(kept.proofKey).not.toContain(proofKey);

    // Again: no proof key shown, and still no endpoint.
    const again = await seed({});
    expectStatus(again, 200);
    expect(again.body).not.toHaveProperty('apiClient.proofKey');
    expect(again.body).not.toHaveProperty('webhook');
    expect((await stored(clientId)).endpoints).toEqual([]);

    // Rotated: a new proof key.
    const rotated = await seed({ rotateQuinaSecrets: true });
    expectStatus(rotated, 200);
    const newProofKey = text(rotated.body, 'apiClient', 'proofKey');
    expect(newProofKey).not.toBe(proofKey);
    expect(rotated.body).not.toHaveProperty('apiClient.secretKey');
    expect(rotated.body).not.toHaveProperty('webhook');

    // quina's customers come with proofs made with the key the seed answered.
    const eventId = text(rotated.body, 'events', 0, 'id');
    const issued = await call(`/events/${eventId}/customers`, {
      method: 'POST',
      headers: {
        'comandes-client': text(rotated.body, 'apiClient', 'publishableKey'),
        origin: QUINA_ORIGIN,
        'idempotency-key': idempotencyKey(),
      },
    });
    expectStatus(issued, 201);
    expect(
      await verifyCustomerProof(
        newProofKey,
        eventId,
        text(issued.body, 'customerId'),
        text(issued.body, 'customerProof'),
      ),
    ).toBe(true);
  });

  it('elsewhere gives quina its proof key and one webhook endpoint, both sealed, rotated only when asked', async () => {
    stubFetch(`${QUINA_ORIGIN}/`, () => new Response(null, { status: 204 }));
    const first = await seedStaging({});
    const clientId = first.apiClient.id;
    // A run before this test (same storage) may have made them: rotating gives fresh ones either way.
    const fresh = first.webhook?.secret !== undefined && first.apiClient.proofKey !== undefined;
    const made = fresh ? first : await seedStaging({ rotateQuinaSecrets: true });
    const proofKey = made.apiClient.proofKey ?? '';
    const secret = made.webhook?.secret ?? '';
    expect(proofKey).toMatch(/^cpr_/u);
    expect(secret).toMatch(/^whsec_/u);
    expect(made.webhook).toMatchObject({ url: QUINA_WEBHOOK.url, types: QUINA_WEBHOOK.eventTypes });
    const webhookId = made.webhook?.id;
    let kept = await stored(clientId);
    expect(kept.proofKey).toMatch(/^v1\./u);
    expect(kept.proofKey).not.toContain(proofKey);
    expect(kept.endpoints).toHaveLength(1);
    expect(field(kept.endpoints[0], 'id')).toBe(webhookId);
    expect(String(field(kept.endpoints[0], 'secret'))).toMatch(/^v1\./u);
    expect(JSON.stringify(kept.endpoints)).not.toContain(secret.slice('whsec_'.length));

    // Again: the same endpoint, no second one, and no secret shown.
    const again = await seedStaging({});
    expect(again.webhook?.id).toBe(webhookId);
    expect(again).not.toHaveProperty('apiClient.proofKey');
    expect(again).not.toHaveProperty('webhook.secret');
    expect((await stored(clientId)).endpoints).toHaveLength(1);

    // Rotated: new ones for the same endpoint; the old signing secret still signs for 24 h.
    const rotated = await seedStaging({ rotateQuinaSecrets: true });
    expect(rotated.webhook?.id).toBe(webhookId);
    expect(rotated.apiClient.proofKey).toMatch(/^cpr_/u);
    expect(rotated.apiClient.proofKey).not.toBe(proofKey);
    expect(rotated.webhook?.secret).toMatch(/^whsec_/u);
    expect(rotated.webhook?.secret).not.toBe(secret);
    expect(rotated).not.toHaveProperty('apiClient.secretKey');
    kept = await stored(clientId);
    expect(kept.endpoints).toHaveLength(1);
    expect(String(field(kept.endpoints[0], 'previous_secret'))).toMatch(/^v1\./u);
  });
});

// After the others: they expect the first seed of this file's storage.
describe('quina’s client', () => {
  it('takes the retired quina-dev origin off quina’s client, keeping the others', async () => {
    expectStatus(await seed({}), 200);
    await env.DB.prepare(`UPDATE api_clients SET allowed_origins = ? WHERE name = 'quina'`)
      .bind(
        JSON.stringify([
          QUINA_ORIGIN,
          'https://quina-dev.barrakudesbegur.org',
          'http://localhost:5173',
          'https://preview.example.org',
        ]),
      )
      .run();
    expectStatus(await seed({}), 200);
    const row = await env.DB.prepare(`SELECT allowed_origins FROM api_clients WHERE name = 'quina'`).first();
    expect(JSON.parse(String(field(row, 'allowed_origins')))).toEqual([
      QUINA_ORIGIN,
      'http://localhost:5173',
      'https://preview.example.org',
    ]);
  });
});
