/**
 * Every closed set of values in comandes, defined once. `packages/contract` builds its Zod enums from these arrays,
 * so the API, the OpenAPI file and the apps can never disagree on a spelling. Names follow GLOSSARY.md.
 */

// Events and people -------------------------------------------------------------------------------------------

/** Draft → open → closed, and closed → open again when a manager reopens it to fix a mistake. */
export const EVENT_STATUSES = ['draft', 'open', 'closed'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** `barrakudes`: an @barrakudesbegur.org account. `external`: invited for the events named in the invitation. */
export const MEMBER_KINDS = ['barrakudes', 'external'] as const;
export type MemberKind = (typeof MEMBER_KINDS)[number];

export const MEMBER_STATUSES = ['active', 'disabled'] as const;
export type MemberStatus = (typeof MEMBER_STATUSES)[number];

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

/** The two roles beyond everyday work. Manager is per event; admin spans events. */
export const ROLES = ['manager', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const DEVICE_KINDS = ['personal', 'shared'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const DEVICE_PLATFORMS = ['ios', 'android', 'web'] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

/**
 * How the member behind an action was identified, for the audit log:
 * - `session`: a personal device, logged in as that member;
 * - `selected`: picked with one tap on a shared device, not verified;
 * - `pin`: verified with their PIN (an approval).
 */
export const IDENTIFICATIONS = ['session', 'selected', 'pin'] as const;
export type Identification = (typeof IDENTIFICATIONS)[number];

export const ACTOR_KINDS = ['member', 'customer', 'apiClient', 'system'] as const;
export type ActorKind = (typeof ACTOR_KINDS)[number];

// Catalog and menu --------------------------------------------------------------------------------------------

export const AVAILABILITY_KINDS = ['available', 'soldOut', 'limited', 'unavailable'] as const;
export type AvailabilityKind = (typeof AVAILABILITY_KINDS)[number];

/** `stock`: a limited entry reached 0, so cancelled units bring it back. `manual`: someone set it, so it stays. */
export const SOLD_OUT_CAUSES = ['stock', 'manual'] as const;
export type SoldOutCause = (typeof SOLD_OUT_CAUSES)[number];

/**
 * Who an `unavailable` entry is off sale to, when not to everyone: `customers` only (the player app, the customer
 * app), while members still sell it (domain.md › Menu entry › Availability).
 */
export const AVAILABILITY_AUDIENCES = ['customers'] as const;
export type AvailabilityAudience = (typeof AVAILABILITY_AUDIENCES)[number];

/** A category's colour family, matching the theme's `--cat-*` tokens. The catalog editor sets it. */
export const CATEGORY_TONES = ['drink', 'beer', 'mix', 'food', 'card'] as const;
export type CategoryTone = (typeof CATEGORY_TONES)[number];

export const ILLUSTRATION_MEDIA_TYPES = ['image/svg+xml', 'image/png', 'image/webp'] as const;
export type IllustrationMediaType = (typeof ILLUSTRATION_MEDIA_TYPES)[number];

/** The most specific illustration that matched, from the resolution rule in domain.md › Catalog. */
export const ILLUSTRATION_LEVELS = ['combination', 'option', 'variant', 'product', 'placeholder'] as const;
export type IllustrationLevel = (typeof ILLUSTRATION_LEVELS)[number];

// Venue -------------------------------------------------------------------------------------------------------

export const TABLE_SHAPES = ['round', 'rect'] as const;
export type TableShape = (typeof TABLE_SHAPES)[number];

/** The icons a landmark can show. `pin` is for any other landmark, or one without an icon (see `landmarkIcon`). */
export const LANDMARK_ICONS = ['bar', 'stage', 'prizes', 'entrance', 'wc', 'pin'] as const;
export type LandmarkIcon = (typeof LANDMARK_ICONS)[number];

// Orders ------------------------------------------------------------------------------------------------------

export const ORDER_STATUSES = ['awaitingPayment', 'placed', 'ready', 'handedOver', 'cancelled', 'expired'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** An order is open while it can still change hands: it holds stock, and placed and ready ones hold their number. */
export const OPEN_ORDER_STATUSES = ['awaitingPayment', 'placed', 'ready'] as const satisfies readonly OrderStatus[];
export type OpenOrderStatus = (typeof OPEN_ORDER_STATUSES)[number];

export const CLOSED_ORDER_STATUSES = ['handedOver', 'cancelled', 'expired'] as const satisfies readonly OrderStatus[];
export type ClosedOrderStatus = (typeof CLOSED_ORDER_STATUSES)[number];

export const ORDER_CHANNELS = ['customer', 'member'] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];

export const HANDOVER_KINDS = ['pickup', 'delivery', 'onTheSpot'] as const;
export type HandoverKind = (typeof HANDOVER_KINDS)[number];

/** Where a delivery goes: a table of the venue map, or a place the customer described. */
export const DESTINATION_KINDS = ['table', 'place'] as const;
export type DestinationKind = (typeof DESTINATION_KINDS)[number];

export const PAYMENT_CHOICES = ['payNow', 'atHandover'] as const;
export type PaymentChoice = (typeof PAYMENT_CHOICES)[number];

/** A line is a menu entry, or a custom amount a member typed in. */
export const LINE_KINDS = ['menuEntry', 'customAmount'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/**
 * Why a line is given away. The charge sheet's «A qui?» offers `collaborator` (with the event's collaborator),
 * `member` (a member's own drink), `customer` (a compensation: a mistake, a wait) and `other` (with a note);
 * `prize` and `invitation` («Cortesia») are the earlier reasons, still accepted. See collaborators.ts.
 */
export const GIVE_AWAY_REASONS = ['member', 'prize', 'invitation', 'other', 'collaborator', 'customer'] as const;
export type GiveAwayReason = (typeof GIVE_AWAY_REASONS)[number];

export const LINE_REMOVAL_REASONS = ['idCheckFailed', 'cancelled', 'other'] as const;
export type LineRemovalReason = (typeof LINE_REMOVAL_REASONS)[number];

export const TICKET_STATUSES = ['preparing', 'ready'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/**
 * How an order was cancelled: by the customer or a member (`cancelled`); by the bar, with a reason (`rejected`); or
 * because every one of its lines was removed (`allLinesRemoved`), such as all the drinks of a failed ID check.
 */
export const CANCELLATION_KINDS = ['cancelled', 'rejected', 'allLinesRemoved'] as const;
export type CancellationKind = (typeof CANCELLATION_KINDS)[number];

export const CANCELLED_BY = ['customer', 'member', 'system'] as const;
export type CancelledBy = (typeof CANCELLED_BY)[number];

// Payments and cash -------------------------------------------------------------------------------------------

export const PAYMENT_METHODS = ['customerPhone', 'tapToPay', 'externalTerminal', 'cash'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/**
 * Who takes a payment on the customer's own phone (ADR 0015, 0017): Stripe (Stripe.js, in the app's page), PAYCOMET
 * or Redsys (Banco Sabadell's two TPV Virtual gateways, each on its own page). Each event has one for its customer
 * apps, Redsys by default where it's set up; Stripe stays on for API clients and as the fallback.
 */
export const PAYMENT_PROVIDERS = ['stripe', 'paycomet', 'redsys'] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/**
 * The providers paid on their own page: the client sends the customer to `PaymentRedirect.url` and back (ADR 0015).
 */
export const PAGE_PROVIDERS = ['paycomet', 'redsys'] as const satisfies readonly PaymentProvider[];
export type PageProvider = (typeof PAGE_PROVIDERS)[number];

export const PAYMENT_STATUSES = ['pending', 'succeeded', 'failed', 'cancelled'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

/** Where a Tap to Pay payment was taken: in the member app, or in Stripe's own Terminal app (the stopgap). */
export const TAP_TO_PAY_SOURCES = ['memberApp', 'stripeTerminalApp'] as const;
export type TapToPaySource = (typeof TAP_TO_PAY_SOURCES)[number];

export const REFUND_STATUSES = ['pending', 'succeeded', 'failed'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

/**
 * Why money went back. The first four come from an order change (an ID check that failed, a cancellation, a removed
 * line, a line given away after it was paid); `overpaid` is the automatic refund when two payments raced past what
 * was due; the rest are a manager's refunds.
 */
export const REFUND_REASONS = [
  'idCheckFailed',
  'orderCancelled',
  'lineRemoved',
  'givenAway',
  'overpaid',
  'mistake',
  'complaint',
  'other',
] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

/**
 * How a refund goes back: through Stripe, PAYCOMET or Redsys, from a cash box, or by hand on the external card
 * terminal.
 */
export const REFUND_ROUTES = ['stripe', 'paycomet', 'redsys', 'cashBox', 'externalTerminal'] as const;
export type RefundRoute = (typeof REFUND_ROUTES)[number];

/** What an order owes, from its lines and its payments. `refunded` is a separate flag. */
export const PAYMENT_STATES = ['nothingDue', 'unpaid', 'partlyPaid', 'paid'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** A station's box (its shared devices), or the box of a member taking cash on their own phone. */
export const CASH_BOX_KINDS = ['station', 'member'] as const;
export type CashBoxKind = (typeof CASH_BOX_KINDS)[number];

export const NOTIFICATION_KINDS = ['lowStock', 'soldOut'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
