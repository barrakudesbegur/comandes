// A made-up night at the Quina Musical, built through the local API: members, the venue map, collaborators, menu
// changes, and orders in every state. Everything here is invented (the repo is public): the organization is the
// seed's «Barrakudes (prova)», the people have made-up names and @example.org addresses.
//
// The orders follow a timeline in minutes before the screenshots ("12 minutes ago"). With `realTime`, the script
// waits between steps, so the bar's age timers, «Acaba de sortir» and «Ningú l'ha vinguda a buscar» show real ages;
// without it, everything happens at once (for trying the screenshots out quickly).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { z } from 'zod';

import { type Api, type Caller, Order, OrderCreated, Session } from './api.ts';

/** How long the timeline lasts, in minutes: its first step is this long before the screenshots. */
const NIGHT_MINUTES = 14;

const EVENT_NAME = 'Quina Musical';

export interface Person {
  readonly key: MemberKey;
  readonly name: string;
  readonly email: string;
}

export type MemberKey = 'martina' | 'pau' | 'jana' | 'biel' | 'ona' | 'arnau';

/** The members: Martina is the manager (and an admin); the rest do the everyday work. */
export const PEOPLE: readonly Person[] = [
  { key: 'martina', name: 'Martina Soler', email: 'martina.soler@example.org' },
  { key: 'pau', name: 'Pau Vidal', email: 'pau.vidal@example.org' },
  { key: 'jana', name: 'Jana Roig', email: 'jana.roig@example.org' },
  { key: 'biel', name: 'Biel Font', email: 'biel.font@example.org' },
  { key: 'ona', name: 'Ona Serra', email: 'ona.serra@example.org' },
  { key: 'arnau', name: 'Arnau Pujol', email: 'arnau.pujol@example.org' },
];

export function person(key: MemberKey): Person {
  const found = PEOPLE.find((candidate) => candidate.key === key);
  if (found === undefined) throw new Error(`No member ${key}`);
  return found;
}

/** Martina's PIN, for the manager's approvals on the bar tablet. Made up, like everything here. */
const MANAGER_PIN = '2580';

const SeedResult = z.looseObject({
  events: z.array(z.looseObject({ id: z.string(), slug: z.string(), stations: z.looseObject({ barra: z.string() }) })),
});
const MenuOption = z.looseObject({ id: z.string(), name: z.string(), priceDeltaCents: z.number() });
const MenuEntry = z.looseObject({
  id: z.string(),
  name: z.string(),
  variants: z.array(z.looseObject({ id: z.string(), name: z.string(), priceCents: z.number() })),
  optionGroups: z.array(z.looseObject({ id: z.string(), name: z.string(), options: z.array(MenuOption) })),
});
type MenuEntry = z.output<typeof MenuEntry>;
const Menu = z.looseObject({ entries: z.array(MenuEntry) });
const Tables = z.looseObject({ tables: z.array(z.looseObject({ id: z.string(), label: z.string() })) });
const Created = z.looseObject({ id: z.string() });
const Stations = z.looseObject({
  items: z.array(z.looseObject({ id: z.string(), name: z.string(), cashBoxId: z.string() })),
});
const Ignored = z.unknown();

/** A line as the timeline writes it: the entry, its variant and options by name, how many. */
export interface Pick {
  readonly entry: string;
  readonly variant?: string;
  readonly options?: readonly string[];
  readonly quantity?: number;
  readonly note?: string;
  /** Handed over from the member's tray as the order is placed. */
  readonly handOverNow?: boolean;
  readonly giveAway?:
    { readonly reason: 'collaborator'; readonly collaborator: string } | { readonly reason: 'member' };
}

export interface Night {
  readonly eventId: string;
  readonly slug: string;
  readonly barStationId: string;
  readonly tables: ReadonlyMap<string, string>;
  readonly members: ReadonlyMap<MemberKey, { readonly id: string; readonly token: string }>;
  /** Customer tokens by the customer's name, for opening their phone on their order. */
  readonly customers: ReadonlyMap<string, { readonly token: string; readonly orderId: string }>;
  /** When the timeline ended: the screenshots set the browsers' clocks from it. */
  readonly endedAt: number;
}

