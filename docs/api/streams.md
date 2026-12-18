# Live updates: streams and the member WebSocket

Every change at an event goes into its **event log**, numbered by `seq`: 1, 2, 3… for that event. Three live channels are fed from it, so a client that has seen `seq` N has seen everything up to N that its channel carries:

| Channel | Path | For |
|---|---|---|
| The public stream (SSE) | `GET /events/{eventId}/stream` | Anyone: the event opening, closing or pausing, menu changes, the ready board, and the venue map being saved. |
| A customer's stream (SSE) | `GET /events/{eventId}/customers/me/stream` | One customer's orders, or the one order a pay token reaches. |
| The member WebSocket | `GET /events/{eventId}/live` | Comandes' own member app only. |

Servers get the same news as [webhooks](webhooks.md). Changes always go through REST: the streams only carry them out.

## How the SSE streams work

A stream is one long `GET` answered with `Content-Type: text/event-stream`. It starts with a `retry` line, then sends one message per change:

```text
retry: 3000

id: 1236
event: message
data: {"type":"snapshot","seq":1236,"at":"2026-12-27T20:00:20.000Z","event":{"status":"open","customerOrdering":{"paused":false}},"readyBoard":{"ready":[7,9],"preparing":[11,12]},"venueMapVersion":4}

: ping

id: 1240
event: message
data: {"type":"ready_board.updated","seq":1240,"at":"2026-12-27T20:06:00.000Z","readyBoard":{"ready":[7,9,11],"preparing":[12]},"change":{"kind":"ready","number":11}}

```

- **`id`** is the message's `seq`. **`event`** is always `message`, so `EventSource`'s `onmessage` gets them all. **`data`** is one JSON object, whose `type` says what it is. It repeats the `seq` and adds `at`, when it happened.
- **`: ping`** is a comment, sent every 20 s so proxies keep the connection open. If you read the stream with `fetch`, treat 45 s without a single byte as a dead connection, and reconnect.
- **`retry: 3000`** tells `EventSource` to wait 3 s before reconnecting.
- A stream gets only what concerns it, so its `seq`s have gaps. That's normal.
- **The first message is a `snapshot`** of the current state, unless you resume (below). Its `id` is the event's current `seq`.
- A connection can drop at any moment: a phone changing cells, a server restart. Reconnect with `Last-Event-ID`, as `EventSource` does by itself.
- **Unknown `type`s** may be added within `/v1`: skip them.

### Resuming with Last-Event-ID

Send the last `seq` you applied as `Last-Event-ID: 1240` (or as `?lastEventId=1240`, for a client that opens a new `EventSource` itself). `EventSource` sends the header by itself when it reconnects.

- If the log still has what you missed (up to 1000 entries), you get just those messages, with no snapshot.
- Otherwise you get a fresh `snapshot`, as on a first connection.

So **handle a `snapshot` at any moment by replacing your state**, and apply each other message only if its `seq` is higher than the last one you applied.

### Authentication, and EventSource tickets

| Stream | Accepts |
|---|---|
| Public | Nothing at all, `Comandes-Client`, a member session, or a ticket |
| Customer's | `Authorization: Bearer ct_…` (send `Comandes-Client` too), `Authorization: Bearer ptk_…`, or a ticket |

**With `fetch`** (what `@comandes/client` does everywhere), send the headers as for any other call. It's the better choice: you see the pings, and no token ends up in a URL.

**With `EventSource`**, which can't send headers, get a **stream ticket** first:

```sh
curl -X POST "$API/stream-tickets" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT" \
  -H 'Content-Type: application/json' \
  -d '{"eventId":"evt_01mawhdag10000000000000001","stream":"customerOrders"}'
```

```json
{ "ticket": "stk_3ahrz6dmv29gqy5ckt18fpx4bjs07enw", "expiresAt": "2026-12-27T20:01:00.000Z" }
```

```ts
const source = new EventSource(`${API}/events/${eventId}/customers/me/stream?ticket=${ticket}`);
source.onmessage = (message) => apply(JSON.parse(message.data));
source.onerror = () => {
  // A ticket lasts 60 s. Once EventSource gives up (readyState CLOSED), get a new ticket and
  // open a new EventSource with ?ticket=…&lastEventId=<the last seq you applied>.
};
```

