import { foldForSearch } from './member-search.ts';
import { isCents, type Cents } from './money.ts';

/**
 * Finding an order (the member app's «Cercar», docs/plan-order-finder.md). A member types what the customer or a
 * colleague says («la 23», «taula 12», «Laia», «21:15», «7,50 €», a bank's reference, «Pau») and gets every order of
 * the event that fits, best first. The app searches on the device, over the orders it holds, so results come with
 * each key, even on a weak signal (ADR 0007). This module is the rule: how a query is read, what each part of it
 * matches, and how results are ranked. It knows nothing about the API's shapes: the app describes each order as a
 * `SearchableOrder`, with the names, times and references already worked out.
 *
 * How a query is read, part by part (every part must match, like the member picker's words):
 * - **digits** («23»): the order with that number first, then a table with that label, then (from 4 digits) a
 *   payment's reference that contains them. Order numbers are compared whole: «2» never finds 20–29.
 * - «#23», «comanda 23», «núm. 23»: only the order number. «taula 12», «mesa 12»: only the table.
 * - **an amount** («7,50», «7.5», «7 €», «12€»): the order's total, or a payment or refund of exactly that.
 * - **a time** («21:15», «21h», «21h15»): orders placed (or handed over) within 15 minutes of it; «21h» or «21:» is
 *   the whole hour. Times are minutes of the day, so an event past midnight works («00:10» is near «23:55»).
 * - **words**: the start of a word of the customer's name, the table's label, the place, a member's name (who placed
 *   it, charged it, carried it, handed it over…), a line («gin», «estrella»), or (from 4 characters) part of a
 *   payment's reference. From 3 characters, also anywhere inside a name or a line. Accents and case don't count.
 * A keyword left at the end while typing («taula») is ignored until what follows it comes.
 */

/** Minutes either side of a typed time that still count as «at» it. */
export const ORDER_SEARCH_TIME_WINDOW_MINUTES = 15;

/** Digits or words this long can be part of a payment's reference (Redsys's are 12 characters, from 4 digits). */
export const ORDER_SEARCH_REFERENCE_MIN_LENGTH = 4;

/** Words this long also match inside names and lines, not only at the start of a word. */
const INSIDE_MIN_LENGTH = 3;

const MINUTES_PER_DAY = 24 * 60;

/** One part of a query, as read. */
export type OrderQueryPart =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'table'; readonly label: string }
  | { readonly kind: 'digits'; readonly value: number; readonly text: string }
  | { readonly kind: 'amount'; readonly cents: Cents }
  | {
      readonly kind: 'time';
      /** The window, in minutes of the day (it may wrap past midnight: `from` > `to`). */
      readonly from: number;
      readonly to: number;
      /** The minute typed, when one was («21:15»); a whole hour («21h») has none. */
      readonly at?: number;
    }
  | { readonly kind: 'word'; readonly text: string; readonly raw: string };

/** A moment of an order, as a minute of the event's day (the app converts from Europe/Madrid). */
export interface OrderMoment {
  readonly kind: 'placed' | 'handedOver';
  readonly minute: number;
}

/** A person tied to an order, and how: who placed it, charged it, carried it… The app picks the roles. */
export interface OrderPerson<Role extends string = string> {
  readonly name: string;
  readonly role: Role;
}

/** What search knows about one order. */
export interface SearchableOrder<Role extends string = string> {
  readonly number?: number;
  /** The table it goes to, or where a pickup's customer said they'd be. */
  readonly tableLabel?: string;
  /** A place described in words, instead of a table. */
  readonly place?: string;
  readonly customerName?: string;
  /** What its lines are called: line names (both forms), products, variants, options, a custom amount's description. */
  readonly lines: readonly string[];
  readonly people: readonly OrderPerson<Role>[];
  /** Payments' references at the banks and Stripe, and anything else a member might paste. */
  readonly references: readonly string[];
  /** Its total, and each payment and refund. */
  readonly amounts: readonly Cents[];
  readonly moments: readonly OrderMoment[];
  /** Still being prepared or brought (placed or ready): ranked above closed orders that match as well. */
  readonly open: boolean;
  /** For «newest first» among equals: when it was placed, as an ISO timestamp. */
  readonly placedAt: string;
}

/** Why an order matched one part of the query: what the screen can say beside it («Lliurada per Pau»). */
export type OrderMatch<Role extends string = string> =
  | { readonly field: 'number' | 'table' | 'customer' | 'place' | 'line' }
  | { readonly field: 'person'; readonly person: OrderPerson<Role> }
  | { readonly field: 'reference'; readonly reference: string }
  | { readonly field: 'amount'; readonly cents: Cents }
  | { readonly field: 'time'; readonly moment: OrderMoment };