interface Context {
  readonly api: Api;
  readonly eventId: string;
  readonly menu: readonly MenuEntry[];
  readonly tables: ReadonlyMap<string, string>;
  readonly barStationId: string;
  readonly members: Map<MemberKey, { readonly id: string; readonly token: string }>;
  readonly collaborators: Map<string, string>;
  readonly customers: Map<string, { readonly token: string; readonly orderId: string }>;
}

function memberCaller(context: Context, key: MemberKey): Caller {
  const member = context.members.get(key);
  if (member === undefined) throw new Error(`${key} isn't signed in`);
  return { kind: 'member', token: member.token };
}

function entryNamed(context: Context, name: string): MenuEntry {
  const entry = context.menu.find((candidate) => candidate.name === name);
  if (entry === undefined) throw new Error(`No menu entry ${name}`);
  return entry;
}

function tableId(context: Context, label: string): string {
  const id = context.tables.get(label);
  if (id === undefined) throw new Error(`No table ${label}`);
  return id;
}

/** The order line the API takes, and its price (for a customer's `expectedTotalCents`). */
function line(context: Context, pick: Pick): { readonly body: Record<string, unknown>; readonly cents: number } {
  const entry = entryNamed(context, pick.entry);
  const variant =
    pick.variant === undefined ? entry.variants[0] : entry.variants.find((item) => item.name === pick.variant);
  if (variant === undefined) throw new Error(`No variant ${pick.variant ?? '(first)'} of ${pick.entry}`);
  const options = (pick.options ?? []).map((name) => {
    const option = entry.optionGroups.flatMap((group) => group.options).find((item) => item.name === name);
    if (option === undefined) throw new Error(`No option ${name} of ${pick.entry}`);
    return option;
  });
  const quantity = pick.quantity ?? 1;
  const giveAway =
    pick.giveAway === undefined
      ? undefined
      : pick.giveAway.reason === 'member'
        ? { reason: 'member' }
        : { reason: 'collaborator', collaboratorId: context.collaborators.get(pick.giveAway.collaborator) };
  return {
    body: {
      kind: 'menuEntry',
      menuEntryId: entry.id,
      variantId: variant.id,
      optionIds: options.map((option) => option.id),
      quantity,
      ...(pick.note === undefined ? {} : { note: pick.note }),
      ...(pick.handOverNow === true ? { handOverNow: true } : {}),
      ...(giveAway === undefined ? {} : { giveAway }),
    },
    cents:
      giveAway === undefined
        ? (variant.priceCents + options.reduce((sum, option) => sum + option.priceDeltaCents, 0)) * quantity
        : 0,
  };
}

export type Where =
  | { readonly kind: 'table'; readonly table: string }
  | { readonly kind: 'pickup'; readonly table?: string }
  | { readonly kind: 'onTheSpot' };

function handover(context: Context, where: Where): Record<string, unknown> {
  if (where.kind === 'onTheSpot') return { kind: 'onTheSpot' };
  if (where.kind === 'table') {
    return { kind: 'delivery', destination: { kind: 'table', tableId: tableId(context, where.table) } };
  }
  return where.table === undefined
    ? { kind: 'pickup' }
    : { kind: 'pickup', destination: { kind: 'table', tableId: tableId(context, where.table) } };
}

/** A customer orders from their phone, paying at handover. Each one is a new customer, with their own token. */
async function customerOrder(
  context: Context,
  name: string | undefined,
  where: Where,
  picks: readonly Pick[],
): Promise<Order> {
  const lines = picks.map((pick) => line(context, pick));
  const created = await context.api.call(
    OrderCreated,
    { kind: 'customer', token: undefined },
    'POST',
    `/events/${context.eventId}/orders`,
    {
      body: {
        lines: lines.map((item) => item.body),
        handover: handover(context, where),
        paymentChoice: 'atHandover',
        expectedTotalCents: lines.reduce((sum, item) => sum + item.cents, 0),
        ...(name === undefined ? {} : { customerName: name }),
      },
    },
  );
  if (name !== undefined && created.customer !== undefined) {
    context.customers.set(name, { token: created.customer.token, orderId: created.order.id });
  }
  return created.order;
}

