import { z } from 'zod';

import {
  AskCashAmount,
  CustomerOrdering,
  CustomerRateLimits,
  EventId as EventIdSchema,
  EventNotices,
  PayFirst,
  TableLinkTemplate,
  VatRate,
} from '@comandes/contract';
import {
  DEFAULT_ASK_CASH_AMOUNT,
  DEFAULT_CUSTOMER_RATE_LIMITS,
  DEFAULT_EVENT_NOTICES,
  DEFAULT_PAY_FIRST,
  defaultTableLinkTemplate,
  DEFAULT_VAT_RATE,
  EVENT_STATUSES,
  type EventId,
  isUpcoming,
  type EventStatus,
  type MemberId,
  PAYMENT_PROVIDERS,
} from '@comandes/domain';

import { DEMO_EVENT_SLUG } from '../auth/review.ts';
import { all, first, json, nullableText, orNull, run } from './sql.ts';

/** The event registry (D1). An event's contents live in its EventRoom; status here mirrors the room's. */

export const EventSettings = z.object({
  /**
   * Which unpaid orders are collected before they're prepared (ADR 0018). Absent on events saved before it: the
   * default. What those kept as `unpaidOrderLimits` is gone: the ceiling is the same everywhere (domain).
   */
  payFirst: PayFirst.default({ ...DEFAULT_PAY_FIRST }),
  /** Where cash payers are asked what they'll hand over. Absent on events saved before it: the default. */
  askCashAmount: AskCashAmount.default(DEFAULT_ASK_CASH_AMOUNT),
  customerRateLimits: CustomerRateLimits,
  notices: EventNotices.exactOptional(),
  customerOrdering: CustomerOrdering,
  /** Stored filled in, so printed QR codes never move if the origin changes. Absent only on events made before it. */
  tableLinkTemplate: TableLinkTemplate.exactOptional(),
  /** Who customers pay with on their phone (ADR 0015): a manager's choice. Absent: Stripe. */
  onlinePaymentProvider: z.enum(PAYMENT_PROVIDERS).exactOptional(),
});
export type EventSettings = z.output<typeof EventSettings>;

/** The link template an event's table QR codes use: its own, or this environment's customer app's. */
export function tableLinkTemplateOf(settings: EventSettings, publicOrigin: string): string {
  return settings.tableLinkTemplate ?? defaultTableLinkTemplate(publicOrigin);
}

/** The domain's, which the site-wide sale terms (`/condicions`) use too. */
export const DEFAULT_NOTICES: z.output<typeof EventNotices> = { ...DEFAULT_EVENT_NOTICES };

export function defaultSettings(publicOrigin: string): EventSettings {
  return {
    payFirst: { ...DEFAULT_PAY_FIRST },
    askCashAmount: DEFAULT_ASK_CASH_AMOUNT,
    customerRateLimits: DEFAULT_CUSTOMER_RATE_LIMITS,
    customerOrdering: { paused: false },
    tableLinkTemplate: defaultTableLinkTemplate(publicOrigin),
  };
}

