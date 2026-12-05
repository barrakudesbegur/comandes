# Load test: a Quina Musical night (30 Nov 2026)

`load/night.ts` played a whole night against `wrangler dev` on a laptop ([load/README.md](../../load/README.md) says how to run it). It used apps/api as of commit 981adcd plus that day's work in progress, and compressed 4 hours into 30 minutes (8×).

- **The cast:** 400 orders, 300 customers, 20 members, 3 bar tablets, 2 ready boards, and quina's cloud running 30 rounds.
  - Each customer had their own stream plus the public one.
  - Each member and tablet had a member WebSocket.
  - The 30 rounds made 120 card PATCHes.
- **At the peak,** 589 streams were open.
- **Stripe was off,** so every payment was cash or Datàfon.

## In short

- **Rows written:** 5,982 for the night (15 per order), plus 77 to set it up.
  - A real night, with phone payments and Web Push, comes to about 8,000.
  - That's 8 % of Workers Free's 100,000 a day. But that quota is shared by the whole account, and quina used all of it on 30 Nov, so Workers Paid is still needed (plan.md › Decisions log). On Paid it's nothing.
- **Every per-command figure in ROWS.md holds.** What ROWS.md misses is the outbox's cursor row: 751 rows here, and up to about 1,300 at the real pace.
- **Rows read: 821,857, the main finding.** `EventLog.since()` reads the whole log on every call. That's 16 % of Free's 5 million a day, and it grows with the square of the night's length. The fix is a one-line query change (below).
- **Latency, p50 / p95:**
  - Commands: 16–46 ms / 50–210 ms.
  - Each command run alone: 11–15 ms. quina's card PATCH alone: 45 ms.
- **Fan-out from the room to a screen, p50 / p95:** member WebSocket 7 / 43 ms, customer stream 13 / 75 ms, public stream 36 / 111 ms. From a member's tap to every screen: 41 / 153 ms.
- **CPU:** 1.6–4.2 ms of JavaScript per request (Worker and room together), and 8.5 ms for quina's card PATCH. The busiest minute used 8 % of one core.
- **Errors:** 1 in 2,732 requests. A customer cancelled an order the bar had just marked ready, and got 403 `forbidden`, a code `cancelOrder` doesn't declare.
- **Nothing else went wrong:**
  - no stream dropped;
  - the room never restarted;
  - every order closed;
  - all 104 customer pickups saw «Llest» on their own stream.

## Rows written

Measured with the room's own `rowsWritten` (the local-only `GET /v1/internal/rooms/{eventId}/stats`), per command.

| Command | Calls | Rows | Per call | ROWS.md |
|---|---:|---:|---:|---|
| `orders.create` | 400 | 1,401 | 3.50 | 3; 4 for a customer's first order; +1 per limited entry |
| `payments.create` | 394 | 1,202 | 3.05 | 3; 4 for a member's first cash |
| `orders.markTicketReady` | 387 | 1,161 | 3.00 | 3 with a key |
| `orders.take` | 167 | 516 | 3.09 | 3 for one |
| `orders.handOver` | 122 | 366 | 3.00 | 3 with a key |
| `menu.updateEntry` (quina 120, manager 3) | 123 | 306 | 2.49 | 2 for availability; 3 for a price and availability |
| `customers.create` | 100 | 200 | 2.00 | not listed |
| `undoTicketReady`, `refund`, `cancel`, `removeLine`, `reject` | 27 | 79 | 2.9 | 2–3 |
| **Commands** | **1,720** | **5,231** | | |
| The outbox's `integrations.outbox` row (no command) | | **751** | | not listed |
| **The night** | | **5,982** | | about 6,500 estimated |

