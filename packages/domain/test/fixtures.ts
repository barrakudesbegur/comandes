import {
  type Availability,
  type CategoryId,
  cents,
  createIdFactory,
  createOrder,
  type EventId,
  type Id,
  type IdKind,
  type LineInput,
  type MenuEntry,
  type MenuEntryId,
  type MemberId,
  type NewOrderInput,
  type Order,
  type PaymentRecord,
  priceOrder,
  type ProductId,
  type RefundRecord,
  type StationId,
  type TableId,
  isTableId,
  type Timestamp,
  vatRate,
} from '../src/index.ts';

/** Deterministic ids: a fixed clock and a counter for randomness. */
export function idFactory(): <K extends IdKind>(kind: K) => Id<K> {
  let counter = 0;
  return createIdFactory({
    now: () => Date.UTC(2026, 11, 27, 20, 0, 0),
    randomBytes: (length) => {
      counter += 1;
      const bytes = new Uint8Array(length);
      bytes[0] = counter % 256;
      return bytes;
    },
  });
}

export const id = idFactory();

export const NOW: Timestamp = '2026-12-27T20:00:00.000Z';
export const LATER: Timestamp = '2026-12-27T20:05:00.000Z';

export const EVENT: EventId = id('event');
export const BAR: StationId = id('station');
export const KITCHEN: StationId = id('station');
export const DRINKS: CategoryId = id('category');
export const MEMBER: MemberId = id('member');
export const OTHER_MEMBER: MemberId = id('member');

/** A single-variant entry: Cervesa, 3 €. */
export function beer(overrides: Partial<MenuEntry> = {}): MenuEntry {
  return {
    id: id('menuEntry'),
    productId: id('product'),
    categoryId: DRINKS,
    stationId: BAR,
    name: 'Cervesa',
    alcohol: true,
    vatRate: vatRate(10),
    allowNotes: false,
    customerVisible: true,
    sortOrder: 1,
    availability: { kind: 'available' },
    variants: [{ id: id('variant'), name: 'Canya', priceCents: cents(300) }],
    optionGroups: [],
    combinations: [],
    ...overrides,
  };
}

/** A combinat: two variants, a required mixer (1 pick) and optional extras (up to 2). */
export function combinat(overrides: Partial<MenuEntry> = {}): MenuEntry {
  return {
    id: id('menuEntry'),
    productId: id('product'),
    categoryId: DRINKS,
    stationId: BAR,
    name: 'Combinat',
    alcohol: true,
    vatRate: vatRate(10),
    allowNotes: true,
    customerVisible: true,
    sortOrder: 2,
    availability: { kind: 'available' },
    variants: [
      { id: id('variant'), name: 'Gin', priceCents: cents(700) },
      { id: id('variant'), name: 'Rom', priceCents: cents(650) },
    ],
    optionGroups: [
      {
        id: id('optionGroup'),
        name: 'Amb què?',
        min: 1,
        max: 1,
        options: [
          { id: id('option'), name: 'Tònica', priceDeltaCents: cents(0), soldOut: false },
          { id: id('option'), name: 'Red Bull', priceDeltaCents: cents(150), soldOut: false },
        ],
      },
      {
        id: id('optionGroup'),
        name: 'Extres',
        min: 0,
        max: 2,
        options: [
          { id: id('option'), name: 'Llimona', priceDeltaCents: cents(0), soldOut: false },
          { id: id('option'), name: 'Gel extra', priceDeltaCents: cents(50), soldOut: false },
          { id: id('option'), name: 'Rodanxa', priceDeltaCents: cents(20), soldOut: false },
        ],
      },
    ],
    combinations: [],
    ...overrides,
  };
}

export function pizza(overrides: Partial<MenuEntry> = {}): MenuEntry {
  return {
    ...beer(),
    id: id('menuEntry'),
    productId: id('product') satisfies ProductId,
    name: 'Tall de pizza',
    alcohol: false,
    stationId: KITCHEN,
    allowNotes: true,
    variants: [{ id: id('variant'), name: 'Formatges', priceCents: cents(250) }],
    ...overrides,
  };
}

