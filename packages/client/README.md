# @comandes/client

The typed client of the comandes API. It has no framework, so it runs in browsers, React Native, Cloudflare Workers and Node. It's built on `fetch` (you can inject your own) and on oRPC's `OpenAPILink`, from the contract in `packages/contract`.

- **`createComandesClient()`** gives every operation as a typed function: `client.orders.create(input, options)`.
- **`subscribeEvents()`** opens the SSE streams. They reconnect, catch up by `seq` and detect dead connections.
- **`connectMemberSocket()`** opens the member WebSocket. It resumes from `seq`, detects gaps and reports online or offline.
- **`verifyWebhook()`** checks a Standard Webhooks delivery, for receivers such as quina's cloud.

## Creating a client

```ts
import { createComandesClient } from '@comandes/client';

const client = createComandesClient({
  baseUrl: 'https://comandes.barrakudesbegur.org/v1',
  clientKey: 'cpk_…', // an app on another origin, such as quina's player
  auth: { kind: 'customer', token: () => localStorage.getItem('ct') ?? undefined },
});

const event = await client.events.get({ params: { eventId } });
```

### Auth modes

```ts
// A customer's phone. The token may be missing until the first order creates the customer.
{ kind: 'customer', token: () => storedToken }

// A server, such as quina's cloud. Never put a secret key in an app.
{ kind: 'secret', secretKey: env.COMANDES_SECRET_KEY }

// The member app on a phone or a shared device. After a 401 the client refreshes the
// session itself, once for all the requests waiting on it, and saves the new tokens.
{ kind: 'member', tokens: { get: () => secureStore.read(), set: (tokens) => secureStore.write(tokens) } }

// The member app's web build: the session is an httpOnly cookie. Requests go with
// credentials: 'include' and Comandes-CSRF: 1.
{ kind: 'memberCookie' }

// The pay page of a member's pay QR.
{ kind: 'pay', token: 'ptk_…' }
```

### What every call gets

- **Idempotency.** Every POST, PUT, PATCH and DELETE gets an `Idempotency-Key`, and each retry of the call sends the same key. A mutation queued to ride out a drop has to keep its own key: make one with `newIdempotencyKey()`, store it with the mutation, and pass `{ idempotencyKey }` every time you send it.
- **Retries.** Network errors, timeouts, 429, 502, 503, 504 and `idempotencyKeyInUse` are retried with backoff and jitter. The client waits as long as `Retry-After` says, but gives up at once when that's over 30 s. You can tune this with `retry`, or turn it off with `retry: false`.
- **Validation.** Every response is checked against the contract's schema.
- **Call options.** `{ ifMatch: order }` sends `If-Match: "3"`, and the types require it wherever the contract does. `{ actingMember: 'mem_…' }` and `{ approval: 'apr_…' }` work too, and so do `signal` and `timeoutMs`. A shared device can set `actingMember: () => picked` on the client instead.

```ts
await client.orders.cancel({ params: { eventId, orderId: order.id } }, { ifMatch: order, approval });
```

### Errors

```ts
import { isComandesError } from '@comandes/client';

try {
  await client.orders.create({ params: { eventId }, body });
} catch (error) {
  if (isComandesError(error, 'priceChanged')) showTotal(error.problem.totalCents);
  else if (isComandesError(error, 'soldOut')) showLeft(error.problem.remaining);
  else throw error;
}
```

- **`ComandesError`** is a problem+json error (RFC 9457). It has `type`, `status`, `title`, `detail`, `code`, and `problem` with the code's own fields. A code this version doesn't know comes back as `code: 'unknown'`, with the body kept.
- **`ComandesNetworkError`** means the API couldn't be reached. `timedOut` says whether it was a timeout.
- **`ComandesResponseError`** means the response didn't match the contract.

## Streams

```ts
import { subscribeEvents } from '@comandes/client';

const stream = subscribeEvents(client, {
  stream: 'customerOrders', // or 'event': the public stream (opening, pauses, menu, ready board)
  eventId,
  lastEventId: saved, // optional: resume after a seq you stored
  onStatus: ({ state }) => setLive(state === 'open'),
});

for await (const event of stream) {
  if (event.type === 'snapshot') replaceOrders(event.orders);
  else upsertOrder(event.order);
  save(stream.lastEventId);
}
```

- You can use callbacks (`onEvent`), async iterators, or both. Iteration stops when you `close()`, when `signal` aborts, or when the last iterator `break`s and there's no `onEvent`.
- After a drop it reconnects with `Last-Event-ID`, and it drops events whose `seq` it has already seen. A connection with no bytes (not even the server's 20 s pings) for `heartbeatTimeoutMs` (45 s) counts as dead. Coming back online, or the page being shown again, skips the wait. In React Native, call `stream.reconnect()` from `AppState`.
- **React Native** has no `EventSource`, and its built-in `fetch` can't stream. Create the client with `fetch` from `expo/fetch`, which is the global `fetch` from Expo SDK 56. Without a streaming fetch, the subscription closes with `StreamUnsupportedError`.
- **`transport: 'eventSource'`** is for platforms that can only stream through `EventSource`. It opens the stream with a ticket from `POST /stream-tickets`, and gets a fresh one whenever `EventSource` gives up. It can't see the pings.

## Member WebSocket

```ts
import { connectMemberSocket } from '@comandes/client';

const socket = connectMemberSocket(client, {
  eventId,
  onMessage: (message) => applyToCache(message), // snapshot, resumed, order.upserted, changed…
  onStatus: ({ online }) => setOnline(online),
});
```

- Each connection opens with a fresh stream ticket and resumes with `lastEventId`.
- A `prevSeq` that doesn't match the last `seq` means a message was missed, so the socket reconnects for a fresh snapshot.
- It sends `ping` every 20 s. With no `pong` within 10 s, it reconnects with backoff.
- Close codes 4400–4499 and 1008 stop it for good.
- In React Native or Node you can pass `createWebSocket` to make the socket yourself.

## Webhooks

```ts
import { verifyWebhook, WebhookVerificationError } from '@comandes/client';

export default {
  async fetch(request: Request, env: Env) {
    try {
      const { id, payload } = await verifyWebhook(request, { secret: [env.WHSEC_CURRENT, env.WHSEC_PREVIOUS] });
      if (await alreadyHandled(id)) return new Response(null, { status: 204 });
      if (payload.type === 'order.ready') await notify(payload.data.order);
      return new Response(null, { status: 204 });
    } catch (error) {
      if (error instanceof WebhookVerificationError) return new Response(error.reason, { status: 400 });
      throw error;
    }
  },
};
```

- It checks the HMAC-SHA256 signature with WebCrypto, and the timestamp within 5 minutes.
- Several secrets work at once, so you can rotate on either side.
- It returns the payload, typed and checked against the contract.
- Verify the raw body. Express needs `express.raw()`.

## In comandes, publishing and vendoring

- The workspaces import `src/` directly, so there's no build step.
- `npm run build -w @comandes/client` writes `dist/` with tsdown. It's a package of its own:
  - ESM and `.d.ts`, with the contract inlined;
  - `exports`, `files`, `sideEffects: false`, and zod and oRPC as its only dependencies;
  - the source commit in a header and in `gitHead`.
- To publish: `npm publish packages/client/dist`.
- quina-musical vendors it with `scripts/vendor-client.sh <dest>` and depends on it as `"@comandes/client": "file:<dest>"`.
