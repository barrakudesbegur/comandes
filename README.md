# comandes

comandes takes and tracks the orders and payments at the events of Barrakudes, a youth association in Begur. Customers order and pay from their phones, and members take, prepare, hand over and charge for orders from one app on phones, tablets and the web.

The first event is the Quina Musical, on 27 Dec 2026. The same app is then reused from one event to the next: an event is data, not code.

## Screenshots

Screenshots will come once the apps run on staging. Until then, the approved mockups are in [`design/mockups/`](design/mockups/), each in light and dark. They render inside the design canvas, not on GitHub.

| Screen | Mockup | Screenshot |
|---|---|---|
| Member app: Nova (menu, product sheet, cart, checkout) and the charge sheet | [`Main`](design/mockups/Main.dc.html) · [dark](design/mockups/MainDark.dc.html) | _to come_ |
| Member app: Comandes (list, filters, order detail) | [`MemberOrders`](design/mockups/MemberOrders.dc.html) · [dark](design/mockups/MemberOrdersDark.dc.html) | _to come_ |
| Member app: Per portar and the handover | [`MemberDeliver`](design/mockups/MemberDeliver.dc.html) · [dark](design/mockups/MemberDeliverDark.dc.html) | _to come_ |
| Bar view on a tablet | [`BarView`](design/mockups/BarView.dc.html) · [dark](design/mockups/BarViewDark.dc.html) | _to come_ |
| Shared device: acting member, manager PIN, enrolment | [`SharedDevice`](design/mockups/SharedDevice.dc.html) · [dark](design/mockups/SharedDeviceDark.dc.html) | _to come_ |
| Customer app: order, pay, follow | [`CustomerApp`](design/mockups/CustomerApp.dc.html) · [dark](design/mockups/CustomerAppDark.dc.html) | _to come_ |
| Ready board on a TV | [`ReadyBoard`](design/mockups/ReadyBoard.dc.html) · [dark](design/mockups/ReadyBoardDark.dc.html) | _to come_ |
| Menu editor | [`ManagerMenu`](design/mockups/ManagerMenu.dc.html) · [dark](design/mockups/ManagerMenuDark.dc.html) | _to come_ |
| Venue map builder and assigned tables | [`MapBuilder`](design/mockups/MapBuilder.dc.html) · [dark](design/mockups/MapBuilderDark.dc.html) | _to come_ |
| Live metrics | [`Metrics`](design/mockups/Metrics.dc.html) · [dark](design/mockups/MetricsDark.dc.html) | _to come_ |
| Closing the event and counting cash | [`CloseEvent`](design/mockups/CloseEvent.dc.html) · [dark](design/mockups/CloseEventDark.dc.html) | _to come_ |

## How it works

```mermaid
flowchart LR
  MA[Member app<br/>iOS · Android · web] -- REST · WebSocket --> W
  CA[Customer app<br/>and ready board] -- REST · SSE --> W
  QP[Other apps<br/>e.g. the quina player] -- REST · SSE --> W
  W[Worker<br/>REST /v1] --> DO[(EventRoom<br/>one per event)]
  W --> D1[(D1)]
  DO --> R2[(R2)]
  W -- webhooks --> QC[Other servers]
  ST[Stripe] -- webhooks --> W
```

- **One Cloudflare Worker** serves the REST API under `/v1`. It checks sessions and keys, applies CORS and rate limits, and sends everything about an event to that event's Durable Object.
- **`EventRoom`, one Durable Object per event,** with SQLite, is the only writer for the event's orders, payments, stock and order numbers. Every change goes into its event log, numbered by `seq`, which feeds the members' WebSockets, the SSE streams and the webhooks (ADR 0003).
- **D1** keeps what spans events: members, the catalog, events, API clients. **R2** keeps files.
- **Payments** go through Stripe: Tap to Pay on members' phones, and the Payment Element and Apple Pay or Google Pay on customers' phones. Cash and the bank's card terminals are recorded by hand.
- **Members** sign in through Cloudflare Access, and comandes issues its own sessions (ADR 0005).
- **Other apps** use the same typed REST API (ADR 0002). [docs/api/](docs/api/README.md) is for them.

The full picture, with the integrations and the stack, is in [docs/spec/README.md](docs/spec/README.md).

## The repo

npm workspaces. They import each other's TypeScript sources directly, with no build step.

| Path | What |
|---|---|
| [`packages/domain`](packages/domain) | The rules, in pure TypeScript: pricing, the order state machine, order numbers, change, permissions, which illustration to show |
| [`packages/contract`](packages/contract) | The API as Zod 4 schemas and an oRPC contract. Its build writes [`openapi.json`](packages/contract/openapi.json) |
| [`packages/client`](packages/client/README.md) | The typed client: fetch, SSE with catch-up, the member WebSocket, webhook verification |
| [`packages/theme`](packages/theme) | The Pastel design tokens, light and dark, for both apps |
| [`apps/api`](apps/api) | The Cloudflare Worker, the `EventRoom` Durable Object, D1 and R2. It also serves the customer app |
| [`apps/member`](apps/member/ARCHITECTURE.md) | The member app: Expo for iOS, Android and the web, with the phone layout and the tablet bar view |
| [`apps/member-web`](apps/member-web) | The Worker that serves the member app's web build on its own hostname |
| [`apps/customer`](apps/customer) | The customer app and the ready board: Svelte 5 |
| [`apps/access-sync`](apps/access-sync) | A small Worker that adds invited members to the Cloudflare Access list |
| [`design/`](design) | The theme tokens, the product illustrations, the token icons and the mockups |
| [`docs/`](docs) | The spec, the ADRs, the plan, the API guide and the operations notes |
| [`scripts/`](scripts) | Installing dependencies under a lock, deploying, vendoring the client |

