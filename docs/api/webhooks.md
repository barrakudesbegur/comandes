# Webhooks

Comandes tells your server when orders, menu entries and events change, with webhooks signed to the [Standard Webhooks](https://www.standardwebhooks.com/) spec. quina's cloud uses them to send its players' pushes. Your app's phones get the same news from the customer's stream ([streams.md](streams.md)); webhooks are for servers.

## Setting up an endpoint

An admin adds the endpoint to your API client in the member app's admin section («Clients de l'API» › Webhooks) with:

- its `url`, **HTTPS only**;
- the `eventTypes` it wants (below). It gets only those;
- `enabled`, to pause it.

Its **signing secret** (`whsec_…`) is shown once, when it's created or rotated. Keep it as a secret of your server. «Enviar prova» sends a `webhook.test` to check the wiring, and the endpoint's delivery log shows the last 7 days of attempts with their status codes.

An endpoint gets these types for **every event**, and order types for **every order**, including the ones members place at the bar. Filter by `eventId`, and by `data.order.apiClientId` or `channel` if you only care about your own app's orders.

## A delivery

```http
POST /hooks/comandes HTTP/1.1
Content-Type: application/json
User-Agent: comandes-webhooks/1
webhook-id: msg_01mawhdag12m00000000000001
webhook-timestamp: 1798401601
webhook-signature: v1,TeWHD6bDWhyAB+jl9uRlOs5Xj+6WQqUOUMUroERoVWw=

{"type":"order.ready","timestamp":"2026-12-27T20:00:00.000Z","eventId":"evt_01mawhdag10000000000000001","seq":1234,"data":{"order":{"id":"ord_01mawhdag10400000000000001","number":12,"status":"ready","channel":"customer","customerId":"cus_01mawhdag12000000000000001","handover":{"kind":"delivery","destination":{"kind":"table","tableId":"k7m2q","tableLabel":"🌵"}},"paymentState":"paid","refunded":false,"totalCents":600,"balanceCents":0,"updatedAt":"2026-12-27T20:00:00.000Z","version":3}}}
```

That signature is real: it's this body signed with the made-up secret `whsec_Y29tYW5kZXMtZG9jcy1leGFtcGxlLWtleS0zMmJ5dGU=`, so you can test your verifier with it (at that timestamp).