export function table(value: string): TableId {
  if (!isTableId(value)) throw new Error(`Not a table id: ${value}`);
  return value;
}

export function withAvailability(entry: MenuEntry, availability: Availability): MenuEntry {
  return { ...entry, availability };
}

export function menuOf(...entries: MenuEntry[]): (menuEntryId: MenuEntryId) => MenuEntry | undefined {
  const map = new Map(entries.map((entry) => [entry.id, entry]));
  return (menuEntryId) => map.get(menuEntryId);
}

export function line(
  entry: MenuEntry,
  quantity = 1,
  extra: Partial<Extract<LineInput, { kind: 'menuEntry' }>> = {},
): LineInput {
  const variant = entry.variants[0];
  if (variant === undefined) throw new Error('No variant');
  return { kind: 'menuEntry', menuEntryId: entry.id, variantId: variant.id, optionIds: [], quantity, ...extra };
}

/** Prices and creates an order, failing the test if either step fails. */
export function placeOrder(
  entries: readonly MenuEntry[],
  inputs: readonly LineInput[],
  options: Partial<Omit<NewOrderInput, 'lines' | 'now' | 'id' | 'eventId'>> & {
    readonly now?: Timestamp;
    /** The lines (by index) handed over as the order is placed: the tray (ADR 0010). */
    readonly handOverNow?: readonly number[];
  } = {},
): Order {
  const channel = options.channel ?? 'member';
  const priced = priceOrder(menuOf(...entries), inputs, { channel, defaultVatRate: vatRate(10) });
  if (!priced.ok) throw new Error(`Pricing failed: ${JSON.stringify(priced.error)}`);
  const created = createOrder({
    id: id('order'),
    eventId: EVENT,
    channel,
    handover: options.handover ?? { kind: 'pickup' },
    ...(options.paymentChoice === undefined ? {} : { paymentChoice: options.paymentChoice }),
    ...(options.handoverPayment === undefined ? {} : { handoverPayment: options.handoverPayment }),
    ...(options.onHold === undefined ? {} : { onHold: options.onHold }),
    ...(options.customerId === undefined ? {} : { customerId: options.customerId }),
    ...(options.placedBy === undefined ? {} : { placedBy: options.placedBy }),
    ...(options.stationsDoneAtOnce === undefined ? {} : { stationsDoneAtOnce: options.stationsDoneAtOnce }),
    ...(options.nonPreparingStations === undefined ? {} : { nonPreparingStations: options.nonPreparingStations }),
    lines: priced.value.lines.map((snapshot, index) => {
      const input = inputs[index];
      const giveAway =
        input?.giveAway === undefined ? undefined : { ...input.giveAway, memberId: MEMBER, at: options.now ?? NOW };
      return {
        ...snapshot,
        id: id('line'),
        ...(giveAway === undefined ? {} : { giveAway }),
        ...(options.handOverNow?.includes(index) === true ? { handOverNow: true } : {}),
      };
    }),
    now: options.now ?? NOW,
  });
  if (!created.ok) throw new Error(`Creating failed: ${JSON.stringify(created.error)}`);
  return created.value.order;
}

export function payment(
  amount: number,
  method: PaymentRecord['method'] = 'cash',
  overrides: Partial<PaymentRecord> = {},
): PaymentRecord {
  return { id: id('payment'), method, amountCents: cents(amount), status: 'succeeded', createdAt: NOW, ...overrides };
}

export function refund(
  paymentRecord: PaymentRecord,
  amount: number,
  overrides: Partial<RefundRecord> = {},
): RefundRecord {
  return {
    id: id('refund'),
    paymentId: paymentRecord.id,
    amountCents: cents(amount),
    status: 'succeeded',
    lineIds: [],
    ...overrides,
  };
}
