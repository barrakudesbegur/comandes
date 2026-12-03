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
webhook-signature: v1,FoY2fm5R14Ctq8NbqiERaboJJ0ZtYJHcOAv7WYypnEs=

{"type":"order.ready","timestamp":"2026-12-27T20:00:00.000Z","eventId":"evt_01mawhdag10000000000000001","seq":1234,"data":{"order":{"id":"ord_01mawhdag10400000000000001","number":12,"status":"ready","channel":"customer","customerId":"cus_01mawhdag12000000000000001","handover":{"kind":"delivery","destination":{"kind":"table","tableId":"k7m2q","tableLabel":"🌵"}},"paymentState":"paid","refunded":false,"totalCents":600,"balanceCents":0,"updatedAt":"2026-12-27T20:00:00.000Z","version":3},"change":{"type":"order.ready","lineIds":["lin_01mawhdag10800000000000001","lin_01mawhdag20800000000000002"]}}}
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
      case 'order.taken':
      case 'order.updated':
        // Drop it if you've seen a higher version; then fetch the order and act on that (see "Ordering").
        await queueOrderRefresh(payload.eventId, payload.data.order.id, payload.data.order.version, payload.data.change);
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

- for an order, keep the `data.order.version` (or `seq`) of the last update you applied, and **drop any update with a lower one**;
- treat an order message as a notice that the order changed, not as a step to replay. **Fetch the order before acting on it** (`GET /events/{eventId}/orders/{orderId}` with your secret key) and act on what it says now. `data.order` is a summary as of that change, and `data.change` a hint of what moved, good for showing something at once. This is the pattern Stripe recommends for its own thin events ([event destinations](https://docs.stripe.com/event-destinations)): a burst of parts, or a retry that arrives late, then never makes you act on a state that's already gone;
- a menu entry or event message carries the whole thing as it is now: apply it if its `seq` is the newest you've seen.

**Duplicates.** The same message can arrive more than once. Drop it by `webhook-id`, kept for at least a day. Applying an update twice is harmless if you also do the `seq` check.

**Missed something?** A secret key with the `orders` scope can read the full order with `GET /events/{eventId}/orders/{orderId}`, or every order changed since a time with `GET /events/{eventId}/orders?updatedSince=<ISO time>` (oldest change first, paginated).

**Rotating the secret.** When an admin rotates it, the old secret keeps signing too, for 24 h: each delivery carries both signatures. Deploy the new secret within that time. Passing both to `verifyWebhook` covers the switch.

## Event types

| `type` | When | `data` |
|---|---|---|
| `order.placed` | An order is placed: at once when it's paid at handover or a member placed it, and once its payment succeeded when it's paid now. From then on it has its `number` (on-the-spot orders never have one). | `{ order, change }` |
| `order.ready` | Everything still to hand over is ready: the whole order, or the rest after a part was handed over. A part ready while the rest is prepared is an `order.updated`. | `{ order, change }` |
| `order.taken` | A member is bringing some of a delivery («De camí»). It fires for each part taken: the lines that got ready after the member left are taken, and fire it, later. `change.lineIds` are the lines on their way now. | `{ order, change }` |
| `order.handed_over` | Its last part was collected, delivered or handed over on the spot. Earlier parts are `order.updated`. | `{ order, change }` |
| `order.cancelled` | Cancelled by the customer or a member, or rejected by the bar (with `reason`). | `{ order, change }` |
| `order.payment_updated` | What it owes or has paid changed: a payment or a refund. | `{ order, change }` |
| `order.expired` | Paid now, but not paid within 15 minutes. | `{ order, change }` |
| `order.updated` | Any other change a customer may see, parts included. `change.type` says which: a part ready, ready undone, a part handed over, a line removed or given away, a pickup brought to the customer instead (see `data.change`). | `{ order, change }` |
| `menu.entry_updated` | A menu entry was added or changed: prices and their label, availability, sold-out options. One PATCH sends one. | `{ entry }` |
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
| `handover` | `{ "kind": "pickup", "destination"? }`, `{ "kind": "delivery", "destination": …, "fromPickup"? }` or `{ "kind": "onTheSpot" }`. A destination is `{ "kind": "table", "tableId", "tableLabel" }` or `{ "kind": "place", "place" }`. A pickup's is where the customer said they'd be. `fromPickup` (`{ memberId, at }`) marks a pickup a member brought instead ([ADR 0014](../adr/0014-a-pickup-can-be-brought.md)). |
| `paymentState` | `nothingDue`, `unpaid`, `partlyPaid` or `paid`. |
| `refunded` | Whether any money went back, or is going back. |
| `totalCents` | What it costs. |
| `balanceCents` | What's still to pay. |
| `takenAt?` | While a member is bringing some of it: when the latest part was taken. Which lines are on their way is on the order's lines (`taken`), in the full order. |
| `reason?` | The cancellation or rejection reason, for the customer. |
| `updatedAt`, `version` | Its last change. `version` goes up by one on each. |

### `data.change`

Every order message also says what changed: the event log entry behind it, finer than the webhook's `type`, and the lines that change touched.

| Field | What |
|---|---|
| `type` | The entry. The same as the webhook's `type` for most, but `order.updated` has one of: `order.ticket_ready` (a part ready while the rest is prepared), `order.ticket_unready` or `order.unready` (ready undone), `order.lines_handed_over` (a part handed over, with more still to come), `order.line_removed`, `order.line_given_away`, or `order.handover_changed` (a pickup a member brings to the customer instead: it's a delivery now, [ADR 0014](../adr/0014-a-pickup-can-be-brought.md)). |
| `lineIds` | The lines whose marks the change moved: ready, ready no more, taken, handed over, removed or given away. Every line, for an order placed as it's created; none, for a change to its money or status only (`order.payment_updated`, a cancellation, and the `order.placed` of an order paid now, which only comes once it's paid). |