## Getting started

You need **Node 26** (see [`.nvmrc`](.nvmrc)) and npm 11 or later, on macOS or Linux. Run everything from the repo root.

**1. Install.** `scripts/dep.sh` runs npm under a lock, because several people and agents may work in one tree. Never run `npm install` directly.

```sh
nvm use
scripts/dep.sh sync
```

**2. Configure the local API.** Copy the example, and fill in `SESSION_PEPPER`, `PIN_PEPPER` and `SEED_TOKEN` with random values (`openssl rand -base64 32`). Anything left empty, or set to `disabled`, switches that integration off (Stripe, Access, Google Sheets, push), and the rest still works. For card payments locally, add Stripe's test keys and forward its webhooks to `http://localhost:8787/v1/stripe/webhook` with the Stripe CLI. `.dev.vars` is gitignored.

```sh
cp apps/api/.dev.vars.example apps/api/.dev.vars
```

**3. Load the test data.** This applies the local D1 migrations, starts `wrangler dev` if nothing runs on :8787, and loads a made-up organization, two open events (`quina-prova` and `assaig`) with the Quina's menu and tables, and an API client. The ids and keys go to `.secrets/quina-local.json`, which is gitignored.

```sh
npm run seed:local -w @comandes/api
```

**4. Run the API** on http://localhost:8787. It builds the customer app first and serves it too. The API reference is at http://localhost:8787/v1/docs.

```sh
npm run dev -w @comandes/api
```

**5. Run the customer app** with hot reload on http://localhost:5173. It proxies `/v1` to :8787. Open http://localhost:5173/quina-prova, a table link such as `/quina-prova/t/<tableId>`, or the ready board at `/quina-prova/llestes`.

```sh
npm run dev -w @comandes/customer
```

**6. Run the member app on the web.** Start Expo, then press `w`. A dev build talks to the API on :8787 and offers «Entrada de prova», which signs in as any email without Cloudflare Access (local only).

```sh
npm run dev -w @comandes/member
```

### Without the API: the fake modes

For UI work you can run either app on its own, against a fake:

| App | Command | What you get |
|---|---|---|
| Customer app | `npm run dev:mock -w @comandes/customer` | An msw mock of the API with the Quina menu (`/quina-2026`). The bar plays itself, and a pretend payer replaces Stripe. `window.__mock` drives it by hand. |
| Member app | `EXPO_PUBLIC_FAKE_API=1 npm run dev -w @comandes/member` | An in-memory fake of the API. Sign in with «Entrada de prova». Any PIN but `0000` approves. |
| Member app, parts | `EXPO_PUBLIC_SELLING_FAKE=1` · `EXPO_PUBLIC_FAKE_MANAGE=1` | Fakes for selling, and for the manager tools, admin and metrics. |

The fakes exist only in dev builds.

## Commands

| What | Command |
|---|---|
| Everything CI runs: typecheck, lint, format check, tests | `npm run check` |
| One workspace | `npm run check -w @comandes/<domain\|contract\|client\|theme\|api\|member\|customer>` |
| One test file | `npx vitest run packages/domain/test/pricing.test.ts` |
| Rebuild `openapi.json` after a contract change | `npm run build -w @comandes/contract` |
| Add a dependency | `scripts/dep.sh <workspace> [-D] <pkg>@<version>` |

The full list is in [CLAUDE.md › Commands](CLAUDE.md#commands). Deploys and the commands only maintainers run are in [`docs/ops/`](docs/ops).

## Where things are decided

- **What to build:** [`docs/spec/`](docs/spec/README.md): the domain, the API outline and the screens.
- **Why it is as it is:** [`docs/adr/`](docs/adr), one short record per decision.
- **The plan and the smaller decisions:** [`docs/plan.md`](docs/plan.md) and its decisions log.
- **The words:** [`GLOSSARY.md`](GLOSSARY.md). Code, UI and docs all use them: a **member**, never "staff" or "volunteer".
- **The look:** [`design/`](design): the Pastel tokens, the illustrations, the icons and the mockups.
- **Running it:** [`docs/ops/`](docs/ops): infrastructure, deploys, secrets (the commands, never the values) and the night's runbook.
- **Building on the API:** [`docs/api/`](docs/api/README.md).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability, follow [SECURITY.md](SECURITY.md), not a public issue.

## Licence

comandes is free software under the [GNU General Public License, version 3 or later](LICENSE) (`GPL-3.0-or-later`).
