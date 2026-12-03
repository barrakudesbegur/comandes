/**
 * The selling feature's mutations (ARCHITECTURE.md › Data), registered at startup through src/features/mutations.ts.
 * Every one is optimistic where that's safe, carries its Idempotency-Key in its persisted variables, and names the
 * acting member it was tapped for (shared devices), so a change queued offline keeps who did it.
 *
 * A charge's target is an order, or a sale whose order goes with it (charge/sale.ts): each call on a sale sends the
 * order first with the sale's own key, which creates it once and replays it after.
 */
import type { QueryClient } from '@tanstack/react-query';

import {
  cents,
  lineStockClaims,
  linkedStockItems,
  parseId,
  reserveStock,
  reserveStockItems,
  withStockAvailability,
  sameCollaboratorName,
  type Cents,
  type CollaboratorId,
  type CollaboratorKind,
  type EventId,
  type GiveAwayInput,
  type MemberId,
  type OrderId,
  type PaymentId,
  type StockClaim,
} from '@comandes/domain';

import {
  defineMutation,
  errorMessage,
  keys,
  newIdempotencyKey,
  queryClient,
  takeSnapshot,
  toApiError,
  upsertOrder,
  type ApiError,
  type Collaborator,
  type Menu,
  type Order,
  type StockItem,
} from '@/api';
import type { QuerySnapshot } from '@/api/mutation-core';
import { haptics } from '@/platform/haptics';
import { toast } from '@/ui/toast-store';

import { applyGiveAway, applyPayment, applyPendingPayment, giveAwayLines } from './charge/order-patch.ts';
import type { SaleOrder } from './charge/sale.ts';
import { sellingApi } from './data/source.ts';
import { soldOutMessage } from './menu/stock.ts';

export type ChargeTarget =
  | { readonly kind: 'order'; readonly eventId: EventId; readonly orderId: OrderId }
  | { readonly kind: 'sale'; readonly sale: SaleOrder };

type Payment = Order['payments'][number];

interface Acting {
  /** Shared devices: the member picked when this was tapped. */
  readonly actingMember?: MemberId;
}

function callOptions(idempotencyKey: string, input: Acting): { idempotencyKey: string; actingMember?: MemberId } {
  return input.actingMember === undefined ? { idempotencyKey } : { idempotencyKey, actingMember: input.actingMember };
}

export function targetEventId(target: ChargeTarget): EventId {
  return target.kind === 'order' ? target.eventId : target.sale.eventId;
}

/** The order to pay: the one given, or the sale's, created now or replayed. */
async function ensureOrder(target: ChargeTarget, input: Acting): Promise<{ orderId: OrderId; created?: Order }> {
  if (target.kind === 'order') return { orderId: target.orderId };
  const { sale } = target;
  const { order } = await sellingApi().orders.create(
    { params: { eventId: sale.eventId }, body: sale.body },
    callOptions(sale.orderKey, input),
  );
  return { orderId: order.id, created: order };
}

/**
 * The sale's stock counts down at once: limited entries («Queden 8» → «Queden 7») and the stock items its variants and
 * options take from (the Nestea cans, shared by Refresc and Combinat), with what the menu shows from them. A failure
 * puts them back.
 */