/** A member takes an order on their phone (or at the bar, `atBar`). */
async function memberOrder(
  context: Context,
  by: MemberKey,
  where: Where,
  picks: readonly Pick[],
  options: {
    readonly atBar?: boolean;
    readonly customerName?: string;
    readonly customAmount?: readonly [string, number];
  } = {},
): Promise<Order> {
  const lines: Record<string, unknown>[] = picks.map((pick) => line(context, pick).body);
  if (options.customAmount !== undefined) {
    const [description, amountCents] = options.customAmount;
    lines.push({ kind: 'customAmount', description, amountCents });
  }
  const created = await context.api.call(
    OrderCreated,
    memberCaller(context, by),
    'POST',
    `/events/${context.eventId}/orders`,
    {
      body: {
        lines,
        handover: handover(context, where),
        ...(options.atBar === true ? { atStationId: context.barStationId } : {}),
        ...(options.customerName === undefined ? {} : { customerName: options.customerName }),
      },
    },
  );
  return created.order;
}

async function command(
  context: Context,
  by: MemberKey,
  order: Order,
  path: string,
  body?: unknown,
  ifMatch?: number,
): Promise<Order> {
  return context.api.call(
    Order,
    memberCaller(context, by),
    'POST',
    `/events/${context.eventId}/orders/${order.id}/${path}`,
    {
      ...(body === undefined ? {} : { body }),
      ...(ifMatch === undefined ? {} : { ifMatch }),
    },
  );
}

async function latest(context: Context, order: Order): Promise<Order> {
  return context.api.call(
    Order,
    memberCaller(context, 'martina'),
    'GET',
    `/events/${context.eventId}/orders/${order.id}`,
  );
}

/** The bar marks the order ready: all of it, or only the lines of these picks' entries. */
async function ready(context: Context, order: Order, onlyEntries?: readonly string[]): Promise<Order> {
  const current = await latest(context, order);
  const ids = onlyEntries?.map((name) => entryNamed(context, name).id);
  const lineIds =
    ids === undefined
      ? undefined
      : current.lines
          .filter((item) => {
            const entryId: unknown = item['menuEntryId'];
            return typeof entryId === 'string' && ids.includes(entryId);
          })
          .map((item) => item.id);
  return command(
    context,
    'jana',
    current,
    `tickets/${context.barStationId}/ready`,
    lineIds === undefined ? undefined : { lineIds },
  );
}

async function take(context: Context, by: MemberKey, orders: readonly Order[]): Promise<void> {
  await context.api.call(Ignored, memberCaller(context, by), 'POST', `/events/${context.eventId}/orders/take`, {
    body: { orderIds: orders.map((order) => order.id) },
  });
}

async function handOver(
  context: Context,
  by: MemberKey,
  order: Order,
  onlyEntries?: readonly string[],
): Promise<Order> {
  const current = await latest(context, order);
  // Taking the money for a delivery that's ready and taken hands it over too («Lliurar i cobrar»).
  if (current.status === 'handedOver') return current;
  const ids = onlyEntries?.map((name) => entryNamed(context, name).id);
  const lineIds =
    ids === undefined
      ? undefined
      : current.lines
          .filter((item) => {
            const entryId: unknown = item['menuEntryId'];
            return typeof entryId === 'string' && ids.includes(entryId);
          })
          .map((item) => item.id);
  return command(context, by, current, 'hand-over', lineIds === undefined ? undefined : { lineIds });
}

/** Pays what the order still owes: cash (with what the customer handed over), or the bank's card terminal. */
async function pay(
  context: Context,
  by: MemberKey,
  order: Order,
  method: 'cash' | 'externalTerminal',
  tenderedCents?: number,
): Promise<void> {
  const current = await latest(context, order);
  const amountCents = current.money.balanceCents;
  if (amountCents === 0) return;
  await context.api.call(
    Ignored,
    memberCaller(context, by),
    'POST',
    `/events/${context.eventId}/orders/${order.id}/payments`,
    {
      body:
        method === 'cash'
          ? { method, amountCents, tenderedCents: Math.max(amountCents, tenderedCents ?? amountCents) }
          : { method, amountCents },
    },
  );
}

/** Patches a menu entry as the manager. */
async function patchEntry(context: Context, name: string, patch: Record<string, unknown>): Promise<void> {
  await context.api.call(
    Ignored,
    memberCaller(context, 'martina'),
    'PATCH',
    `/events/${context.eventId}/menu/entries/${entryNamed(context, name).id}`,
    { body: patch },
  );
}

function optionId(context: Context, entry: string, option: string): string {
  const found = entryNamed(context, entry)
    .optionGroups.flatMap((group) => group.options)
    .find((item) => item.name === option);
  if (found === undefined) throw new Error(`No option ${option} of ${entry}`);
  return found.id;
}

