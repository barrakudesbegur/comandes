# comandes

Orders and payments for Barrakudes' events. The first one is the Quina Musical, on 27 Dec 2026.

- What to build: `docs/spec/` (README, domain, api, screens) and `docs/plan.md`.
- Words: `GLOSSARY.md`. Use its terms in code, UI and docs. For example "member", never "volunteer" or "staff".
- Why things are as they are: `docs/adr/`.
- Look: `design/theme/` (the Pastel tokens), `design/illustrations/`, `design/icons/`, and `design/mockups/` once it's there.

## Layout

| Path | What |
|---|---|
| `packages/domain` | Pure TypeScript rules: pricing, order state machine, order numbers, change, permissions, illustration resolution |
| `packages/contract` | Zod 4 schemas and the oRPC contract. The build writes `openapi.json` |
| `packages/client` | The typed client (fetch, plus SSE with catch-up), for the apps and for quina |
| `apps/api` | The Cloudflare Worker, the `EventRoom` Durable Object, D1 and R2 |
| `apps/member` | Expo app for iOS, Android and web: phone layout plus the tablet bar view |
| `apps/customer` | Svelte 5 web app: the customer app plus the ready board |
| `docs/ops/` | Infrastructure notes and the commands only the user runs. No secrets |

## Standards

**Typing**
- TypeScript at its strictest:
  - `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
  - No `any`, no `!` non-null assertions, no `@ts-ignore`.
  - `as` only right after a runtime check, with a comment.
- Validate at every boundary with Zod: requests, responses, storage reads, env, webhooks.
- Money is integer cents (`number`, branded). Ids are branded strings.

**Linting**
- Type-aware and strict. Zero warnings are allowed, so a warning fails CI.
- Don't disable a rule inline without a reason in the same comment.

**Tooling**
- Use the latest stable versions, with exact pins.
- Backwards compatibility barely matters: prefer the modern API.
- When unsure, search online for the current best practice and follow it.

**Tests**
- vitest.
- Every rule in `packages/domain` has unit tests.
- API behaviour has tests in the Workers pool.
- Fix the code, never the test, unless the test is wrong.

**UI**
- Texts are in Catalan, short and natural, in a few words.
- Every colour, font, radius and shadow comes from the theme tokens. Light and dark both work.
- **Optimistic updates** for every mutation:
  - an `Idempotency-Key`;
  - rollback with a short error toast if the change fails;
  - mutations persisted to ride out brief drops (ADR 0007).
- **Meaningful animations** for things like arrivals, state changes, success, the cart bump and sheet transitions.
  - Make them quick, 150–300 ms, with springs.
  - Respect reduced motion.
- **Haptics** on meaningful taps. Selection taps get a selection tick; payments, ready and handover get success; sold-out and conflicts get warning; failures get error.
- Accessible: labels on every control, tap targets of 44 pt or more, contrast that passes, and text that scales.

## Rules for working here

- **This repo is public.** Never commit:
  - secrets or keys;
  - the association's NIF or D-U-N-S number;
  - people's names or emails;
  - Stripe or Cloudflare account ids, except where the tooling requires them.

  Local secrets go in gitignored `.dev.vars` files. Live secrets are set by the user, with the commands listed in `docs/ops/secrets.md`.
- **Several agents work in this tree at once:**
  - Stay inside the paths your task owns. If you need a change elsewhere, make the smallest one and say so in your report.
  - Don't commit, stash, reset, check out or clean. The lead commits.
  - Format and lint only your own paths.
  - Install dependencies only with `scripts/dep.sh` (see Commands). It holds a lock, so two installs never run at once.
- **Ask the user for nothing.** Make the decision, write it down (in the code or `docs/plan.md` › Decisions log), and continue.

## Commands

Node 26 and npm (`.nvmrc`). Run from the repo root.

| What | Command |
|---|---|
| Everything (CI runs this) | `npm run check`: typecheck, lint, format check, tests |
| One workspace | `npm run check -w @comandes/<domain\|contract\|client\|theme\|api\|member\|customer>` |
| Its parts | `npm run typecheck -w …` · `npm run lint -w …` · `npm run lint:fix -w …` · `npm run format -w …` · `npm test -w …` |
| One test file | `npx vitest run packages/domain/test/pricing.test.ts` |
| Add a dependency | `scripts/dep.sh <workspace> [-D] <pkg>@<version>…` (e.g. `scripts/dep.sh apps/api -D foo@1.2.3`) |
| Add an Expo/native module | `scripts/dep.sh apps/member --expo <pkg>…` (Expo picks the SDK's version) |
| Other npm commands, locked | `scripts/dep.sh sync` (after editing a package.json) · `scripts/dep.sh npm dedupe` |
| API locally | `npm run dev -w @comandes/api` (wrangler dev on :8787; first `cp apps/api/.dev.vars.example apps/api/.dev.vars`) |
| API types after editing wrangler.jsonc | `npm run types -w @comandes/api` |
| D1 migration | `npx wrangler d1 migrations create DB <name> --cwd apps/api` |
| Customer app | `npm run dev -w @comandes/customer` (Vite on :5173, proxies `/v1` to :8787) · `npm run build -w @comandes/customer` |
| Member app | `npm run dev -w @comandes/member` (Expo; press `w` for web) · `npm run export:web -w @comandes/member` |
| Expo health | `npm run doctor -w @comandes/member` (`expo install --check` and `expo-doctor`) |
| openapi.json | `npm run build -w @comandes/contract` |

- Workspaces import each other's TypeScript source (`@comandes/domain` → `packages/domain/src/index.ts`); there is no build step. Relative imports name the file with its `.ts` extension.
- Never run `npm install` directly: always `scripts/dep.sh`. Pins are exact.