async function reserveOptimistically(client: QueryClient, sale: SaleOrder) {
  const menuKey = keys.event.menu(sale.eventId);
  const itemsKey = keys.event.stockItems(sale.eventId);
  await Promise.all([client.cancelQueries({ queryKey: menuKey }), client.cancelQueries({ queryKey: itemsKey })]);
  const snapshot = takeSnapshot(client, menuKey, itemsKey);
  const menu = client.getQueryData<Menu>(menuKey);
  if (menu === undefined) return snapshot;
  const entryOf = (id: string) => menu.entries.find((entry) => entry.id === id);
  const lines = sale.body.lines.flatMap((line) => {
    const menuEntryId = line.kind === 'menuEntry' ? parseId('menuEntry', line.menuEntryId) : undefined;
    return menuEntryId === undefined || line.kind !== 'menuEntry' ? [] : [{ ...line, menuEntryId }];
  });
  const reserved = reserveStock((id) => entryOf(id)?.availability, lines, 'member');
  const after = new Map(reserved.ok ? reserved.value.map((change) => [change.menuEntryId, change.after]) : []);
  let entries = menu.entries.map((entry) => {
    const availability = after.get(entry.id);
    return availability === undefined ? entry : { ...entry, availability };
  });
  const items = client.getQueryData<StockItem[]>(itemsKey);
  if (items !== undefined) {
    const claims: StockClaim[] = lines.flatMap((line) => {
      const entry = entryOf(line.menuEntryId);
      const variantId = entry?.variants.find((variant) => variant.id === line.variantId)?.id;
      if (entry === undefined || variantId === undefined) return [];
      const options = entry.optionGroups.flatMap((group) => group.options);
      const optionIds = options.filter((option) => line.optionIds.includes(option.id)).map((o) => o.id);
      return lineStockClaims(entry, variantId, optionIds, line.quantity);
    });
    const taken = reserveStockItems((id) => items.find((item) => item.id === id), claims);
    if (taken.ok && taken.value.length > 0) {
      const counts = new Map(taken.value.map((change) => [change.stockItemId, change.after]));
      const next = items.map((item) => {
        const remaining = counts.get(item.id);
        return remaining === undefined ? item : { ...item, remaining, version: item.version + 1 };
      });
      client.setQueryData<StockItem[]>(itemsKey, next);
      const itemOf = (id: string) => next.find((item) => item.id === id);
      entries = entries.map((entry) =>
        [...linkedStockItems(entry)].some((id) => counts.has(id)) ? withStockAvailability(entry, itemOf) : entry,
      );
    }
  }
  client.setQueryData<Menu>(menuKey, { ...menu, entries });
  return snapshot;
}

// «Invitació» to a collaborator -----------------------------------------------------------------------------------

/**
 * A collaborator added with a give-away («+ Nou»): created first, once (its own Idempotency-Key), so a give-away
 * queued offline adds them when it goes. Until then it shows under `localId`.
 */
export interface NewCollaborator {
  readonly localId: CollaboratorId;
  readonly key: string;
  readonly name: string;
  readonly kind: CollaboratorKind;
}

/** The new collaborator's id: created now, replayed, or the one already on the list with that name. */
async function ensureCollaborator(eventId: EventId, adding: NewCollaborator, input: Acting): Promise<CollaboratorId> {
  try {
    const created = await sellingApi().collaborators.create(
      { params: { eventId }, body: { name: adding.name, kind: adding.kind } },
      callOptions(adding.key, input),
    );
    return created.id;
  } catch (error) {
    const problem = toApiError(error);
    if (!problem.is('conflict')) throw problem;
    // Someone added the same name meanwhile: that's who it is.
    const { items } = await sellingApi().collaborators.list({ params: { eventId } });
    const found = items.find((candidate) => sameCollaboratorName(candidate.name, adding.name));
    if (found === undefined) throw problem;
    return found.id;
  }
}

/** A give-away with its new collaborator's real id in place of the local one. */
function withCollaborator<T extends { readonly collaboratorId?: string }>(
  giveAway: T,
  id: CollaboratorId,
): T & { readonly collaboratorId: CollaboratorId } {
  return { ...giveAway, collaboratorId: id };
}

/**
 * «Queden 3» goes down at once: the collaborator's `used` grows by the units given, and a new one shows under its
 * local id. The server's `collaborator.updated` (or the read after) settles it.
 */
