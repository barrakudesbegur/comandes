# Contributing to comandes

comandes is built by Barrakudes, a youth association in Begur, for its own events. Issues and pull requests are welcome. Keep the calendar in mind: the Quina Musical is on 27 Dec 2026, the API is frozen from 14 Dec (see [docs/api](docs/api/README.md#versions-and-the-freeze)), and nothing is deployed while an event is open.

## Set up

Follow [README › Getting started](README.md#getting-started): Node 26, `scripts/dep.sh sync`, a local `.dev.vars`, the seed, then the API and the apps. Before you open a pull request, `npm run check` must be green.

## The standards

[CLAUDE.md](CLAUDE.md) is the rulebook, for people and coding agents alike. In short:

- **TypeScript at its strictest.** No `any`, no `!` non-null assertions, no `@ts-ignore`. `as` only right after a runtime check, with a comment saying why.
- **Zod at every boundary:** requests, responses, storage reads, env and webhooks.
- **Money is integer cents** (`Cents`, branded), and ids are branded strings.
- **Lint with zero warnings.** Don't disable a rule inline without the reason in the same comment.
- **Dependencies** at their latest stable version, pinned exactly, and added only with `scripts/dep.sh` (never `npm install`).
- **UI:** short, natural Catalan texts; every colour, font, radius and shadow from the theme tokens, in light and dark; optimistic updates for every change, with an `Idempotency-Key` and a rollback toast; quick, meaningful animations that respect reduced motion; haptics on meaningful taps; labels, 44 pt targets, contrast that passes and text that scales.

**This repo is public.** Never commit secrets or keys, the association's NIF or D-U-N-S number, people's names or emails, or Stripe and Cloudflare account ids (except where the tooling needs them). Local secrets go in gitignored `.dev.vars` files. Live secrets are set by a maintainer, with the commands in [docs/ops/secrets.md](docs/ops/secrets.md).

## The words

[GLOSSARY.md](GLOSSARY.md) names everything, and code, UI and docs use its terms. A **member**, never "volunteer", "staff" or "user". A **customer**, never "client". An **order**, never "ticket". A **handover**, a **give-away**, a **menu entry**. The Catalan UI has its own words («comanda», «fitxa»), which the glossary lists too.

A new idea gets its term in the glossary first, with the words to avoid.

## Decisions

- **An ADR** in [docs/adr/](docs/adr) is for a decision that's hard to reverse, surprising without its context, or a real trade-off. Number it after the last one (`0009-short-title.md`). Its title states the decision. A few short paragraphs say what was decided, why, the options turned down, and who decided when (a role, never a name).
- **A smaller decision** the spec didn't settle gets one line in [docs/plan.md › Decisions log](docs/plan.md#decisions-log): the date, the workstream, the decision and why.
- **The spec** in [docs/spec/](docs/spec/README.md) changes when what comandes does changes.

## Adding an endpoint

Contract first, then the rules, then the API, then the client and the apps.

**1. The contract** ([`packages/contract`](packages/contract))

- New enum values, id kinds and problem codes go in [`packages/domain`](packages/domain/src) (`enums.ts`, `ids.ts`, `problems.ts`). The contract builds its Zod schemas from them, so the API, `openapi.json` and the apps can't disagree on a spelling.
- Schemas go in `src/resources/*.ts`, wrapped in `component()` so they get a name in `openapi.json`. Optional fields use `.exactOptional()`: responses leave a field out rather than send `null`.
- The operation goes in `src/routes/*.ts` with `operation({ method, path, operationId, summary, tag, auth, access, problems })`. Anything about one event goes under `/events/{eventId}`, so the Worker can route it to that event's Durable Object. A POST that creates something takes `idempotencyHeaders`, and a write that depends on what was read takes `If-Match`.
- Add it to `contract` in `src/contract.ts`, in its group. That's how the typed client names it (`client.orders.create`).
- Run `npm run build -w @comandes/contract` and commit `openapi.json` and `openapi-3.2.json`. CI fails if they're out of date.
- Within `/v1`, only add. oasdiff comments on every pull request, and from 14 Dec it fails on a breaking change.

**2. The rules** ([`packages/domain`](packages/domain))

Any rule (a price, a state change, a permission) is a pure function in `packages/domain/src`, with unit tests in `packages/domain/test`. Every rule there has tests. The domain has no dependencies: it runs in the Durable Object's hot path and in the apps.

**3. The API** ([`apps/api`](apps/api))

- Implement it as `os.<group>.<name>.handler(...)`. Before your handler runs, the oRPC guard checks the contract's `auth`, so a handler only checks what's specific to it: roles, ownership, scopes.
- A change to an event is a room command: `defineCommand` in `src/features/<area>/`, registered in `src/features/index.ts`, and called from its procedure with `runInRoom(...)`. Reads use `queryRoom(...)`. Procedures are wired in `src/features/procedures.ts`, or in `src/api/router.ts` for the platform's.
- Test it in `apps/api/test/`. Those tests run in workerd through `@cloudflare/vitest-plugin`, with real D1 and Durable Objects. A room command's test also checks its rows written, because the Durable Object's writes are counted. `test/contract-coverage.test.ts` lists the operations not implemented yet.
- A D1 change is a new migration: `npx wrangler d1 migrations create DB <name> --cwd apps/api`. Migrations only add, because a rollback never undoes one.

**4. The client** ([`packages/client`](packages/client/README.md))

The typed client builds its operations from the contract, so a new one is there by itself. Add tests in `packages/client/test` only if it changes what the client does (headers, retries, streams).

**5. The apps and the docs**

Use it from the apps through the client, with an optimistic update. If the change shows to integrators, update [docs/api/](docs/api/README.md), and [docs/spec/api.md](docs/spec/api.md) if the outline changes.

## Tests

- **vitest** everywhere. `npm test` runs every workspace's tests; `npm test -w @comandes/<workspace>` runs one; `npx vitest run <file>` runs one file.
- **The domain:** every rule has unit tests.
- **The API:** behaviour is tested in the Workers pool (workerd), through the HTTP API.
- **The customer app:** Playwright end-to-end tests against the mock API (`npm run e2e -w @comandes/customer`).
- **Fix the code, never the test**, unless the test is wrong.

## Pull requests

- One change per pull request, with what and why. Link the spec section or the ADR it follows.
- For UI changes, add screenshots in light and dark.
- CI runs `npm run check`, builds the deployable bundles, checks that `openapi.json` is current, and runs oasdiff on the contract.
- By contributing, you agree that your contribution is licensed under the [GPL-3.0-or-later](LICENSE), like the rest of comandes.

To report a vulnerability, don't open an issue: follow [SECURITY.md](SECURITY.md).
