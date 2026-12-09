# @comandes/client

The typed client of the comandes API. It has no framework, so it runs in browsers, React Native, Cloudflare Workers and Node. It's built on `fetch` (you can inject your own) and on oRPC's `OpenAPILink`, from the contract in `packages/contract`.

- **`createComandesClient()`** gives every operation as a typed function: `client.orders.create(input, options)`.
- **`subscribeEvents()`** opens the SSE streams. They reconnect, catch up by `seq` and detect dead connections.
- **`connectMemberSocket()`** opens the member WebSocket. It resumes from `seq`, detects gaps and reports online or offline.
- **`verifyWebhook()`** checks a Standard Webhooks delivery, for receivers such as quina's cloud.
- **`@comandes/client/contract`** has the contract's schemas, `PROBLEMS` and the domain's pricing and illustration rules as values, for mocks and for apps that check things themselves.

Everything the API sends is checked against the contract, **leniently by default**: an API that grows doesn't break the apps already on people's phones. See [When the API is newer than the app](#when-the-api-is-newer-than-the-app).

## Creating a client

```ts
import { createComandesClient } from '@comandes/client';

const client = createComandesClient({
  baseUrl: 'https://comandes.barrakudesbegur.org/v1',
  clientKey: 'cpk_…', // an app on another origin, such as quina's player
  auth: { kind: 'customer', token: () => localStorage.getItem('ct') ?? undefined },
  onValidationIssue: (issue) => log.warn('comandes contract', issue), // see below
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
- **Retries.** Network errors, timeouts, 429, 502, 503, 504 and `idempotencyKeyInUse` are retried with backoff and jitter. The client waits as long as `Retry-After` says, but gives up at once when that's over 30 s. `featureDisabled` is a 503 that's never retried: the feature (payments, pay links, the sheet, Terminal, push) is switched off, so it throws at once. You can tune this with `retry`, or turn it off with `retry: false`.
- **Deadlines.** A change gets an answer quickly (see below).
- **Validation.** Every response is checked against the contract's schema, leniently unless you ask for `strict`.
- **Call options.** `{ ifMatch: order }` sends `If-Match: "3"`. The types require it wherever the contract does, and the client checks it at run time too: a call without it is refused with a `TypeError` that says so, before anything is sent. `{ actingMember: 'mem_…' }` and `{ approval: 'apr_…' }` work too, and so do `signal`, `timeoutMs` and `deadlineMs`. A shared device can set `actingMember: () => picked` on the client instead.

```ts
await client.orders.cancel({ params: { eventId, orderId: order.id } }, { ifMatch: order, approval });
```

### Timeouts and deadlines

The defaults are for a crowded 5G cell on the night of the Quina. There, a request either answers within a couple of seconds or is stuck on a connection that died (a handover between cells, a NAT that forgot it), and a fresh attempt usually gets through. Retrying a change is safe because it sends the same `Idempotency-Key`: the server does it once and replays its answer.

|                                  | GET                | POST, PUT, PATCH, DELETE     |
| -------------------------------- | ------------------ | ---------------------------- |
| Per attempt                      | 20 s (`timeoutMs`) | 6 s (`unsafeTimeoutMs`)      |
| The whole call, retries included | none               | 15 s (`deadlineMs`)          |
| Retries                          | 3, with backoff    | 3, with backoff, within 15 s |

So a tap gets an answer within 15 s: typically two full attempts and a short third. No attempt starts with less than 1 s left, and no `Retry-After` is waited for past the deadline. When the deadline is over, the call throws its last error (a timeout is a `ComandesNetworkError` with `timedOut: true`). **The change may still have happened**: send it again later with the same `idempotencyKey`, and the server answers as it did the first time. Set the three on the client, or `timeoutMs` and `deadlineMs` per call (a per-call `deadlineMs` works for a GET too). The values are exported as `CALL_DEFAULTS`.

### Errors

```ts
import { isComandesError } from '@comandes/client';

try {
  await client.orders.create({ params: { eventId }, body });
} catch (error) {
  // `lines`: the lines whose price label changed (sent with `expectedPriceLabel`), with their label and price now.
  if (isComandesError(error, 'priceChanged')) showTotal(error.problem.totalCents, error.problem.lines ?? []);
  else if (isComandesError(error, 'soldOut')) showLeft(error.problem.remaining);
  else throw error;
}
```

- **`ComandesError`** is a problem+json error (RFC 9457). It has `type`, `status`, `title`, `detail`, `code`, and `problem` with the code's own fields. A code this version doesn't know comes back as `code: 'unknown'`, with the body kept. A known code whose fields are newer (an `eventStatus` it doesn't know, say) keeps its code.
- **`ComandesNetworkError`** means the API couldn't be reached. `timedOut` says whether it was a timeout.
- **`ComandesResponseError`** means the response can't be read (it isn't JSON), or, with `validation: 'strict'`, it doesn't match the contract.

### Paying on the bank's page

While the event has `redsys` (ADR 0017) or `paycomet` (ADR 0015), «Pagar ara» places the order with that `paymentProvider` and a `returnUrl` on one of your client's `allowedOrigins`, then sends the customer to the bank's page. They come back with `payment=ok` or `payment=ko` (and `orderId`) in the query; the order is paid when its stream says so. Both banks work the same way for you: for Redsys, `redirect.url` is comandes' own page, which posts the signed form to Redsys at once. An order placed without `paymentProvider` pays with Stripe, whatever the event's provider.

```ts
const event = await client.events.get({ params: { eventId } });
// Without either, pay with Stripe.js (`event.stripe`).
const provider = event.redsys !== undefined ? 'redsys' : 'paycomet';
try {
  const created = await client.orders.create({
    params: { eventId },
    body: { ...body, paymentChoice: 'payNow', paymentProvider: provider, returnUrl: `${location.origin}/comanda` },
  });
  if (created.redirect !== undefined) location.assign(created.redirect.url);
} catch (error) {
  // Switched to Stripe, or the bank's page can't start payments now: nothing was created. Pay with Stripe.js instead.
  if (isComandesError(error, 'paymentProviderChanged')) payWithStripe();
  else throw error;
}
```

Another try, after `payment=ko`: `client.payments.createRedirect({ params: { eventId, orderId }, body: { returnUrl } })`. On Redsys each call makes a new try (Redsys refuses an order number twice), so call it when the customer taps. A member's pay QR: `client.payments.createPayLinkRedirect(…)`.

## When the API is newer than the app

Within `/v1` comandes adds enum values, union members and fields. An app on someone's phone may be months older than the API, so by default the client is **lenient**:

- A response that doesn't match the contract is still returned, parsed wherever it can be. Nothing throws.
- The mismatch goes to **`onValidationIssue`** (`{ source, issues, received }`: `source` is `orders.get`, `streams.customerOrders`, `live`, `problem` or `webhook`). Log it: it means the app is behind the API.
- In dev builds it's also printed with `console.warn`. That's the default where `__DEV__` is set (React Native and Expo); a Vite app passes `devWarnings: import.meta.env.DEV`.

What comes through, and how the types say so:

| What's new                         | What you get                                                    | Its type                              |
| ---------------------------------- | --------------------------------------------------------------- | ------------------------------------- |
| An enum value (`status: 'onHold'`) | the string, as it came                                          | `OrderStatus \| UnknownString`        |
| A member of a discriminated union  | `{ kind: 'unknown', raw }`, with that union's own discriminator | `UnknownMember<'kind'>`, in the union |
| A field                            | dropped, as before                                              | (none)                                |
| Anything else that doesn't match   | the value as it came                                            | unchanged                             |

`UnknownString` is `string & Record<never, never>`: the known values still autocomplete and narrow. Because the unknown member's discriminator is the literal `'unknown'`, a `switch` still narrows every known member to its own fields, and the exhaustiveness check makes you handle the new case:

```ts
switch (order.handover.kind) {
  case 'delivery':
    return order.handover.destination;
  case 'pickup':
  case 'onTheSpot':
    return undefined;
  case 'unknown':
    return showUpdateTheApp(); // order.handover.raw is what came
}
```

All the client's types are built this way: `Order`, `Menu`, `ComandesOutputs`, `StreamEvent`, `MemberSocketMessage`, `WebhookPayload`, the problems. For any other schema, `Lenient<typeof Schema>` gives the same.

### Narrowing to the strict type

Code that needs the contract's exact type (a domain rule that takes an `OrderStatus`, a cache typed with `z.output`) parses the lenient value once more with the contract's schema. `Strict<typeof Schema>` is that type (`z.output`):

```ts
import { Order as OrderSchema } from '@comandes/client/contract';
import type { Order, Strict } from '@comandes/client';

function known(order: Order): Strict<typeof OrderSchema> | undefined {
  const parsed = OrderSchema.safeParse(order);
  return parsed.success ? parsed.data : undefined; // undefined: something newer, handle it as such
}
```

It succeeds for everything this version knows, and fails for an unknown value or an `{ kind: 'unknown', raw }` member. Do it once, where responses enter the app (a query function, say), so the rest of the app works with the strict types.

### Strict mode

`createComandesClient({ validation: 'strict' })` throws `ComandesResponseError` for any response that doesn't match, as it did before. It's for tests and CI, where a mismatch is a bug to see at once. `onValidationIssue` is still called. Streams and the socket report the mismatch to their `onError` and treat the message as unknown; `verifyWebhook` takes the same option.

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
  else if (event.type === 'unknown')
    continue; // newer than this app: a fresh snapshot follows
  else upsertOrder(event.order);
  save(stream.lastEventId);
}
```

- You can use callbacks (`onEvent`), async iterators, or both. Iteration stops when you `close()`, when `signal` aborts, or when the last iterator `break`s and there's no `onEvent`.
- After a drop it reconnects with `Last-Event-ID`, and it drops events whose `seq` it has already seen. An id-only frame (an `id:` with no data) moves `lastEventId` on too. A connection with no bytes (not even the server's 20 s pings) for `heartbeatTimeoutMs` (45 s) counts as dead. Coming back online, or the page being shown again, skips the wait. In React Native, call `stream.reconnect()` from `AppState`.
- **An event it can't apply** (a newer `type`, or one that can't be read) is delivered as `{ type: 'unknown', raw }`, and doesn't move `lastEventId` on: the app may have missed a change. The stream then reconnects without `Last-Event-ID` and starts over from a fresh `snapshot` (the `reconnecting` status has a `StreamResyncError`). A known event with a newer enum value is delivered as it came, and reported. Until the snapshot comes, `lastEventId` is `undefined`, so storing it means "start over", which is right.
- **Backoff.** Reconnects wait 1 s, doubling up to 30 s, with jitter. The backoff starts over only once a connection has stayed up for 10 s (`reconnect.stableAfterMs`), not as soon as it opens, so a proxy that accepts and drops every connection gets slower retries instead of a storm.
- **`204 No Content`** stops the stream for good, as the SSE standard says. The status is `{ state: 'closed', reason: 'noContent' }`, and iterators finish without an error. Other reasons it closes for good are `closed` (you closed it), `refused` (a 4xx such as an ended session, or `featureDisabled`: `error` says which) and `unsupported`.
- **React Native** has no `EventSource`, and its built-in `fetch` can't stream. Create the client with `fetch` from `expo/fetch`, which is the global `fetch` from Expo SDK 56. Without a streaming fetch, the subscription closes with `StreamUnsupportedError`.
- **`transport: 'eventSource'`** is for platforms that can only stream through `EventSource`. It opens the stream with a ticket from `POST /stream-tickets`, and gets a fresh one whenever `EventSource` gives up. It can't see the pings, id-only frames or a 204.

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
- A message type this version doesn't know is delivered as `{ type: 'unknown', raw }`: skip it. Its `seq` and `prevSeq` are still followed, so the chain stays whole.
- It sends `ping` every 20 s. With no `pong` within 10 s, it reconnects with backoff. The backoff starts over after 10 s of a stable connection, as for streams.
- Close codes (`SOCKET_CLOSE_CODES`):

  | Code                        | Meaning                                                                                                      | What the client does                                                                                                          |
  | --------------------------- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
  | 1000, 1001                  | A normal close, or the server going away (a deploy)                                                          | Reconnects                                                                                                                    |
  | 1008                        | Policy                                                                                                       | Stops for good: `reason: 'refused'`                                                                                           |
  | 4000                        | Sent by the client itself to start over (a gap in `seq`, a message it can't read)                            | Reconnects for a fresh snapshot                                                                                               |
  | 4001 (and 4002–4099)        | The API ended the socket's session or device: a sign-out, a revoked session or shared device, a closed event | Tries one session refresh. If it works, reconnects; if not, stops for good with `reason: 'sessionEnded'`: sign the member out |
  | 4400–4499                   | Refused                                                                                                      | Stops for good: `reason: 'refused'`                                                                                           |
  | Anything else (1006, 1011…) | A drop or a server error                                                                                     | Reconnects with backoff                                                                                                       |

  The error of a close for good is a `SocketRefusedError` with the `code` and its `reason` (`'sessionEnded'` or `'refused'`).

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
      return new Response(null, { status: 204 }); // also for { type: 'unknown' }, or comandes retries it for a day
    } catch (error) {
      if (error instanceof WebhookVerificationError) return new Response(error.reason, { status: 400 });
      throw error;
    }
  },
};
```

- It checks the HMAC-SHA256 signature with WebCrypto, and the timestamp within 5 minutes.
- Several secrets work at once, so you can rotate on either side.
- It returns the payload, typed and checked against the contract. Only a bad signature or timestamp (or missing headers) throws. Once the signature checks out, a `type` this version doesn't know comes back as `{ type: 'unknown', raw }`, and a known one with newer fields is repaired and reported to `onValidationIssue`. With `validation: 'strict'` those throw `invalidPayload` instead.
- Verify the raw body. Express needs `express.raw()`.

## @comandes/client/contract

```ts
import { exampleId, Order, PROBLEMS, priceOrder, resolveIllustration, toProblemBody } from '@comandes/client/contract';