const EventRow = z
  .object({
    id: EventIdSchema,
    slug: z.string(),
    name: z.string(),
    status: z.enum(EVENT_STATUSES),
    starts_at: nullableText,
    ends_at: nullableText,
    venue_address: nullableText,
    stripe_location_id: nullableText,
    default_vat_rate: VatRate,
    settings: json(EventSettings),
    sheet_url: nullableText,
    copied_from_event_id: EventIdSchema.nullable().transform((value) => value ?? undefined),
    opened_at: nullableText,
    closed_at: nullableText,
    created_at: z.string(),
    updated_at: z.string(),
  })
  .transform((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    venueAddress: row.venue_address,
    stripeLocationId: row.stripe_location_id,
    defaultVatRate: row.default_vat_rate,
    settings: row.settings,
    sheetUrl: row.sheet_url,
    copiedFromEventId: row.copied_from_event_id,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
export type EventRecord = z.output<typeof EventRow>;

const COLUMNS =
  'id, slug, name, status, starts_at, ends_at, venue_address, stripe_location_id, default_vat_rate, settings, ' +
  'sheet_url, copied_from_event_id, opened_at, closed_at, created_at, updated_at';

export function getEvent(db: D1Database, id: EventId): Promise<EventRecord | undefined> {
  return first(db, EventRow, `SELECT ${COLUMNS} FROM events WHERE id = ?`, [id]);
}

export function getEventBySlug(db: D1Database, slug: string): Promise<EventRecord | undefined> {
  return first(db, EventRow, `SELECT ${COLUMNS} FROM events WHERE slug = ?`, [slug]);
}

/** How many events are open: the public `GET /v1/health` shows it, and the release tooling refuses above 0. */
/** The open events, for the release guards: not the app stores' demo event (src/auth/review.ts). */
export async function countOpenEvents(db: D1Database): Promise<number> {
  const row = await first(
    db,
    z.object({ n: z.number().int().nonnegative() }),
    `SELECT count(*) AS n FROM events WHERE status = 'open' AND slug <> ?`,
    [DEMO_EVENT_SLUG],
  );
  return row?.n ?? 0;
}

/** The listed events: the open ones first, then the drafts, each soonest first. */
export async function listUpcomingEvents(db: D1Database, now: Date): Promise<EventRecord[]> {
  const events = await all(db, EventRow, `SELECT ${COLUMNS} FROM events WHERE status IN ('open', 'draft')`);
  const startOf = (event: EventRecord) => Date.parse(event.startsAt ?? event.createdAt);
  return events
    .filter((event) => isUpcoming(event, now))
    .toSorted((a, b) =>
      a.status === b.status ? startOf(a) - startOf(b) : Number(b.status === 'open') - Number(a.status === 'open'),
    );
}

export function listEvents(db: D1Database, options: { readonly status?: EventStatus } = {}): Promise<EventRecord[]> {
  return options.status === undefined
    ? all(db, EventRow, `SELECT ${COLUMNS} FROM events ORDER BY coalesce(starts_at, created_at) DESC`)
    : all(
        db,
        EventRow,
        `SELECT ${COLUMNS} FROM events WHERE status = ? ORDER BY coalesce(starts_at, created_at) DESC`,
        [options.status],
      );
}

export interface NewEvent {
  readonly id: EventId;
  readonly slug: string;
  readonly name: string;
  readonly startsAt?: string;
  readonly endsAt?: string;
  readonly venueAddress?: string;
  readonly defaultVatRate?: number;
  readonly settings: EventSettings;
  readonly copiedFromEventId?: EventId;
  readonly createdBy?: MemberId;
}

export async function insertEvent(db: D1Database, input: NewEvent, now: string): Promise<EventRecord> {
  await run(
    db,
    `INSERT INTO events (id, slug, name, status, starts_at, ends_at, venue_address, default_vat_rate, settings,
       copied_from_event_id, created_at, updated_at, created_by)
     VALUES (?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.id,
      input.slug,
      input.name,
      orNull(input.startsAt),
      orNull(input.endsAt),
      orNull(input.venueAddress),
      input.defaultVatRate ?? DEFAULT_VAT_RATE,
      JSON.stringify(input.settings),
      orNull(input.copiedFromEventId),
      now,
      now,
      orNull(input.createdBy),
    ],
  );
  const event = await getEvent(db, input.id);
  if (event === undefined) throw new Error('The event just created is missing');
  return event;
}

export interface EventUpdate {
  readonly slug?: string;
  readonly name?: string;
  readonly startsAt?: string | null;
  readonly endsAt?: string | null;
  readonly venueAddress?: string | null;
  readonly stripeLocationId?: string | null;
  readonly defaultVatRate?: number;
  readonly settings?: EventSettings;
  readonly status?: EventStatus;
  readonly openedAt?: string;
  readonly closedAt?: string | null;
  readonly sheetUrl?: string | null;
}

export async function updateEvent(db: D1Database, id: EventId, update: EventUpdate, now: string): Promise<void> {
  const sets: string[] = [];
  const params: (string | number | null)[] = [];
  const add = (column: string, value: string | number | null | undefined) => {
    if (value === undefined) return;
    sets.push(`${column} = ?`);
    params.push(value);
  };
  add('slug', update.slug);
  add('name', update.name);
  add('starts_at', update.startsAt);
  add('ends_at', update.endsAt);
  add('venue_address', update.venueAddress);
  add('stripe_location_id', update.stripeLocationId);
  add('default_vat_rate', update.defaultVatRate);
  add('settings', update.settings === undefined ? undefined : JSON.stringify(update.settings));
  add('status', update.status);
  add('opened_at', update.openedAt);
  add('closed_at', update.closedAt);
  add('sheet_url', update.sheetUrl);
  if (sets.length === 0) return;
  sets.push('updated_at = ?');
  params.push(now);
  await run(db, `UPDATE events SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
}
