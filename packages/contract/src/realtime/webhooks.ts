import { z } from 'zod';

import {
  EVENT_LOG_ENTRY_TYPES,
  ORDER_WEBHOOK_EVENT_TYPES,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_HEADERS,
} from '@comandes/domain';

import { EventId, exampleId, LineId, Seq, Timestamp, WebhookMessageId } from '../primitives.ts';
import { component } from '../registry.ts';
import { MenuEntry } from '../resources/menu.ts';
import { OrderSummary } from '../resources/order.ts';
import { EventState } from './streams.ts';

/**
 * Webhooks follow Standard Webhooks (standardwebhooks.com):
 * - headers `webhook-id` (`msg_…`, the same on every retry: drop duplicates by it), `webhook-timestamp` (Unix
 *   seconds) and `webhook-signature` (`v1,<base64 HMAC-SHA256>` of `{id}.{timestamp}.{body}`, keyed with the
 *   base64-decoded part of the endpoint's `whsec_` secret; several space-separated while a secret rotates);
 * - the envelope `{ type, timestamp, data }`, plus `eventId` and `seq`. Drop any update whose `seq` is lower than
 *   one you already have for the same event.
 * Delivered at least once, retried with backoff for about 24 h. Bodies never contain a customer token.
 */

export const WebhookEventType = component('WebhookEventType', z.enum(WEBHOOK_EVENT_TYPES), {
  description: 'What a webhook is about. An endpoint gets only the types it asked for.',
});

const envelope = {
  timestamp: Timestamp.meta({ description: 'When it happened.' }),
  eventId: EventId,
  seq: Seq,
};

export const OrderChange = component(
  'OrderChange',
  z.object({
    type: z.enum(EVENT_LOG_ENTRY_TYPES).meta({
      description:
        'The event log entry behind the webhook, finer than its `type`: `order.updated` says `order.ticket_ready` ' +
        'for a part ready, `order.lines_handed_over` for a part handed over, `order.line_removed` for a removal.',
    }),
    lineIds: z.array(LineId).meta({
      description:
        'The lines the command touched (ready, ready no more, taken, handed over, removed, given away). Every line, ' +
        'for a new order; none, for a change to its money only.',
    }),
  }),
  { description: 'What changed. A hint to show something at once; fetch the order before acting on it.' },
);

const exampleOrder = {
  id: exampleId('order'),
  number: 12,
  channel: 'customer',
  customerId: exampleId('customer'),
  handover: { kind: 'delivery', destination: { kind: 'table', tableId: 'k7m2q', tableLabel: '🌵' } },
  paymentState: 'paid',
  refunded: false,
  totalCents: 600,
  balanceCents: 0,
} as const;

export const OrderWebhook = component(
  'OrderWebhook',
  z.object({
    type: z.enum(ORDER_WEBHOOK_EVENT_TYPES),
    ...envelope,
    data: z.object({ order: OrderSummary, change: OrderChange }),
  }),
  {
    description:
      '`order.placed` (paid now: once its payment succeeded), `order.ready` (everything still to hand over is ' +
      'ready), `order.taken` (a member is bringing a part of it), `order.handed_over` (its last part), ' +
      '`order.cancelled` (with `reason` for a rejection), `order.payment_updated`, `order.expired` and ' +
      '`order.updated` (anything else, parts included: `change` says what). `order` is a summary as of this change: ' +
      'fetch the order before acting, and drop any whose `version` is lower than one you have.',
    examples: [
      {
        type: 'order.ready',
        timestamp: '2026-12-27T20:00:00.000Z',
        eventId: exampleId('event'),
        seq: 1234,
        data: {
          order: { ...exampleOrder, status: 'ready', updatedAt: '2026-12-27T20:00:00.000Z', version: 3 },
          change: { type: 'order.ready', lineIds: [exampleId('line'), exampleId('line', 2)] },
        },
      },
      {
        type: 'order.updated',
        timestamp: '2026-12-27T19:55:00.000Z',
        eventId: exampleId('event'),
        seq: 1201,
        data: {
          order: { ...exampleOrder, status: 'placed', updatedAt: '2026-12-27T19:55:00.000Z', version: 2 },
          change: { type: 'order.ticket_ready', lineIds: [exampleId('line')] },
        },
      },
    ],
  },
);

export const MenuEntryWebhook = component(
  'MenuEntryWebhook',
  z.object({ type: z.literal('menu.entry_updated'), ...envelope, data: z.object({ entry: MenuEntry }) }),
  { description: 'A menu entry’s prices, availability or anything else changed. `entry` is how it is now.' },
);

export const EventWebhook = component(
  'EventWebhook',
  z.object({
    type: z.literal('event.updated'),
    ...envelope,
    data: z.object({ event: EventState.extend({ id: EventId }) }),
  }),
  { description: 'The event opened, closed or reopened, or customer ordering was paused or resumed.' },
);

export const TestWebhook = component(
  'TestWebhook',
  z.object({ type: z.literal('webhook.test'), ...envelope, data: z.object({ message: z.string() }) }),
  { description: 'Sent by «Send test» in the admin. `seq` is the event’s current one.' },
);

export const WebhookPayload = component(
  'WebhookPayload',
  z.discriminatedUnion('type', [OrderWebhook, MenuEntryWebhook, EventWebhook, TestWebhook]),
  { description: 'Any webhook body, by `type`.' },
);
export type WebhookPayload = z.output<typeof WebhookPayload>;

export const WebhookHeaders = component(
  'WebhookHeaders',
  z.object({
    [WEBHOOK_HEADERS.id]: WebhookMessageId,
    [WEBHOOK_HEADERS.timestamp]: z
      .string()
      .regex(/^\d{1,12}$/u)
      .meta({ description: 'Unix seconds.' }),
    [WEBHOOK_HEADERS.signature]: z
      .string()
      .regex(/^v1,[A-Za-z0-9+/=]+(?: v1,[A-Za-z0-9+/=]+)*$/u)
      .meta({ description: 'Space-separated `v1,<base64>` signatures.' }),
  }),
  { description: 'The Standard Webhooks headers every delivery carries.' },
);