- `stream` is `event` (the public stream), `customerOrders` (a customer's), or `live` (the member WebSocket).
- A ticket lasts **60 s** and can be used again until then, so `EventSource`'s own reconnects work. It's bound to the caller, the event and the stream.
- A customer token gets `customerOrders` and `event` tickets. A pay token gets a `customerOrders` ticket for its one order. Members get `live` and `event` tickets.

The public stream needs no credential, so `EventSource` can open it directly, from one of your allowed origins.

## The public stream

`GET /events/{eventId}/stream`. For customer apps (the menu and the table picker stay current, ordering pauses show at once) and for ready boards.

| `type` | Fields | What |
|---|---|---|
| `snapshot` | `event`, `readyBoard`, `venueMapVersion` | The event's state, the ready board and the venue map's version now. |
| `event.updated` | `event` | Opened, closed or reopened, or customer ordering paused or resumed. Also when a manager changes the event's settings, such as who takes payments on customers' phones (ADR 0015): `event` doesn't say what changed, so read `GET /events/{eventId}` again for `paycomet` and `stripe`. |
| `menu.entry_updated` | `entry` | A menu entry as it is now: prices, availability, sold-out options. Entries hidden from customers are never sent, and members-only variants and options are left out of those that are (ADR 0019). |
| `menu.entry_removed` | `menuEntryId` | Taken off the menu. |
| `menu.category_updated` | `category` | A category the menu holds, as it is now: its name, order, tone or icon changed in the catalog. Replace yours by id; ignore an id you don't hold. Categories with no entry customers see are never sent. |
| `ready_board.updated` | `readyBoard`, `change` | A pickup number is `preparing` (placed, or «ready» undone), became `ready` (chime and highlight it), or is `gone` (collected, cancelled, or brought to the customer instead). |
| `venue_map.updated` | `version` | The venue map was saved, or copied from another event: tables, labels, landmarks or areas may have changed. |

Every message also has `seq` and `at`. `event` is `{ status, customerOrdering: { paused, message? } }`, and `readyBoard` is `{ ready: [...], preparing: [...] }`: pickup numbers, oldest first. Deliveries and on-the-spot orders are never on the ready board.

The snapshot doesn't carry the menu. After a snapshot, fetch `GET /events/{eventId}/menu` again: you may have missed menu changes.

Nor does it carry the tables. `GET /events/{eventId}/tables` answers the venue map's `version`; when a `venue_map.updated` or a snapshot's `venueMapVersion` is higher than yours, fetch it again. A table id you saved may be gone from the new map.

```json
{ "type": "venue_map.updated", "seq": 1244, "at": "2026-12-27T19:12:00.000Z", "version": 5 }
```

```json
{
  "type": "event.updated",
  "seq": 1241,
  "at": "2026-12-27T20:06:00.000Z",
  "event": {
    "status": "open",
    "customerOrdering": { "paused": true, "message": "La barra està plena, torna-ho a provar en uns minuts." }
  }
}
```

```json
{
  "type": "menu.entry_updated",
  "seq": 1242,
  "at": "2026-12-27T20:06:00.000Z",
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
    "updatedAt": "2026-12-27T20:06:00.000Z"
  }
}
```

```json
{ "type": "menu.entry_removed", "seq": 1243, "at": "2026-12-27T20:07:00.000Z", "menuEntryId": "ent_01mawhdag21g00000000000002" }
```

```json
{
  "type": "menu.category_updated",
  "seq": 1245,
  "at": "2026-12-27T20:09:00.000Z",
  "category": {
    "id": "cat_01mawhdag31800000000000003",
    "name": "Begudes",
    "sortOrder": 1,
    "tone": "drink",
    "icon": {
      "url": "https://comandes.barrakudesbegur.org/v1/illustrations/icon-refresc.3f9a1c0b7d22.svg",
      "mediaType": "image/svg+xml"
    }
  }
}
```

## A customer's stream

`GET /events/{eventId}/customers/me/stream`, with the customer token. Every change to that customer's orders at the event, each with the whole order.

| `type` | Fields | What |
|---|---|---|
| `snapshot` | `orders` | Every order of this customer at the event. |
| `order.created` | `order` | An order paid now was placed and is waiting for its payment. |
| `order.placed` | `order` | Placed: it has its `number` (paid now: the payment succeeded). |
| `order.ready` | `order` | Ready: to collect, or about to be delivered. |
| `order.taken` | `order` | A member is bringing it («De camí»). |
| `order.handed_over` | `order` | Collected or delivered. |
| `order.cancelled` | `order` | Cancelled, or rejected with a `cancellation.reason` to show. |
| `order.payment_updated` | `order` | A payment or a refund changed what it owes. |
| `order.expired` | `order` | Paid now, but not paid within 15 minutes. |
| `order.updated` | `order` | Anything else: ready undone, a line removed or given away, or a pickup a member brings to them instead (`handover` is now a delivery with `fromPickup`, ADR 0014): «Te la portem a la taula B3». |

`order` is always the whole `Order` as it is now (the same shape as `GET /events/{eventId}/orders/{orderId}`, shown in [quickstart.md](quickstart.md#6-place-the-order)): replace your copy, and show what `type` says happened. Every message also has `seq` and `at`.

```text
id: 1236
event: message
data: {"type":"order.placed","seq":1236,"at":"2026-12-27T20:00:20.000Z","order":{"id":"ord_01mawhdag10400000000000001",…,"number":12,"status":"placed",…,"version":2}}
```

A pay token's stream (a member's pay QR) is the same, for its one order.

## With @comandes/client

```ts
import { subscribeEvents } from '@comandes/client';

const stream = subscribeEvents(client, {
  stream: 'customerOrders', // or 'event' for the public stream
  eventId,
  lastEventId: saved, // optional: resume after a seq you stored
  onStatus: ({ state }) => showLive(state === 'open'),
});

for await (const message of stream) {
  if (message.type === 'snapshot') replaceOrders(message.orders);
  else if (message.type === 'unknown') continue; // newer than this app: a fresh snapshot follows
  else upsertOrder(message.order);
  save(stream.lastEventId);
}
```

- It streams with `fetch`, sends the headers, reconnects with `Last-Event-ID` (1 s, doubling to 30 s, with jitter), drops messages it has already seen, and treats 45 s without a byte as a dead connection.
- Coming back online, or the page being shown again, reconnects at once. In React Native, call `stream.reconnect()` when the app returns to the foreground, and create the client with `fetch` from `expo/fetch`, which can stream.
- A message it can't apply arrives as `{ type: 'unknown', raw }`, and the stream starts over from a fresh snapshot.
- `transport: 'eventSource'` uses `EventSource` with tickets, for platforms where only that streams.
- `stream.close()`, or an `AbortSignal`, ends it.

## The member WebSocket (first-party apps)

The member app, the bar view and the manager tools follow an event over a WebSocket. It needs a member session, so **it isn't for third-party apps**. It's described here for completeness, and in `MemberSocketMessage` in the contract.

```text
GET /v1/events/{eventId}/live?ticket=stk_…&lastEventId=1234
Upgrade: websocket
```

- Open it with a `live` stream ticket (browsers can't send headers on a WebSocket), or a member session's `Authorization` header on native platforms. `lastEventId` is the last `seq` you applied.
- Every frame is a JSON text message with a `type`:

| `type` | Fields | What |
|---|---|---|
| `snapshot` | `event`, `menu`, `orders` | The first message: the event (as members see it), the whole menu, and the open orders (`placed` and `ready`), oldest first. |
| `resumed` | `seq` | The first message instead of a snapshot, when `lastEventId` let the server catch up: the missed deltas follow. |
| `order.upserted` | `order`, `change` | An order as it is now. Drop it from open lists once it's closed. `change` says what happened (`type`), and who did it (`memberId`, `identification`). |
| `menu.entry_updated` | `entry` | A menu entry as it is now. |
| `menu.entry_removed` | `menuEntryId` | Taken off the menu. |
| `menu.category_updated` | `category` | A category the menu holds, as it is now: its name, order, tone or icon changed. Replace yours by id; ignore an id you don't hold. |
| `event.updated` | `event` | The event's settings or state changed. |
| `changed` | `resource`, `change` | Something to fetch again over REST: `stations`, `venueMap`, `assignments`, `cashBoxes`, `unmatchedPayments`, `managers` or `devices`. |

- Every message after the first has `seq`, `prevSeq` and `at`. Members don't see every entry of the log, so `seq`s have gaps; `prevSeq` is the `seq` of the message before it **on this socket**. If it isn't the last `seq` you got, you missed something: reconnect without `lastEventId` for a fresh snapshot.
- New `type`s may be added: skip them, but still follow their `seq` and `prevSeq`.
- **Keep-alive** is plain text: send `ping`, get `pong`. The server answers it without waking the event's Durable Object. `connectMemberSocket()` in `@comandes/client` pings every 20 s and reconnects when no `pong` comes within 10 s.
- Close code **4001** means the session or the device was ended: sign in again rather than reconnecting.