**The outbox row.**
- **What writes it:** after a command that sends a push (a new order, «Llest», «M'ho emporto», a handover), the room's alarm runs the push outbox. The outbox saves its cursor in `meta['integrations.outbox']`, one row per run. Probing one command at a time gives +1 row after a create, a «Llest» or a take, and +1 or 2 after a payment that hands the order over.
- **Why it's 751 here:** runs within 0.5 s are merged into one, which happened often at 8× speed.
- **At the real pace,** almost every such command gets its own run: about 1,300 rows.

**A real night:**

| | Rows |
|---|---:|
| Commands, as measured | 5,231 |
| The outbox row at the real pace | ~1,300 |
| quina's webhooks, delivered. Their cursor shares the outbox row; only runs with nothing but webhooks add one | ≤ 400 |
| Phone payments, pay QR and Tap to Pay. Stripe was off here; each costs 0–3 rows more than cash, about 200 of them | ≤ 600 |
| Web Push subscriptions, and their purge after the close (about 150 customers) | ~300 |
| The menu set up the day before (about 40 entries × 3), and opening | ~200 |
| **Total** | **~8,000** |

## Rows read

The night read 821,857 rows, about 480 per command, almost all in `EventLog.since()` (`apps/api/src/room/log.ts`).

- **Why:** it runs `SELECT … FROM log WHERE last_seq > ? ORDER BY seq`. `last_seq` has no index, so SQLite reads every row of the log however few it returns.
- **Who calls it:**
  - every outbox run, so after nearly every command;
  - every webhook retry;
  - every stream that reconnects with `Last-Event-ID`.
- **Why it grows:** each call reads the log as it is then, so reads grow with the square of the night.
- **When quina's endpoint fails:** the first run, where every webhook delivery failed (see the end), read **4.7 million**. Each retry run read the log five times (8,752 rows) to send one entry.

Workers Free allows 5 million rows read a day, for the whole account; Paid includes 25 billion a month.

**Fix:** use the primary key. `WHERE seq >= coalesce((SELECT max(seq) FROM log WHERE seq <= ?), 0) ORDER BY seq`, keeping the filter on each entry's `seq` in JavaScript. A call then reads what it returns, plus one row.

## Latency

Milliseconds, from the script to the API and back. Every request went through wrangler's local proxy.

| Operation | n | p50 | p95 | p99 |
|---|---:|---:|---:|---:|
| `orders.create`, customer | 260 | 42 | 190 | 608 |
| `orders.create`, on the spot (tablet / phone) | 45 / 45 | 21 / 19 | 146 / 109 | 205 / 170 |
| `orders.create`, member delivery | 30 | 25 | 120 | 147 |
| «Llest» (`tickets.ready`) | 387 | 34 | 193 | 441 |
| «M'ho emporto» (`orders.take`) | 167 | 17 | 97 | 169 |
| `orders.handOver` | 122 | 46 | 182 | 311 |
| Cash at the table (hands the order over) | 134 | 22 | 212 | 402 |
| Cash at the till | 67 | 16 | 49 | 335 |
| Datàfon at pickup | 35 | 23 | 99 | 447 |
| quina's card PATCH | 120 | 45 | 159 | 350 |
| `customers.create` | 100 | 20 | 112 | 192 |
| `GET /menu` | 300 | 12 | 91 | 188 |
| `refunds.create` | 8 | 14 | 35 | 35 |
| `GET /metrics` | 15 | 20 | 215 | 215 |
| Opening a customer stream (to its snapshot) | 264 | 10 | 75 | 176 |

- **Noise:** the tails come from the laptop, not the API. Other agents' servers and tests ran at the same time. An earlier run on a quieter machine had every p95 under 90 ms.
- **The room's own work:** each command takes 3–4 ms (see CPU).
- **The rate limits:** the peak was 192 requests a minute, all from one IP, at 8× speed. That's about 25 a minute at the real pace, far under the 3,000 a minute per IP.

## Fan-out

From the room's `at` (when it ran the command) to the message's arrival, in milliseconds:

| Channel | Messages | p50 | p95 | p99 |
|---|---:|---:|---:|---:|
| Member WebSocket (20 phones) | 60,100 | 7 | 43 | 107 |
| Tablets' WebSocket (3) | 9,015 | 7 | 45 | 108 |
| Customer stream (264) | 1,041 | 13 | 75 | 205 |
| Public stream on customers' phones (300) | 131,020 | 36 | 111 | 286 |
| Ready boards (2) | 1,074 | 28 | 91 | 283 |
| Any channel, from when the command was sent | 121,319 | 41 | 153 | 374 |

The public stream is the slowest because the room serializes and encodes each message once per subscriber. With 300 of them, the last subscriber waits for the other 299.

## CPU

Each operation was run alone 20 times after the night, with every stream still open. The CPU figure is V8's profile of the isolate that runs both the Worker and the room locally: the JavaScript that Workers bill as CPU time.

| Operation | CPU ms | Alone, p50 ms |
|---|---:|---:|
| `GET /menu` | 1.6 | 10 |
| `customers.create` | 3.6 | 15 |
| `orders.create`, customer delivery | 3.5 | 13 |
| «Llest» | 3.7 | 13 |
| «M'ho emporto» | 2.8 | 11 |
| Cash that hands a delivery over | 3.5 | 14 |
| `orders.create`, on the spot | 4.2 | 13 |
| Cash at the till | 2.8 | 13 |
| quina's card PATCH | 8.5 | 45 |
| `GET /orders`, member | 1.8 | 7 |
| `GET /metrics` | 1.9 | 8 |

- **The 10 ms limit:** every request stays under Workers Free's 10 ms of CPU, even counting the room's share. On Paid the limit is 30 s.
- **The room's capacity:** at 3–4 ms a command, the room could take a few hundred commands a second. The night peaks at under one a second.
- **The night:** the whole workerd process's busiest minute used 5 s of CPU, 8 % of one core. That's an upper bound: it includes the dev proxy and local D1.
- **The card PATCH costs twice the rest** because the room sends the whole menu entry to some 325 subscribers (the public streams and the member sockets), serializing it once for each.

## Bottlenecks and recommendations

All of these are in apps/api, and were sent to the API agent with these numbers. No command writes more rows than ROWS.md says.

1. **The log scan (rows read).** Query `EventLog.since()` by the primary key (above). Fix it before quina's tests on staging: it's the one figure that could exhaust Workers Free's daily quota, and it gets worse every hour of the night.
2. **The outbox row.** About 1,300 rows a night, 15 % of the total.
   - Keep the push cursor in memory, or write it at most once a minute. Pushes are best effort and skip entries older than 2 minutes anyway, and a room with stream listeners isn't evicted during the event.
   - Then add it to ROWS.md.
3. **A customer cancelling a ready order gets 403 `forbidden`.** It should be `invalidTransition` with the order's status, which `cancelOrder` declares.
   - **The cause:** `allowedAuthorities()` returns `['manager']` for a ready order, so `checkOrderActor()` refuses the customer before the order's status is checked (packages/domain).
   - **How often:** 1 in 5 customer cancels in this test, when the bar marked the order «Llest» first.
4. **The public fan-out.** Serialize and encode each entry once for every public subscriber, not once per subscriber. Do the same for the heartbeat's `: ping`. quina's card PATCH would drop from 8.5 ms toward the 3 ms of other commands, and the public stream's delay would come close to the WebSocket's. This is low priority.
5. **Check on staging during the rehearsal:** the tail latency, D1's reads and writes, and Stripe's webhooks. None of them was measured here.

## Not covered

- **Stripe:** `payNow`, pay QR and Tap to Pay, with their webhooks and refunds.
- **Sending pushes:** Web Push and the member app's push (APNs, FCM) are off locally (the outbox still plans them). Google Sheets is off too.
- **D1:** sessions, stream tickets and its own idempotency records. Free allows 5 million rows read and 100,000 rows written a day there too.
- **The network:** between phones and Cloudflare, and between the Worker and the room. Locally they share one isolate.
- **The member app's own list requests:** the script relies on the WebSocket, as the app does once it's open.

## The first run: webhooks to quina's production

That day, the seed created quina's webhook endpoint in every environment, local included, at quina's real URL. The first full run's webhook deliveries all went out from the laptop and failed:
- up to about 2,100 messages;
- 822 retries still pending when the server stopped, which had made 2,489 attempts between them.

The seed now leaves that endpoint out locally (`apps/api/src/seed/run.ts`). The load script also disables any endpoint before the night starts.

That run is what a night costs if quina's endpoint is down throughout:
- 8,118 rows written, 2,866 of them outside commands, mostly `webhook_retries`;
- 4.7 million rows read, mostly from the log scan above.