Orders are handed over in parts ([ADR 0010](../adr/0010-orders-are-handed-over-line-by-line.md)), and members take lines, not orders ([ADR 0012](../adr/0012-members-take-lines-not-orders.md)): the drinks can be on their way while the bikini is still at the grill. `change` lets you tell the customer the right thing at once («Les begudes són de camí»). When one change moves the whole order, as when the last part gets ready, only the whole-order message goes out (`order.ready`, not `order.updated` as well), and its `lineIds` are the lines that got ready. Fetch the order for the full picture: each line has `readyAt`, `taken` and `handedOver`, and its `lineName` to say what it is («2 Estrelles», with `countedLineName`; [ADR 0011](../adr/0011-every-pick-has-a-line-name.md)).

**A pickup brought instead.** When nobody came for a pickup, or a member chose to bring it straight away, the order becomes a delivery to where the customer said they'd be: an `order.updated` with `change.type` `order.handover_changed` and `lineIds: []`, and `handover` is now `{ "kind": "delivery", "destination": …, "fromPickup": { "memberId", "at" } }`. The number stays, and leaves the ready board. Then the usual delivery messages follow: `order.taken` when a member takes it, `order.handed_over` at the table. When the member takes it in the same tap, `order.taken` comes right after, and both carry the taken lines in `lineIds`. To tell the customer «No t'hem vist: te la portem», compare `fromPickup.at` with the lines' `readyAt` in the full order.

Messages logged before `change` existed (only retries still in flight when it was added) carry their entry's type and an empty `lineIds`.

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
    },
    "change": { "type": "order.ready", "lineIds": ["lin_01mawhdag10800000000000001", "lin_01mawhdag20800000000000002"] }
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
    },
    "change": { "type": "order.placed", "lineIds": [] }
  }
}
```

`order.taken`, the drinks on their way while the bikini is still at the grill:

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
      "status": "placed",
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
    },
    "change": { "type": "order.taken", "lineIds": ["lin_01mawhdag10800000000000001"] }
  }
}
```

`order.handed_over`, the bikini, the last part:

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
      "updatedAt": "2026-12-27T20:03:05.000Z",
      "version": 7
    },
    "change": { "type": "order.handed_over", "lineIds": ["lin_01mawhdag20800000000000002"] }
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
    },
    "change": { "type": "order.cancelled", "lineIds": [] }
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
    },
    "change": { "type": "order.payment_updated", "lineIds": [] }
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
    },
    "change": { "type": "order.expired", "lineIds": [] }
  }
}
```

`order.updated`, a part ready: the drinks, while the bikini is still at the grill. A part handed over, ready undone or a line removed look the same, with their own `change.type`:

```json
{
  "type": "order.updated",
  "timestamp": "2026-12-27T20:00:40.000Z",
  "eventId": "evt_01mawhdag10000000000000001",
  "seq": 1236,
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
      "updatedAt": "2026-12-27T20:00:40.000Z",
      "version": 3
    },
    "change": { "type": "order.ticket_ready", "lineIds": ["lin_01mawhdag10800000000000001"] }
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
      "availability": { "kind": "unavailable", "reason": "Durant la quina", "audience": "customers" },
      "variants": [{ "id": "var_01mawhdag40w00000000000004", "name": "Cartró normal", "priceCents": 1500 }],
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