| Header | What |
|---|---|
| `webhook-id` | The message id (`msg_…`). The **same on every retry** of this message to this endpoint: drop duplicates by it. |
| `webhook-timestamp` | When this attempt was sent, in Unix seconds. |
| `webhook-signature` | `v1,<base64>`: HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{body}`, keyed with the base64-decoded part of your `whsec_` secret. While a secret rotates, there are two, separated by a space. |

The body is always `{ type, timestamp, eventId, seq, data }`:

- `type`: what happened (below).
- `timestamp`: when it happened, in ISO 8601 (the header is when this attempt was sent).
- `eventId`: the event (`evt_…`).
- `seq`: the event log's sequence number. Every change at an event gets the next one.
- `data`: depends on `type`.

Bodies never contain a customer token, a customer's name or any other personal data.

## Verifying

Verify **the raw body, exactly as it arrived**. Parsing the JSON and serializing it again changes the bytes and breaks the signature. In Express, use `express.raw({ type: 'application/json' })` on that route.

With `@comandes/client` (WebCrypto only, so it runs in Workers, Node, Deno and Bun):

```ts
import { verifyWebhook, WebhookVerificationError } from '@comandes/client';

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let verified;
    try {
      // Both secrets while you rotate: the new one and the old one.
      verified = await verifyWebhook(request, { secret: [env.COMANDES_WHSEC, env.COMANDES_WHSEC_PREVIOUS] });
    } catch (error) {
      if (error instanceof WebhookVerificationError) return new Response(error.reason, { status: 400 });
      throw error;
    }
    const { id, payload } = verified;
    if (await alreadyHandled(id)) return new Response(null, { status: 204 });
    switch (payload.type) {
      case 'order.ready':
        await notifyCustomer(payload.eventId, payload.data.order); // after the seq check below
        break;
      case 'menu.entry_updated':
        await refreshMenuCache(payload.eventId, payload.data.entry);
        break;
      default:
        break; // other types, and { type: 'unknown' } for types newer than this client
    }
    await markHandled(id);
    return new Response(null, { status: 204 });
  },
};
```

- It checks the signature, and that `webhook-timestamp` is within 5 minutes of your clock (against replays). A failure throws `WebhookVerificationError` with a `reason`: `missingHeaders`, `invalidTimestamp`, `timestampTooOld`, `timestampTooNew` or `invalidSignature`.
- Once the signature checks out it doesn't throw for the body: a `type` it doesn't know comes back as `{ type: 'unknown', raw }`. Answer 2xx for those too, or Comandes retries them for a day.
- It also takes `{ headers, body }` instead of a `Request`, for Node frameworks.

**In other languages**, any Standard Webhooks library works (there are official ones for JavaScript, Python, Go, Rust, Java, Ruby, PHP and more). Or by hand:

```ts
async function verify(secret: string, id: string, timestamp: string, signatures: string, rawBody: string) {
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const keyBytes = Uint8Array.from(atob(secret.slice('whsec_'.length)), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`));
  const expected = btoa(String.fromCharCode(...new Uint8Array(mac)));
  // Compare in constant time in production.
  return signatures.split(' ').some((part) => part === `v1,${expected}`);
}
```

## Answering, retries, ordering and duplicates

**Answer 2xx within 10 seconds.** Do slow work after answering, or in a queue. The body of your answer is ignored, and redirects aren't followed.

**Retries.** Delivery is **at least once**. When an attempt fails, Comandes tries again 5 s, 5 min, 30 min, 2 h, 5 h, 10 h and 6 h after the previous one: about 24 h in all. A message older than 24 h is given up and shows as failed in the delivery log.

- If your endpoint looks **down** (a network error, a timeout, a 3xx, a 5xx, or 408, 425 or 429), the whole endpoint backs off: later messages wait, and go out in order once it answers again.
- If it **refuses one message** (any other 4xx), only that message is retried on the schedule above, and the others carry on. So answer 4xx only for what will never succeed, and 2xx for anything you choose to ignore.
- `webhook.test` isn't retried.

**Ordering.** Messages normally arrive in `seq` order, but a retried one can arrive after newer ones. So:

- for an order, keep the `seq` (or `data.order.version`) of the last update you applied, and **drop any update with a lower one**;
- treat each message as the current state of that order or entry, not as a step to replay.

**Duplicates.** The same message can arrive more than once. Drop it by `webhook-id`, kept for at least a day. Applying an update twice is harmless if you also do the `seq` check.

**Missed something?** A secret key with the `orders` scope can read the full order with `GET /events/{eventId}/orders/{orderId}`, or every order changed since a time with `GET /events/{eventId}/orders?updatedSince=<ISO time>` (oldest change first, paginated).

**Rotating the secret.** When an admin rotates it, the old secret keeps signing too, for 24 h: each delivery carries both signatures. Deploy the new secret within that time. Passing both to `verifyWebhook` covers the switch.

## Event types

| `type` | When | `data` |
|---|---|---|
| `order.placed` | An order is placed: at once when it's paid at handover or a member placed it, and once its payment succeeded when it's paid now. From then on it has its `number` (on-the-spot orders never have one). | `{ order }` |
| `order.ready` | Every station has prepared it. | `{ order }` |
| `order.taken` | A member is bringing a ready delivery («De camí»). | `{ order }` |
| `order.handed_over` | Collected, delivered or handed over on the spot. | `{ order }` |
| `order.cancelled` | Cancelled by the customer or a member, or rejected by the bar (with `reason`). | `{ order }` |
| `order.payment_updated` | What it owes or has paid changed: a payment or a refund. | `{ order }` |
| `order.expired` | Paid now, but not paid within 15 minutes. | `{ order }` |
| `order.updated` | Any other change a customer may see: ready undone, a line removed or given away. | `{ order }` |
| `menu.entry_updated` | A menu entry was added or changed: prices, availability, sold-out options. | `{ entry }` |
| `event.updated` | The event opened, closed or reopened, or customer ordering was paused or resumed. | `{ event }` |
| `webhook.test` | An admin pressed «Enviar prova». | `{ message }` |

New types may be added within `/v1`. An endpoint only gets the types it asked for, so a new one reaches you only once you ask for it.

### `data.order`

Order types carry an `OrderSummary`, the order as it is after the change. Fields marked `?` are left out when they have no value.

| Field | What |
|---|---|
| `id` | `ord_…` |
| `number?` | The number to call out (1–99, then reused). Absent while awaiting payment and for on-the-spot orders. |
| `status` | `awaitingPayment`, `placed`, `ready`, `handedOver`, `cancelled` or `expired`. |
| `channel` | `customer` or `member`. |
| `customerId?` | Which customer placed it, so you can notify the right phone: the one that sent you this `customerId` with a valid [customer proof](README.md#which-customer-is-this-customer-proofs). |
| `apiClientId?` | The app it came through. |
| `handover` | `{ "kind": "pickup" }`, `{ "kind": "delivery", "destination": … }` or `{ "kind": "onTheSpot" }`. A destination is `{ "kind": "table", "tableId", "tableLabel" }` or `{ "kind": "place", "place" }`. |
| `paymentState` | `nothingDue`, `unpaid`, `partlyPaid` or `paid`. |
| `refunded` | Whether any money went back, or is going back. |
| `totalCents` | What it costs. |
| `balanceCents` | What's still to pay. |
| `takenAt?` | When a member took it to deliver. |
| `reason?` | The cancellation or rejection reason, for the customer. |
| `updatedAt`, `version` | Its last change. `version` goes up by one on each. |

### Examples

`order.ready`, the contract's own example:

```json
{
  "type": "order.ready",
  "timestamp": "2026-12-27T20:00:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1234,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "ready",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "paid",
      "refunded": false,
      "totalCents": 600,
      "balanceCents": 0,
      "updatedAt": "2026-12-27T20:00:00.000Z",
      "version": 3
    }
  }
}
```

`order.placed`, for an order placed through an API client:

```json
{
  "type": "order.placed",
  "timestamp": "2026-12-27T19:54:10.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1201,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "placed",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "apiClientId": "cli_01mawhdag12400000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "paid",
      "refunded": false,
      "totalCents": 600,
      "balanceCents": 0,
      "updatedAt": "2026-12-27T19:54:10.000Z",
      "version": 2
    }
  }
}
```

`order.taken`:

```json
{
  "type": "order.taken",
  "timestamp": "2026-12-27T20:01:30.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1240,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "ready",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "paid",
      "refunded": false,
      "totalCents": 600,
      "balanceCents": 0,
      "takenAt": "2026-12-27T20:01:30.000Z",
      "updatedAt": "2026-12-27T20:01:30.000Z",
      "version": 4
    }
  }
}
```

`order.handed_over`:

```json
{
  "type": "order.handed_over",
  "timestamp": "2026-12-27T20:03:05.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1251,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "handedOver",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "paid",
      "refunded": false,
      "totalCents": 600,
      "balanceCents": 0,
      "takenAt": "2026-12-27T20:01:30.000Z",
      "updatedAt": "2026-12-27T20:03:05.000Z",
      "version": 5
    }
  }
}
```

`order.cancelled`, a rejection by the bar after the customer paid (the payment goes back):

```json
{
  "type": "order.cancelled",
  "timestamp": "2026-12-27T19:58:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1219,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "cancelled",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "nothingDue",
      "refunded": true,
      "totalCents": 0,
      "balanceCents": 0,
      "reason": "Se’ns ha acabat la tònica",
      "updatedAt": "2026-12-27T19:58:00.000Z",
      "version": 3
    }
  }
}
```

`order.payment_updated`, part of a pickup order paid:

```json
{
  "type": "order.payment_updated",
  "timestamp": "2026-12-27T19:55:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1205,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "placed",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "pickup" },
      "paymentState": "partlyPaid",
      "refunded": false,
      "totalCents": 1200,
      "balanceCents": 700,
      "updatedAt": "2026-12-27T19:55:00.000Z",
      "version": 2
    }
  }
}
```

`order.expired` (it never got a number):

```json
{
  "type": "order.expired",
  "timestamp": "2026-12-27T20:15:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1288,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "status": "expired",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "pickup" },
      "paymentState": "nothingDue",
      "refunded": false,
      "totalCents": 0,
      "balanceCents": 0,
      "updatedAt": "2026-12-27T20:15:00.000Z",
      "version": 2
    }
  }
}
```

`order.updated`, a station undid «ready»:

```json
{
  "type": "order.updated",
  "timestamp": "2026-12-27T20:02:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1246,
  "data": {
    "order": {
      "id": "ord_01mawhdag10400000000000001",
      "number": 12,
      "status": "placed",
      "channel": "customer",
      "customerId": "cus_01mawhdag12000000000000001",
      "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
      "paymentState": "paid",
      "refunded": false,
      "totalCents": 600,
      "balanceCents": 0,
      "updatedAt": "2026-12-27T20:02:00.000Z",
      "version": 4
    }
  }
}
```

`menu.entry_updated`: `entry` is the whole `MenuEntry` as it is now, as in `GET /events/{eventId}/menu`. Here a bingo card goes off sale during a round:

```json
{
  "type": "menu.entry_updated",
  "timestamp": "2026-12-27T20:05:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1242,
  "data": {
    "entry": {
      "id": "ent_01mawhdag31g00000000000003",
      "productId": "prd_01mawhdag30r00000000000003",
      "categoryId": "cat_01mawhdag31800000000000003",
      "stationId": "sta_01mawhdag11m00000000000001",
      "name": "Cartró normal",
      "alcohol": false,
      "vatRate": 10,
      "allowNotes": false,
      "customerVisible": true,
      "sortOrder": 1,
      "availability": { "kind": "unavailable", "reason": "Durant la quina" },
      "variants": [{ "id": "var_01mawhdag40w00000000000004", "name": "Cartró normal", "priceCents": 1200 }],
      "optionGroups": [],
      "combinations": [],
      "illustration": {
        "url": "https://comandes.barrakudesbegur.org/v1/illustrations/product-cartro-normal.svg",
        "mediaType": "image/svg+xml"
      },
      "updatedAt": "2026-12-27T20:05:00.000Z"
    }
  }
}
```

A removed menu entry sends no webhook. It shows on the public stream as `menu.entry_removed`.

`event.updated`, the event opening:

```json
{
  "type": "event.updated",
  "timestamp": "2026-12-27T19:00:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 2,
  "data": { "event": { "id": "evt_01mawhdag10000000000000001", "status": "open", "customerOrdering": { "paused": false } } }
}
```

While customer ordering is paused, `customerOrdering` is `{ "paused": true, "message"?: "…" }`.

`webhook.test` (`seq` is the event's current one):

```json
{
  "type": "webhook.test",
  "timestamp": "2026-12-27T18:00:00.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1,
  "data": { "message": "Hola des de Comandes" }
}
```