function variantId(context: Context, entry: string, variant?: string): string {
  const found = entryNamed(context, entry).variants.find((item) => variant === undefined || item.name === variant);
  if (found === undefined) throw new Error(`No variant ${variant ?? '(first)'} of ${entry}`);
  return found.id;
}

/** The illustrations and icons the seed uploads, from design/. */
function designFiles(root: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const folder of ['illustrations', 'icons']) {
    const dir = join(root, 'design', folder);
    for (const name of readdirSync(dir)) {
      if (name.endsWith('.svg')) files[name] = readFileSync(join(dir, name), 'utf8');
    }
  }
  return files;
}

/** Signs a member in through the dev login (a local Worker only), with their made-up name. */
async function signIn(api: Api, who: Person, admin: boolean) {
  return api.call(Session, { kind: 'none' }, 'POST', '/auth/dev-session', {
    body: { email: who.email, name: who.name, admin, device: { platform: 'web', name: 'screenshots' } },
  });
}

export interface BuildOptions {
  readonly api: Api;
  readonly root: string;
  readonly seedToken: string;
  readonly realTime: boolean;
  readonly say: (line: string) => void;
}

/** Seeds the local API and plays the night. */
export async function buildNight(options: BuildOptions): Promise<Night> {
  const { api, root, say } = options;
  const seeded = await api.call(SeedResult, { kind: 'none' }, 'POST', '/internal/seed', {
    body: { files: designFiles(root), issueSecretKey: false },
    headers: { 'comandes-seed-token': options.seedToken },
  });
  const seededEvent = seeded.events.find((event) => event.slug === 'quina-prova');
  if (seededEvent === undefined) throw new Error('The seed made no quina-prova event');
  const eventId = seededEvent.id;
  say(`Seeded: ${eventId}`);

  // The manager first: she invites the others to the event, names herself manager, and sets her PIN.
  const martina = person('martina');
  const manager = await signIn(api, martina, true);
  const managerCaller: Caller = { kind: 'member', token: manager.accessToken };
  await api.call(Ignored, managerCaller, 'PATCH', `/events/${eventId}`, { body: { name: EVENT_NAME } });
  await api.call(Ignored, managerCaller, 'PUT', `/events/${eventId}/managers/${manager.member.id}`, {});
  await api.call(Ignored, managerCaller, 'PUT', '/me/pin', { body: { pin: MANAGER_PIN } });
  const members = new Map<MemberKey, { readonly id: string; readonly token: string }>();
  members.set('martina', { id: manager.member.id, token: manager.accessToken });
  for (const who of PEOPLE) {
    if (who.key === 'martina') continue;
    await api.call(Ignored, managerCaller, 'POST', '/invitations', {
      body: { email: who.email, name: who.name, access: { kind: 'events', eventIds: [eventId] } },
    });
    const session = await signIn(api, who, false);
    members.set(who.key, { id: session.member.id, token: session.accessToken });
  }

  // The Quina's venue map (A1–F7, «Premis», «Escenari», «Barra»), through the API's own script.
  execFileSync(
    'node',
    [
      'apps/api/scripts/quina-venue.ts',
      '--event',
      'quina-prova',
      '--origin',
      api.origin,
      '--dev-login',
      martina.email,
      '--replace',
    ],
    { cwd: root, stdio: 'ignore' },
  );
  const tables = new Map(
    (await api.call(Tables, managerCaller, 'GET', `/events/${eventId}/tables`)).tables.map((table) => [
      table.label,
      table.id,
    ]),
  );
  const menu = (await api.call(Menu, managerCaller, 'GET', `/events/${eventId}/menu`)).entries;
  const stations = await api.call(Stations, managerCaller, 'GET', `/events/${eventId}/stations`);
  const bar = stations.items.find((station) => station.name === 'Barra');
  if (bar === undefined) throw new Error('No Barra station');
  const context: Context = {
    api,
    eventId,
    menu,
    tables,
    barStationId: bar.id,
    members,
    collaborators: new Map(),
    customers: new Map(),
  };

  // Who serves which tables, and who is coming to play.
  const assigned: [MemberKey, readonly string[]][] = [
    ['pau', ['A1', 'A2', 'A3', 'A4', 'A5', 'B1', 'B2', 'B3', 'B4', 'B5']],
    ['biel', ['C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6']],
    ['ona', ['E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7']],
  ];
  for (const [key, labels] of assigned) {
    await api.call(Ignored, managerCaller, 'PUT', `/events/${eventId}/assignments`, {
      body: { memberId: members.get(key)?.id, tableIds: labels.map((label) => tableId(context, label)) },
    });
  }
  for (const [name, kind, allowance] of [
    ['DJ Sargantana', 'dj', 4],
    ['Els Calamars', 'band', 8],
    ['Equip de llums', 'crew', 6],
    ['Ajuntament', 'townHall', 2],
  ] as const) {
    const created = await api.call(Created, managerCaller, 'POST', `/events/${eventId}/collaborators`, {
      body: { name, kind, allowance },
    });
    context.collaborators.set(name, created.id);
  }
  await api.call(Ignored, managerCaller, 'POST', `/events/${eventId}/cash-boxes/${bar.cashBoxId}/float`, {
    body: { floatCents: 10_000 },
  });

  const start = Date.now();
  const at = async (minutesBefore: number) => {
    if (!options.realTime) return;
    const due = start + (NIGHT_MINUTES - minutesBefore) * 60_000;
    const wait = due - Date.now();
    if (wait > 0) {
      say(`  …${String(minutesBefore)} min before the screenshots (waiting ${String(Math.round(wait / 1000))} s)`);
      await sleep(wait);
    }
  };

  await at(NIGHT_MINUTES);
  say('The early part of the night: what has been handed over already');
  await earlyNight(context);
  // Out of popcorn by now, and of orange Fanta for the mixed drinks.
  await patchEntry(context, 'Crispetes', { availability: { kind: 'soldOut' } });
  await patchEntry(context, 'Combinat', { soldOutOptionIds: [optionId(context, 'Combinat', 'Fanta Taronja')] });

  // The open orders, oldest first: what the screenshots show.
  say('The open orders');
  await at(12);
  const nuria = await customerOrder(context, 'Núria', { kind: 'table', table: 'A4' }, [
    { entry: 'Birra', variant: 'Estrella', quantity: 2 },
    { entry: 'Bikini', variant: 'Pernil i formatge' },
  ]);
  await at(11);
  const carla = await customerOrder(context, 'Carla', { kind: 'pickup', table: 'D2' }, [
    { entry: 'Combinat', options: ['Rom', 'Coca-Cola'] },
    { entry: 'Refresc', variant: 'Coca-Cola Zero' },
  ]);
  await at(10);
  await customerOrder(context, 'Elna', { kind: 'table', table: 'C3' }, [
    { entry: 'Combinat', options: ['Ginebra', 'Tònica'], quantity: 2 },
    { entry: 'Patates xips', variant: 'Caseras' },
  ]);
  await at(9);
  const jager = await memberOrder(context, 'biel', { kind: 'table', table: 'D4' }, [
    { entry: 'Xarrup', options: ['Jäger'], quantity: 4 },
    { entry: 'Aigua', quantity: 2 },
  ]);
  await pay(context, 'biel', jager, 'externalTerminal');
  await ready(context, nuria, ['Birra']);
  await at(8);
  await ready(context, carla);
  const marc = await customerOrder(context, 'Marc', { kind: 'pickup' }, [
    { entry: 'Bikini', variant: 'Nutella' },
    { entry: 'Refresc', variant: 'Fanta Llimona' },
  ]);
  await take(context, 'pau', [nuria]);
  await at(7);
  await handOver(context, 'pau', nuria, ['Birra']);
  await pay(context, 'pau', nuria, 'cash', 2000);
  const pauB3 = await memberOrder(context, 'pau', { kind: 'table', table: 'B3' }, [
    { entry: 'Clara', quantity: 3 },
    { entry: 'Refresc', variant: 'Coca-Cola' },
    { entry: 'Bikini', variant: 'Formatge', quantity: 2 },
  ]);
  const wine = await customerOrder(context, 'Gerard', { kind: 'table', table: 'E2' }, [
    { entry: 'Vi blanc', quantity: 2 },
    { entry: 'Palitos, fuet i formatge' },
  ]);
  await at(6);
  await ready(context, jager);
  const pol = await customerOrder(context, 'Pol', { kind: 'pickup' }, [
    { entry: 'Birra', variant: 'Daura', quantity: 2 },
  ]);
  // The cards get cheaper from the third game on.
  await patchEntry(context, 'Cartró normal', {
    prices: { variants: [{ variantId: variantId(context, 'Cartró normal'), priceCents: 1000 }] },
    priceLabel: 'Des de la Quina 3',
  });
  await at(5);
  await customerOrder(context, 'Laia', { kind: 'table', table: 'B1' }, [
    { entry: 'Combinat', options: ['Vodka', 'Fanta Llimona'] },
    { entry: 'Birra', variant: 'Estrella' },
    { entry: 'Patates xips', variant: 'Ruedas' },
  ]);
  const alex = await customerOrder(context, 'Àlex', { kind: 'pickup' }, [{ entry: 'Clara', quantity: 2 }]);
  await at(4);
  await ready(context, wine);
  const onaA1 = await memberOrder(context, 'ona', { kind: 'table', table: 'A1' }, [
    { entry: 'Aigua', quantity: 2, handOverNow: true },
    { entry: 'Combinat', options: ['Whisky', 'Coca-Cola'] },
  ]);
  await pay(context, 'ona', onaA1, 'cash', 1000);
  await customerOrder(context, 'Sara', { kind: 'pickup', table: 'E4' }, [
    { entry: 'Bikini', variant: 'Pernil' },
    { entry: 'Aigua' },
  ]);
  await at(3);
  await ready(context, marc);
  await take(context, 'ona', [wine]);
  await customerOrder(context, 'Jan', { kind: 'table', table: 'D5' }, [
    { entry: 'Xarrup', options: ['Rom'], quantity: 3 },
    { entry: 'Refresc', variant: 'Aquarius' },
  ]);
  await ready(context, alex);
  await at(2);
  await ready(context, pauB3);
  await customerOrder(context, 'Jordi', { kind: 'pickup' }, [{ entry: 'Combinat', options: ['Ginebra', 'Red Bull'] }]);
  await at(1);
  await ready(context, pol);
  const bielD1 = await memberOrder(context, 'biel', { kind: 'table', table: 'D1' }, [
    { entry: 'Birra', variant: 'Estrella', quantity: 4 },
    { entry: 'Barreja de fruits secs', quantity: 2 },
  ]);
  await pay(context, 'biel', bielD1, 'cash', 1500);
  await at(0);
  await customerOrder(context, 'Quim', { kind: 'table', table: 'A3' }, [
    { entry: 'Bikini', variant: 'Pernil' },
    { entry: 'Clara' },
  ]);
  // Few bikinis left by now, and Pau is on his way to B3.
  await patchEntry(context, 'Bikini', { availability: { kind: 'limited', remaining: 4 } });
  await take(context, 'pau', [pauB3]);

  return {
    eventId,
    slug: 'quina-prova',
    barStationId: bar.id,
    tables,
    members,
    customers: context.customers,
    endedAt: Date.now(),
  };
}