// A mock that answers like the Worker does.
http.post('/v1/events/:eventId/orders', () =>
  HttpResponse.json(toProblemBody({ code: 'soldOut', status: 409, message: PROBLEMS.soldOut.title, data }), {
    status: 409,
    headers: { 'content-type': 'application/problem+json' },
  }),
);
```

- Everything `@comandes/contract` exports: every Zod schema (`Order`, `PublicStreamEvent`, `WebhookPayload`…), `PROBLEMS` and `PROBLEM_SCHEMAS`, `toProblemBody()`, `exampleId()`, the `contract`, and the strict types.
- From the domain: `resolveIllustration()`, the pricing rules (`priceOrder()`, `priceMenuEntryLine()`, `priceCustomAmountLine()` and the limits they check), and `PROBLEM_CODES`.
- It's a separate entry so that `@comandes/client` stays lean: an app that only calls the API doesn't take in what it doesn't use.

## In comandes, publishing and vendoring

- The workspaces import `src/` directly, so there's no build step.
- `npm run build -w @comandes/client` writes `dist/` with tsdown. It's a package of its own:
  - ESM and `.d.mts` for both entries, `@comandes/client` and `@comandes/client/contract`, with the contract and the domain inlined;
  - `exports`, `files`, `sideEffects: false`, and zod and oRPC as its only dependencies;
  - the source commit in each file's header and in `gitHead`.
- To publish: `npm publish packages/client/dist`.
- quina-musical vendors it with `scripts/vendor-client.sh <dest>` and depends on it as `"@comandes/client": "file:<dest>"`.