async function countForCollaborator(
  client: QueryClient,
  eventId: EventId,
  giveAway: GiveAwayInput,
  units: number,
  adding: NewCollaborator | undefined,
) {
  const key = keys.event.collaborators(eventId);
  await client.cancelQueries({ queryKey: key });
  const snapshot = takeSnapshot(client, key);
  const now = new Date().toISOString();
  client.setQueryData<Collaborator[]>(key, (items) => {
    const list = items ?? [];
    if (adding !== undefined) {
      const local: Collaborator = {
        id: adding.localId,
        name: adding.name,
        kind: adding.kind,
        used: units,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      return [...list, local].sort((a, b) => a.name.localeCompare(b.name, 'ca'));
    }
    return list.map((item) => (item.id === giveAway.collaboratorId ? { ...item, used: item.used + units } : item));
  });
  return snapshot;
}

/** One snapshot of several, so a rollback puts every part back. */
function joinSnapshots(...snapshots: readonly (QuerySnapshot | undefined)[]): QuerySnapshot {
  return { entries: snapshots.flatMap((snapshot) => snapshot?.entries ?? []) };
}

/** The units a sale gives away (every line, when it's an «Invitació»). */
function givenUnits(sale: SaleOrder): number {
  return sale.body.lines.reduce(
    (total, line) => total + (line.giveAway === undefined ? 0 : line.kind === 'menuEntry' ? line.quantity : 1),
    0,
  );
}

/** Patches a cached order (its detail and the open list) the way the server will. */
async function patchOrder(client: QueryClient, eventId: EventId, orderId: OrderId, patch: (order: Order) => Order) {
  const detail = keys.orders.detail(eventId, orderId);
  const open = keys.orders.open(eventId);
  await Promise.all([client.cancelQueries({ queryKey: detail }), client.cancelQueries({ queryKey: open })]);
  const snapshot = takeSnapshot(client, detail, open);
  client.setQueryData<Order>(detail, (order) => (order === undefined ? order : patch(order)));
  client.setQueryData<Order[]>(open, (orders) => orders?.map((order) => (order.id === orderId ? patch(order) : order)));
  return snapshot;
}

/**
 * An order refused because something ran out («Ja no queda Nestea») or its price changed («Ara és «Des de la Quina
 * 4»»), with the warning haptic (neither is a failure), and the menu and stock read again. A changed price label goes
 * into the menu at once, so the cart's lines take it (`useCartFollowsMenu`). Anything else is left to the screen
 * (`null`).
 */
function orderProblem(error: ApiError, eventId: EventId): null {
  const problem = error.problem;
  if (problem?.code === 'priceChanged' && problem.lines !== undefined) {
    const relabelled = problem.lines;
    queryClient.setQueryData<Menu>(keys.event.menu(eventId), (menu) =>
      menu === undefined ? menu : { ...menu, entries: menu.entries.map((entry) => relabel(entry, relabelled)) },
    );
  }
  const menu = queryClient.getQueryData<Menu>(keys.event.menu(eventId));
  const message = saleProblemMessage(error, menu);
  if (message !== undefined) {
    haptics.warning();
    if (problem?.code === 'priceChanged') toast.show({ message, tone: 'info' });
    else toast.error(message);
    void queryClient.invalidateQueries({ queryKey: keys.event.menu(eventId) });
    void queryClient.invalidateQueries({ queryKey: keys.event.stockItems(eventId) });
  }
  return null;
}

/** An entry with the price label a `priceChanged` refusal says it has now (ADR 0013). */
function relabel(
  entry: Menu['entries'][number],
  lines: readonly { readonly menuEntryId: string; readonly priceLabel?: string | undefined }[],
): Menu['entries'][number] {
  const line = lines.find((candidate) => candidate.menuEntryId === entry.id);
  if (line === undefined) return entry;
  const { priceLabel: _old, ...rest } = entry;
  return line.priceLabel === undefined ? rest : { ...rest, priceLabel: line.priceLabel };
}

/**
 * «Ja no queda Nestea» for a sold-out refusal, from the menu as it is now, or what a price refusal says now («Ara és
 * «Des de la Quina 4»»); undefined for any other failure.
 */
export function saleProblemMessage(error: ApiError, menu: Menu | undefined): string | undefined {
  if (error.problem?.code === 'priceChanged') return errorMessage(error);
  return soldOutMessage(error.problem, (id) => menu?.entries.find((entry) => entry.id === id));
}

// «Cobrar després», and an «Invitació» on a sale ------------------------------------------------------------------

export interface PlaceOrderInput extends Acting {
  readonly sale: SaleOrder;
  /** The first time this sale is sent: count its stock down at once. */
  readonly reserve: boolean;
  /** An «Invitació» to a collaborator added right then («+ Nou»): created first, and named in every line. */
  readonly newCollaborator?: NewCollaborator;
  /** An «Invitació» to a collaborator: what to count against their allowance on screen. */
  readonly giveAway?: GiveAwayInput;
}

/** The sale's order body, with the new collaborator's real id once it exists. */
async function saleBody(input: PlaceOrderInput): Promise<SaleOrder['body']> {
  const { sale, newCollaborator } = input;
  if (newCollaborator === undefined) return sale.body;
  const id = await ensureCollaborator(sale.eventId, newCollaborator, input);
  return {
    ...sale.body,
    lines: sale.body.lines.map((line) =>
      line.giveAway === undefined ? line : { ...line, giveAway: withCollaborator(line.giveAway, id) },
    ),
  };
}

export const placeOrder = defineMutation({
  key: ['selling', 'placeOrder'],
  // The order's key is the sale's, not this call's: every send of the sale is the same request (charge/sale.ts).
  run: async (input: PlaceOrderInput) =>
    (
      await sellingApi().orders.create(
        { params: { eventId: input.sale.eventId }, body: await saleBody(input) },
        callOptions(input.sale.orderKey, input),
      )
    ).order,
  optimistic: async (client, input) => {
    const reserved = input.reserve ? await reserveOptimistically(client, input.sale) : undefined;
    if (input.giveAway?.reason !== 'collaborator') return reserved;
    const counted = await countForCollaborator(
      client,
      input.sale.eventId,
      input.giveAway,
      givenUnits(input.sale),
      input.newCollaborator,
    );
    return joinSnapshots(reserved, counted);
  },
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
  invalidate: (input) =>
    input.giveAway?.reason === 'collaborator' ? [keys.event.collaborators(input.sale.eventId)] : [],
  errorMessage: (error, input) => orderProblem(error, input.sale.eventId),
});

// Cash and the datàfon: they succeed at once, so they're optimistic ----------------------------------------------

export type ImmediatePayment =
  | { readonly method: 'cash'; readonly amountCents: Cents; readonly tenderedCents?: Cents }
  | { readonly method: 'externalTerminal'; readonly amountCents: Cents };

export interface TakePaymentInput extends Acting {
  readonly target: ChargeTarget;
  readonly payment: ImmediatePayment;
  readonly reserve: boolean;
}

export interface TakePaymentResult {
  readonly orderId: OrderId;
  readonly created: Order | undefined;
  readonly payment: Payment;
  readonly change:
    | {
        readonly changeCents: Cents;
        readonly pieces: readonly {
          readonly valueCents: Cents;
          readonly kind: 'note' | 'coin';
          readonly count: number;
        }[];
      }
    | undefined;
}

export const takePayment = defineMutation({
  key: ['selling', 'takePayment'],
  run: async (input: TakePaymentInput, { idempotencyKey }): Promise<TakePaymentResult> => {
    const { orderId, created } = await ensureOrder(input.target, input);
    const eventId = targetEventId(input.target);
    const result = await sellingApi().payments.create(
      { params: { eventId, orderId }, body: input.payment },
      callOptions(idempotencyKey, input),
    );
    return { orderId, created, payment: result.payment, change: result.change };
  },
  optimistic: (client, input) => {
    const { target } = input;
    if (target.kind === 'order') {
      return patchOrder(client, target.eventId, target.orderId, (order) =>
        applyPayment(order, input.payment.amountCents),
      );
    }
    return input.reserve ? reserveOptimistically(client, target.sale) : Promise.resolve(undefined);
  },
  onSuccess: (client, result, input) => {
    if (result.created !== undefined) {
      upsertOrder(client, applyPayment(result.created, input.payment.amountCents, result.payment));
    }
  },
  invalidate: (input) => {
    const target = input.target;
    return target.kind === 'order' ? [keys.orders.detail(target.eventId, target.orderId)] : [];
  },
  errorMessage: (error, input) => orderProblem(error, targetEventId(input.target)),
});

// «Invitació» on an order: every line given away -------------------------------------------------------------------

export interface GiveAwayOrderInput extends Acting {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  /** «A qui?»: the reason, and the collaborator or member it went to. */
  readonly giveAway: GiveAwayInput;
  /** A collaborator added right then («+ Nou»): created first. */
  readonly newCollaborator?: NewCollaborator;
  /** Their name, for the optimistic mark. */
  readonly collaboratorName?: string;
  /** Who it's recorded for, for the optimistic mark (the server records it from the session). */
  readonly memberId: MemberId;
  readonly at: string;
}

export const giveAwayOrder = defineMutation({
  key: ['selling', 'giveAwayOrder'],
  run: async (input: GiveAwayOrderInput, { idempotencyKey }) => {
    const params = { eventId: input.eventId, orderId: input.orderId };
    const body =
      input.newCollaborator === undefined
        ? input.giveAway
        : withCollaborator(input.giveAway, await ensureCollaborator(input.eventId, input.newCollaborator, input));
    let order = await sellingApi().orders.get({ params });
    // One call per line, each guarded by the version the last one returned; each line has its own key, derived
    // from this call's, so a retry after a drop replays the lines already given away.
    for (const [index, line] of giveAwayLines(order).entries()) {
      const result = await sellingApi().orders.giveAwayLine(
        { params: { ...params, lineId: line.id }, body },
        { ...callOptions(`${idempotencyKey}.${String(index)}`, input), ifMatch: order },
      );
      order = result.order;
    }
    return order;
  },
  optimistic: async (client, input) => {
    const cached = client.getQueryData<Order>(keys.orders.detail(input.eventId, input.orderId));
    const units = cached === undefined ? 0 : giveAwayLines(cached).reduce((total, line) => total + line.quantity, 0);
    const patched = await patchOrder(client, input.eventId, input.orderId, (order) =>
      applyGiveAway(order, {
        ...input.giveAway,
        ...(input.newCollaborator === undefined ? {} : { collaboratorId: input.newCollaborator.localId }),
        ...(input.collaboratorName === undefined ? {} : { collaboratorName: input.collaboratorName }),
        memberId: input.memberId,
        at: input.at,
      }),
    );
    if (input.giveAway.reason !== 'collaborator') return patched;
    const counted = await countForCollaborator(client, input.eventId, input.giveAway, units, input.newCollaborator);
    return joinSnapshots(patched, counted);
  },
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
  invalidate: (input) => (input.giveAway.reason === 'collaborator' ? [keys.event.collaborators(input.eventId)] : []),
});

// Tap to Pay: no optimism, honest pending states --------------------------------------------------------------------

export interface StartCardPaymentInput extends Acting {
  readonly target: ChargeTarget;
  readonly amountCents: Cents;
  /** A card intent prepared ahead for this amount (prepared-card.ts): attached instead of a new one (Apple 5.6). */
  readonly paymentIntentId?: string;
}

export interface StartCardPaymentResult {
  readonly orderId: OrderId;
  readonly created: Order | undefined;
  readonly payment: Payment;
  readonly clientSecret: string;
}

export const startCardPayment = defineMutation({
  key: ['selling', 'startCardPayment'],
  run: async (input: StartCardPaymentInput, { idempotencyKey }): Promise<StartCardPaymentResult> => {
    const { orderId, created } = await ensureOrder(input.target, input);
    const eventId = targetEventId(input.target);
    const result = await sellingApi().payments.create(
      {
        params: { eventId, orderId },
        body: {
          method: 'tapToPay',
          amountCents: input.amountCents,
          ...(input.paymentIntentId === undefined ? {} : { paymentIntentId: input.paymentIntentId }),
        },
      },
      callOptions(idempotencyKey, input),
    );
    const clientSecret = result.terminal?.clientSecret;
    if (clientSecret === undefined) throw new Error('A Tap to Pay payment came back without its client secret');
    return { orderId, created, payment: result.payment, clientSecret };
  },
  onSuccess: (client, result, input) => {
    if (result.created !== undefined) {
      upsertOrder(client, applyPendingPayment(result.created, result.payment));
      return;
    }
    const eventId = targetEventId(input.target);
    client.setQueryData<Order>(keys.orders.detail(eventId, result.orderId), (order) =>
      order === undefined ? order : applyPendingPayment(order, result.payment),
    );
  },
  // The Tap to Pay panel says what went wrong itself.
  errorMessage: () => null,
  retries: 1,
});

/**
 * A card intent for the amount, made while the charge sheet shows the methods, so the press goes straight to Apple's
 * screen (Apple 5.6; prepared-card.ts). A plain call, not a mutation: it's background work, useless once the sheet
 * moves on, and never persisted.
 */
export async function prepareCardIntent(
  input: Acting & { readonly eventId: EventId; readonly amountCents: Cents },
): Promise<{ readonly paymentIntentId: string; readonly clientSecret: string; readonly expiresAt: string }> {
  return sellingApi().payments.prepareCardIntent(
    { params: { eventId: input.eventId }, body: { amountCents: input.amountCents } },
    callOptions(newIdempotencyKey(), input),
  );
}

/** Drops a prepared card intent nobody will press (best effort: the API cancels it by itself after 15 minutes). */
export async function cancelCardIntent(
  input: Acting & { readonly eventId: EventId; readonly paymentIntentId: string },
): Promise<void> {
  await sellingApi().payments.cancelCardIntent(
    { params: { eventId: input.eventId, paymentIntentId: input.paymentIntentId } },
    input.actingMember === undefined ? {} : { actingMember: input.actingMember },
  );
}

export interface CancelCardPaymentInput extends Acting {
  readonly eventId: EventId;
  readonly orderId: OrderId;
  readonly paymentId: PaymentId;
}

/** A Tap to Pay the customer walked away from: the pending payment goes, so nothing stays half-charged. */
export const cancelCardPayment = defineMutation({
  key: ['selling', 'cancelCardPayment'],
  run: (input: CancelCardPaymentInput, { idempotencyKey }) =>
    sellingApi().payments.cancel(
      { params: { eventId: input.eventId, orderId: input.orderId, paymentId: input.paymentId } },
      callOptions(idempotencyKey, input),
    ),
  onSuccess: (client, order) => {
    upsertOrder(client, order);
  },
  errorMessage: () => null,
  scope: null,
});

/**
 * The card was charged on this phone (the Terminal SDK said so): the order counts it as paid until the server's
 * webhook update arrives on the socket. A cache patch, not a request.
 */
export function noteCardPaid(client: QueryClient, eventId: EventId, orderId: OrderId, paymentId: PaymentId): void {
  const settle = (order: Order): Order => {
    const payment = order.payments.find((candidate) => candidate.id === paymentId);
    if (payment?.status !== 'pending') return order;
    const settled = applyPayment(order, payment.amountCents);
    return {
      ...settled,
      payments: order.payments.map((candidate) =>
        candidate.id === paymentId ? { ...candidate, status: 'succeeded' } : candidate,
      ),
      money: { ...settled.money, pendingCents: cents(Math.max(0, order.money.pendingCents - payment.amountCents)) },
    };
  };
  client.setQueryData<Order>(keys.orders.detail(eventId, orderId), (order) =>
    order === undefined ? order : settle(order),
  );
  client.setQueryData<Order[]>(keys.orders.open(eventId), (orders) =>
    orders?.map((order) => (order.id === orderId ? settle(order) : order)),
  );
}

// «QR per pagar» ------------------------------------------------------------------------------------------------------

export interface IssuePayLinkInput extends Acting {
  readonly target: ChargeTarget;
}

export interface IssuePayLinkResult {
  readonly orderId: OrderId;
  readonly created: Order | undefined;
  readonly url: string;
  readonly expiresAt: string;
}

export const issuePayLink = defineMutation({
  key: ['selling', 'issuePayLink'],
  run: async (input: IssuePayLinkInput, { idempotencyKey }): Promise<IssuePayLinkResult> => {
    const { orderId, created } = await ensureOrder(input.target, input);
    const eventId = targetEventId(input.target);
    const link = await sellingApi().orders.createPayLink(
      { params: { eventId, orderId } },
      callOptions(idempotencyKey, input),
    );
    return { orderId, created, url: link.url, expiresAt: link.expiresAt };
  },
  onSuccess: (client, result) => {
    if (result.created !== undefined) upsertOrder(client, result.created);
  },
  errorMessage: () => null,
  retries: 1,
});