/**
 * The first hours, all handed over: sales at the bar, cards from the trays, deliveries and pickups, paid in cash or
 * on the bank's terminal, a cancelled order, a rejected one, a refund and some give-aways. They make the order
 * numbers reach the twenties, and fill the metrics and the cash boxes.
 */
async function earlyNight(context: Context): Promise<void> {
  // At the bar counter: sales on the spot, paid in cash.
  const counter: [MemberKey, readonly Pick[], number][] = [
    ['jana', [{ entry: 'Birra', variant: 'Estrella', quantity: 2 }], 1000],
    [
      'arnau',
      [
        { entry: 'Combinat', options: ['Ginebra', 'Tònica'] },
        { entry: 'Refresc', variant: 'Nestea' },
      ],
      1000,
    ],
    ['jana', [{ entry: 'Clara', quantity: 3 }], 1000],
    ['arnau', [{ entry: 'Xarrup', options: ['Vodka'], quantity: 2 }], 500],
    [
      'jana',
      [
        { entry: 'Bikini', variant: 'Pernil i formatge', quantity: 2 },
        { entry: 'Aigua', quantity: 2 },
      ],
      2000,
    ],
    ['arnau', [{ entry: 'Vi blanc', quantity: 2 }], 1000],
    ['jana', [{ entry: 'Combinat', options: ['Rom', 'Coca-Cola'], quantity: 2 }], 1000],
  ];
  for (const [by, picks, tendered] of counter) {
    const order = await memberOrder(context, by, { kind: 'onTheSpot' }, picks, { atBar: true });
    await pay(context, by, order, 'cash', tendered);
  }
  // The manager lends a hand at the counter too, from her phone.
  for (const [picks, tendered] of [
    [[{ entry: 'Cartró normal', quantity: 2 }, { entry: 'Cartró especial' }], 5000],
    [[{ entry: 'Combinat', options: ['Vodka', 'Red Bull'] }, { entry: 'Aigua' }], 1000],
    [[{ entry: 'Birra', variant: 'Estrella', quantity: 3 }], 1000],
  ] as const satisfies readonly (readonly [readonly Pick[], number])[]) {
    const order = await memberOrder(context, 'martina', { kind: 'onTheSpot' }, picks, { atBar: true });
    await pay(context, 'martina', order, 'cash', tendered);
  }
  // A reusable cup, as a custom amount, and the DJ's and the band's drinks, given away.
  const cups = await memberOrder(context, 'jana', { kind: 'onTheSpot' }, [{ entry: 'Birra', variant: 'Daura' }], {
    atBar: true,
    customAmount: ['Got reutilitzable', 100],
  });
  await pay(context, 'jana', cups, 'cash', 500);
  await memberOrder(
    context,
    'arnau',
    { kind: 'onTheSpot' },
    [
      {
        entry: 'Birra',
        variant: 'Estrella',
        quantity: 2,
        giveAway: { reason: 'collaborator', collaborator: 'DJ Sargantana' },
      },
    ],
    { atBar: true },
  );
  await memberOrder(
    context,
    'jana',
    { kind: 'onTheSpot' },
    [{ entry: 'Aigua', quantity: 4, giveAway: { reason: 'collaborator', collaborator: 'Els Calamars' } }],
    { atBar: true },
  );
  await memberOrder(
    context,
    'jana',
    { kind: 'onTheSpot' },
    [{ entry: 'Refresc', variant: 'Coca-Cola', giveAway: { reason: 'member' } }],
    {
      atBar: true,
    },
  );

  // Cards from Ona's tray, on the spot.
  for (const [quantity, method] of [
    [2, 'cash'],
    [1, 'cash'],
    [3, 'externalTerminal'],
    [2, 'cash'],
    [4, 'externalTerminal'],
  ] as const) {
    const cards = await memberOrder(context, 'ona', { kind: 'onTheSpot' }, [
      { entry: 'Cartró normal', quantity },
      { entry: 'Cartró especial' },
    ]);
    await pay(context, 'ona', cards, method, 5000);
  }

  // Customers at their tables and at the bar, with order numbers: placed, prepared, handed over, paid.
  const customers: [string | undefined, Where, readonly Pick[], MemberKey, 'cash' | 'externalTerminal'][] = [
    ['Marta', { kind: 'table', table: 'A2' }, [{ entry: 'Birra', variant: 'Estrella', quantity: 2 }], 'pau', 'cash'],
    [undefined, { kind: 'pickup' }, [{ entry: 'Refresc', variant: 'Fanta Llimona', quantity: 2 }], 'jana', 'cash'],
    [
      'Joan',
      { kind: 'table', table: 'C1' },
      [{ entry: 'Combinat', options: ['Whisky', 'Coca-Cola'] }],
      'biel',
      'externalTerminal',
    ],
    [
      'Aina',
      { kind: 'table', table: 'B5' },
      [
        { entry: 'Clara', quantity: 2 },
        { entry: 'Patates xips', variant: 'Ruedas' },
      ],
      'pau',
      'cash',
    ],
    ['Roger', { kind: 'pickup' }, [{ entry: 'Bikini', variant: 'Nutella', quantity: 2 }], 'jana', 'cash'],
    [
      undefined,
      { kind: 'table', table: 'E1' },
      [{ entry: 'Vi blanc' }, { entry: 'Barreja de fruits secs' }],
      'ona',
      'cash',
    ],
    ['Clàudia', { kind: 'table', table: 'D3' }, [{ entry: 'Xarrup', options: ['Jäger'], quantity: 3 }], 'biel', 'cash'],
    ['Nil', { kind: 'pickup' }, [{ entry: 'Birra', variant: 'Daura', quantity: 3 }], 'arnau', 'externalTerminal'],
    [
      'Paula',
      { kind: 'table', table: 'A5' },
      [{ entry: 'Combinat', options: ['Vodka', 'Red Bull'] }, { entry: 'Aigua' }],
      'pau',
      'cash',
    ],
    [
      'Eric',
      { kind: 'table', table: 'C4' },
      [{ entry: 'Palitos, fuet i formatge' }, { entry: 'Birra', variant: 'Estrella', quantity: 2 }],
      'biel',
      'cash',
    ],
    [
      undefined,
      { kind: 'pickup' },
      [
        { entry: 'Refresc', variant: 'Aquarius' },
        { entry: 'Crispetes', quantity: 2 },
      ],
      'jana',
      'cash',
    ],
    [
      'Mireia',
      { kind: 'table', table: 'B2' },
      [{ entry: 'Combinat', options: ['Ginebra', 'Tònica'], quantity: 2 }],
      'pau',
      'externalTerminal',
    ],
    [
      'Oriol',
      { kind: 'table', table: 'E3' },
      [
        { entry: 'Bikini', variant: 'Pernil', quantity: 2 },
        { entry: 'Clara', quantity: 2 },
      ],
      'ona',
      'cash',
    ],
    [
      'Berta',
      { kind: 'pickup', table: 'D5' },
      [{ entry: 'Combinat', options: ['Rom', 'Coca-Cola Zero'] }],
      'jana',
      'cash',
    ],
  ];
  const handed: Order[] = [];
  for (const [name, where, picks, by, method] of customers) {
    const order = await customerOrder(context, name, where, picks);
    await ready(context, order);
    if (where.kind === 'table') await take(context, by, [order]);
    await pay(context, by, order, method, 5000);
    handed.push(await handOver(context, by, order));
  }

  // Members' own orders at tables, paid as they're taken.
  const members: [MemberKey, string, readonly Pick[]][] = [
    [
      'pau',
      'A1',
      [
        { entry: 'Birra', variant: 'Estrella', quantity: 4 },
        { entry: 'Patates xips', variant: 'Caseras', quantity: 2 },
      ],
    ],
    ['biel', 'D2', [{ entry: 'Combinat', options: ['Ginebra', 'Tònica'], quantity: 3 }]],
    [
      'ona',
      'E5',
      [
        { entry: 'Refresc', variant: 'Coca-Cola', quantity: 2 },
        { entry: 'Bikini', variant: 'Formatge' },
      ],
    ],
  ];
  for (const [by, table, picks] of members) {
    const order = await memberOrder(context, by, { kind: 'table', table }, picks);
    await pay(context, by, order, 'cash', 5000);
    await ready(context, order);
    await take(context, by, [order]);
    await handOver(context, by, order);
  }

  // One cancelled by the customer, one the bar couldn't make.
  const changedMind = await customerOrder(context, 'Pere', { kind: 'pickup' }, [{ entry: 'Clara' }]);
  const pere = context.customers.get('Pere');
  if (pere !== undefined) {
    await context.api.call(
      Ignored,
      { kind: 'customer', token: pere.token },
      'POST',
      `/events/${context.eventId}/orders/${pere.orderId}/cancel`,
      { body: {}, ifMatch: changedMind.version },
    );
  }
  const rejected = await customerOrder(context, undefined, { kind: 'table', table: 'B4' }, [
    { entry: 'Combinat', options: ['Jäger', 'Red Bull'], quantity: 4 },
  ]);
  await command(
    context,
    'martina',
    rejected,
    'reject',
    { reason: 'Són molts combinats: passa per la barra, si us plau.' },
    rejected.version,
  );

  // A spilt drink: the manager gives back the combinat, in cash.
  const paula = handed.find((order) => order.id === context.customers.get('Paula')?.orderId);
  if (paula !== undefined) {
    const current = await latest(context, paula);
    const combinat = entryNamed(context, 'Combinat').id;
    const lineIds = current.lines.filter((item) => item['menuEntryId'] === combinat).map((item) => item.id);
    await context.api.call(
      Ignored,
      memberCaller(context, 'martina'),
      'POST',
      `/events/${context.eventId}/orders/${current.id}/refunds`,
      {
        body: { kind: 'lines', lineIds, reason: 'complaint', note: 'Se li ha vessat el combinat' },
        ifMatch: current.version,
      },
    );
  }
}