export interface OrderSearchResult<T, Role extends string = string> {
  readonly item: T;
  /** Lower is better. */
  readonly score: number;
  /** One per part of the query, in its order. */
  readonly matches: readonly OrderMatch<Role>[];
}

// Reading the query ------------------------------------------------------------------------------------------------

const TABLE_WORDS: ReadonlySet<string> = new Set(['taula', 'mesa']);
/** As folded: «núm.» and «nº» read as `num` and `nº`. */
const NUMBER_WORDS: ReadonlySet<string> = new Set(['comanda', 'num', 'numero', 'nº', 'n', '#']);

const DIGITS = /^\d+$/u;
const HASH_NUMBER = /^#(\d+)$/u;
const AMOUNT = /^(\d+)(?:[.,](\d{1,2}))?€$|^(\d+)[.,](\d{1,2})$/u;
const CLOCK = /^(\d{1,2}):(\d{2})$/u;
const HOUR = /^(\d{1,2})(?:h|:)(\d{2})?$/u;
/** Minutes typed halfway («21:1»): read as the whole hour until the second digit comes. */
const CLOCK_TYPING = /^(\d{1,2}):\d$/u;

function wrap(minute: number): number {
  return ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

function wholeHour(hour: number): OrderQueryPart | undefined {
  if (hour > 23) return undefined;
  return { kind: 'time', from: hour * 60, to: hour * 60 + 59 };
}

function timePart(token: string): OrderQueryPart | undefined {
  const clock = CLOCK.exec(token);
  if (clock !== null) {
    const hour = Number(clock[1]);
    const minute = Number(clock[2]);
    if (hour > 23 || minute > 59) return undefined;
    const at = hour * 60 + minute;
    return {
      kind: 'time',
      from: wrap(at - ORDER_SEARCH_TIME_WINDOW_MINUTES),
      to: wrap(at + ORDER_SEARCH_TIME_WINDOW_MINUTES),
      at,
    };
  }
  const typing = CLOCK_TYPING.exec(token);
  if (typing !== null) return wholeHour(Number(typing[1]));
  const hour = HOUR.exec(token);
  if (hour === null) return undefined;
  if (hour[2] === undefined) return wholeHour(Number(hour[1]));
  return timePart(`${hour[1] ?? ''}:${hour[2]}`);
}

function amountCents(whole: string, fraction: string | undefined): Cents | undefined {
  const value = Number(whole) * 100 + Number((fraction ?? '').padEnd(2, '0'));
  return isCents(value) ? value : undefined;
}

function amountPart(token: string): OrderQueryPart | undefined {
  const match = AMOUNT.exec(token);
  if (match === null) return undefined;
  const value = match[1] === undefined ? amountCents(match[3] ?? '', match[4]) : amountCents(match[1], match[2]);
  return value === undefined ? undefined : { kind: 'amount', cents: value };
}

/** One token of what was typed, lower case, on its own. */
function readToken(token: string): OrderQueryPart[] {
  const hash = HASH_NUMBER.exec(token);
  if (hash !== null) return [{ kind: 'number', value: Number(hash[1]) }];
  if (DIGITS.test(token)) return [{ kind: 'digits', value: Number(token), text: token }];
  const amount = amountPart(token);
  if (amount !== undefined) return [amount];
  const time = timePart(token);
  if (time !== undefined) return [time];
  return foldForSearch(token)
    .split(' ')
    .filter((word) => word !== '')
    .map((text) => ({ kind: 'word', text, raw: token }));
}

/** Reads what a member typed into the parts it's made of (see the module's note). */
export function parseOrderQuery(query: string): readonly OrderQueryPart[] {
  // «7,50 €» and «7,50€» read the same: the euro sign joins the number before it.
  const tokens = query
    .toLowerCase()
    .replace(/\s+€/gu, '€')
    .split(/\s+/u)
    .filter((token) => token !== '' && token !== '€');
  const parts: OrderQueryPart[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    const keyword = foldForSearch(token).replace(/\s/gu, '');
    const next = tokens[index + 1];
    if (TABLE_WORDS.has(keyword)) {
      // «taula 12»: only tables. Left at the end, it waits for the label.
      if (next !== undefined) {
        const label = foldForSearch(next);
        if (label !== '') parts.push({ kind: 'table', label });
        index += 1;
      }
      continue;
    }
    if (NUMBER_WORDS.has(keyword)) {
      // «comanda 23», «núm. 23»: only the number. Before anything else (or at the end), it says nothing.
      if (next !== undefined && DIGITS.test(next)) {
        parts.push({ kind: 'number', value: Number(next) });
        index += 1;
      }
      continue;
    }
    // Punctuation alone («·», «-») says nothing either.
    if (keyword === '') continue;
    parts.push(...readToken(token));
  }
  return parts;
}

// Matching ----------------------------------------------------------------------------------------------------------

/** An order's texts as search compares them (folded), worked out once per `SearchableOrder`. */
interface Texts {
  readonly table: string | undefined;
  readonly placeWords: readonly string[];
  readonly place: string;
  readonly customerWords: readonly string[];
  readonly customer: string;
  readonly lineWords: readonly string[];
  readonly lines: readonly string[];
  /** Each person's name in words, in the order of `SearchableOrder.people`. */
  readonly people: readonly (readonly string[])[];
  /** Each reference in lower case, in the order of `SearchableOrder.references`. */
  readonly references: readonly string[];
}

function words(text: string): string[] {
  return text.split(' ').filter((word) => word !== '');
}

/**
 * Each order's folded texts, kept per `SearchableOrder` object: the app keeps those while its orders don't change, so
 * typing another key doesn't fold every name again.
 */
const textsCache = new WeakMap<SearchableOrder, Texts>();

function textsOf(order: SearchableOrder): Texts {
  const cached = textsCache.get(order);
  if (cached !== undefined) return cached;
  const customer = foldForSearch(order.customerName ?? '');
  const place = foldForSearch(order.place ?? '');
  const lines = order.lines.map(foldForSearch);
  const texts: Texts = {
    table: order.tableLabel === undefined ? undefined : foldForSearch(order.tableLabel),
    placeWords: words(place),
    place,
    customerWords: words(customer),
    customer,
    lineWords: lines.flatMap(words),
    lines,
    people: order.people.map((person) => words(foldForSearch(person.name))),
    references: order.references.map((reference) => reference.toLowerCase()),
  };
  textsCache.set(order, texts);
  return texts;
}

interface Scored<Role extends string> {
  readonly score: number;
  readonly match: OrderMatch<Role>;
}

function best<Role extends string>(candidates: readonly (Scored<Role> | undefined)[]): Scored<Role> | undefined {
  let found: Scored<Role> | undefined;
  for (const candidate of candidates) {
    if (candidate !== undefined && (found === undefined || candidate.score < found.score)) found = candidate;
  }
  return found;
}

function startsAWord(list: readonly string[], word: string): boolean {
  return list.some((candidate) => candidate.startsWith(word));
}

function referenceMatch<Role extends string>(
  order: SearchableOrder<Role>,
  texts: Texts,
  text: string,
  score: number,
): Scored<Role> | undefined {
  if (text.length < ORDER_SEARCH_REFERENCE_MIN_LENGTH) return undefined;
  const reference = order.references[texts.references.findIndex((lower) => lower.includes(text))];
  return reference === undefined ? undefined : { score, match: { field: 'reference', reference } };
}

/** The first person whose name has a word passing `test`, as a match. */
function personMatch<Role extends string>(
  order: SearchableOrder<Role>,
  texts: Texts,
  test: (word: string) => boolean,
  score: number,
): Scored<Role> | undefined {
  const person = order.people[texts.people.findIndex((name) => name.some(test))];
  return person === undefined ? undefined : { score, match: { field: 'person', person } };
}

function circularDistance(a: number, b: number): number {
  const apart = Math.abs(a - b) % MINUTES_PER_DAY;
  return Math.min(apart, MINUTES_PER_DAY - apart);
}

function inWindow(minute: number, from: number, to: number): boolean {
  return from <= to ? minute >= from && minute <= to : minute >= from || minute <= to;
}

function matchWord<Role extends string>(
  order: SearchableOrder<Role>,
  texts: Texts,
  part: Extract<OrderQueryPart, { kind: 'word' }>,
): Scored<Role> | undefined {
  const { text } = part;
  const inside = text.length >= INSIDE_MIN_LENGTH;
  return best<Role>([
    startsAWord(texts.customerWords, text) ? { score: 0, match: { field: 'customer' } } : undefined,
    texts.table === text ? { score: 0, match: { field: 'table' } } : undefined,
    texts.table?.startsWith(text) === true ? { score: 1, match: { field: 'table' } } : undefined,
    startsAWord(texts.placeWords, text) ? { score: 1, match: { field: 'place' } } : undefined,
    referenceMatch(order, texts, part.raw, 1),
    personMatch(order, texts, (word) => word.startsWith(text), 2),
    startsAWord(texts.lineWords, text) ? { score: 2, match: { field: 'line' } } : undefined,
    ...(inside
      ? [
          texts.customer.includes(text) ? { score: 3, match: { field: 'customer' } as const } : undefined,
          texts.place.includes(text) ? { score: 3, match: { field: 'place' } as const } : undefined,
          texts.lines.some((line) => line.includes(text)) ? { score: 3, match: { field: 'line' } as const } : undefined,
          personMatch(order, texts, (word) => word.includes(text), 3),
        ]
      : []),
  ]);
}

function matchPart<Role extends string>(
  order: SearchableOrder<Role>,
  texts: Texts,
  part: OrderQueryPart,
): Scored<Role> | undefined {
  switch (part.kind) {
    case 'number':
      return order.number === part.value ? { score: 0, match: { field: 'number' } } : undefined;
    case 'table':
      return best<Role>([
        texts.table === part.label ? { score: 0, match: { field: 'table' } } : undefined,
        texts.table?.startsWith(part.label) === true ? { score: 1, match: { field: 'table' } } : undefined,
        startsAWord(texts.placeWords, part.label) ? { score: 2, match: { field: 'place' } } : undefined,
      ]);
    case 'digits':
      return best<Role>([
        order.number === part.value ? { score: 0, match: { field: 'number' } } : undefined,
        texts.table === part.text ? { score: 1, match: { field: 'table' } } : undefined,
        referenceMatch(order, texts, part.text, 1),
        texts.placeWords.includes(part.text) ? { score: 2, match: { field: 'place' } } : undefined,
      ]);
    case 'amount':
      return order.amounts.includes(part.cents)
        ? { score: 1, match: { field: 'amount', cents: part.cents } }
        : undefined;
    case 'time':
      return best<Role>(
        order.moments.map((moment) => {
          if (!inWindow(moment.minute, part.from, part.to)) return undefined;
          // Nearer the time typed ranks higher; a handover at that time a little below a placing.
          const nearness = part.at === undefined ? 0.5 : circularDistance(moment.minute, part.at) / 30;
          return { score: 1 + nearness + (moment.kind === 'placed' ? 0 : 0.5), match: { field: 'time', moment } };
        }),
      );
    case 'word':
      return matchWord(order, texts, part);
  }
}

/**
 * Whether one order matches every part of a query, with its score (lower is better) and why; undefined when any part
 * finds nothing in it.
 */
export function matchOrder<Role extends string>(
  order: SearchableOrder<Role>,
  parts: readonly OrderQueryPart[],
): { readonly score: number; readonly matches: readonly OrderMatch<Role>[] } | undefined {
  const texts = textsOf(order);
  let score = 0;
  const matches: OrderMatch<Role>[] = [];
  for (const part of parts) {
    const found = matchPart(order, texts, part);
    if (found === undefined) return undefined;
    score += found.score;
    matches.push(found.match);
  }
  return { score, matches };
}

function newestFirst(a: { readonly placedAt: string }, b: { readonly placedAt: string }): number {
  return a.placedAt < b.placedAt ? 1 : a.placedAt > b.placedAt ? -1 : 0;
}

/**
 * The orders that match a query, best first: by score, then open orders before closed ones (numbers come round again
 * after 99, and the open one is the one asked about), then newest first. An empty query (or one that's only a
 * keyword so far) gives every order, newest first, open or not.
 */
export function searchOrders<T, Role extends string>(
  items: readonly T[],
  query: string | readonly OrderQueryPart[],
  describe: (item: T) => SearchableOrder<Role>,
): OrderSearchResult<T, Role>[] {
  const parts = typeof query === 'string' ? parseOrderQuery(query) : query;
  const found: (OrderSearchResult<T, Role> & { readonly order: SearchableOrder<Role> })[] = [];
  for (const item of items) {
    const order = describe(item);
    const match = matchOrder(order, parts);
    if (match !== undefined) found.push({ item, order, ...match });
  }
  found.sort((a, b) => {
    if (parts.length === 0) return newestFirst(a.order, b.order);
    if (a.score !== b.score) return a.score - b.score;
    if (a.order.open !== b.order.open) return a.order.open ? -1 : 1;
    return newestFirst(a.order, b.order);
  });
  return found.map(({ item, score, matches }) => ({ item, score, matches }));
}
