# Load test: a Quina Musical night

`load/night.ts` plays a whole Quina night against a local API, compressed into 30 minutes, and measures what it costs. The latest results and what they mean are in [docs/ops/load-test.md](../docs/ops/load-test.md).

## Run it

You need Node 26 and `apps/api/.dev.vars` (`cp apps/api/.dev.vars.example apps/api/.dev.vars`; the script reads its `SEED_TOKEN`).

```sh
load/serve.sh --clean     # terminal 1: the API on :8788, with its own empty state
node load/night.ts        # terminal 2: the night (about 35 minutes), then the report
```

- **Quick check (3 minutes):** `node load/night.ts --minutes 2 --orders 40 --customers 30 --members 5 --calibrate 5`.
- **Results:** the report prints in the terminal, and a JSON summary is saved to `load/.wrangler/results/`.
- **Clean up:** stop `serve.sh` with Ctrl+C, then `rm -rf load/.wrangler`.

`serve.sh` bundles `apps/api` once and serves that bundle, with `apps/api`'s own `wrangler.jsonc` and `.dev.vars`. Edits to `apps/api` during a run therefore don't reload the server, which would drop every stream and restart the room. Its state lives in `load/.wrangler/state`, apart from `npm run dev`'s.

You can also point the script at `npm run dev -w @comandes/api` with `--base http://localhost:8787`. That server reloads on every edit, though, and keeps the data from earlier runs.

The script seeds the server itself, through the same `POST /v1/internal/seed` that `npm run seed:local` uses. It doesn't write `.secrets/quina-local.json`.

### Options

| Flag | Default | |
|---|---|---|
| `--base` | `http://localhost:8788` | The API |
| `--minutes` | `30` | How long the night lasts. Real-world delays (preparing, walking) are scaled from a 4-hour night |
| `--orders` | `400` | 65 % from customers, 22.5 % at the till on the spot, 7.5 % members' deliveries, 5 % members' pickups |
| `--customers` | `300` | Phones. Half use quina's app (its client key), half the customer web app (same origin) |
| `--members` | `20` | Members' phones, each on the member WebSocket |
| `--tablets` | `3` | Bar tablets (shared devices): two at Barra, the rest at Cuina |
| `--boards` | `2` | Ready boards on the public stream |
| `--public-share` | `1` | Share of customers who also keep the public stream open, as the customer app does |
| `--calibrate` | `20` | Runs per operation in the calibration after the night (`0` skips it) |
| `--origin` | `http://localhost:8787` | The API's `PUBLIC_ORIGIN`, which the customer web app sends |

## What happens

- **Setup:**
  - the seed;
  - 20 members and a manager sign in (dev login, synthetic `@barrakudesbegur.org` accounts);
  - a Cuina station takes Bikini (limited to 40). Setup resolves the required menu entries from the Quina seed keys and stops if one is missing or the kitchen assignment and stock limit failed;
  - three tablets are enrolled;
  - any webhook endpoint is disabled, because a local run must never deliver to quina's real URL. The night then waits for the room's 60 s endpoint cache to run out;
  - every member socket and both ready boards open.
- **Customers** arrive over the first half of the night:
  - Each loads the menu and opens the public stream.
  - A third sign in to quina's app first: they get a token and their own stream before ordering. The rest get both with their first order.
  - They order cards (40 %) or drinks and food, to a table or to pick up, paying at handover (Stripe is off locally).
  - When the price changed or the item sold out, they reload the menu and try once more.
  - 3 % plan to cancel. When the time comes, they skip the action if the order is ready or any line has already been handed over, just as the customer app does. The report counts those skips separately. A `forbidden` response to a cancellation is still an error.
- **Members:**
  - Orders on the spot at the till, on a phone or on a Barra tablet, paid at once in cash (75 %) or by Datàfon.
  - Deliveries and pickups.
  - «M'ho emporto» for one to three ready deliveries at a time, then payment at the table, which hands the order over.
  - The tablets mark tickets «Llest». 2 % are undone and marked again.
  - At the bar, pickups are paid and handed over. The runner gives the customer stream 30 s to show a ready pickup. A card can be ready already in the opening snapshot when the customer gets their token with the order. Later updates count too. Now and then an ID check fails and the alcohol line comes off.
  - 1 % of orders are rejected. The manager refunds 2 % and checks the metrics.
- **quina's cloud** (secret key): 30 rounds. Each takes both card entries off sale, then puts them back at that round's price.
- **The manager:** Clara sells out and comes back, and Bikini is restocked to 20.
- **After the night:**
  - The script waits for every order to close.
  - Then it calibrates: each operation alone, 20 times in a row, with every stream still open. Aigua is delivered to a table and Birra is sold on the spot.

## What it measures

| What | How |
|---|---|
| Latency and errors per operation | Each request is timed. Expected problems (sold out, price changed, a race lost) are counted apart from errors |
| Kitchen coverage | Counters for orders with a Cuina ticket and orders with both Barra and Cuina tickets. The mix is random, so a short run may miss either scenario |
| Rows written by the room | `GET /v1/internal/rooms/{eventId}/stats`, which answers only when `ENVIRONMENT=local`. It reads the room's own `rowsWritten` counters (what Cloudflare bills), in total and per command, since the room woke |
| Fan-out delay | Every SSE and WebSocket message: from its `at` (when the room ran the command) to its arrival, per channel. And from when the command was sent, matched by `seq` |
| CPU per operation | In the calibration: V8's sampling profiler on workerd's own inspector, for the JavaScript the Worker and the room run (one isolate locally). That's what Workers bill as CPU time |
| CPU over the night | The whole workerd process's CPU (`ps`), minute by minute. This is an upper bound: it also counts the dev proxy, local D1 and the rate-limit simulation. Nothing attaches to the server during the night, because a profiler session at the peak stalled the inspector |

## Limits

- Local workerd isn't Cloudflare:
  - the Worker and the room share one isolate and one thread;
  - there's no network between them;
  - D1 and the rate limits are simulated.
  - Latencies are a floor, and CPU is the right order of magnitude.
- Every request comes from one IP. That's close to the venue's Wi-Fi, but stricter than phones on carrier NAT.
- Stripe is off, so phone payments (`payNow`, pay QR, Tap to Pay) and their webhooks aren't run. docs/ops/load-test.md adds them from `apps/api/ROWS.md`.
- `npx tsc -p load`, `npx eslint load` and `npx vitest run --root load` check the script without running a night.
