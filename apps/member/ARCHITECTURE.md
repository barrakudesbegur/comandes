# The member app: how it's built

Expo SDK 58 (React Native 0.88, React 19.3, the React Compiler), one app for iOS, Android and the web (ADR 0006). Read CLAUDE.md first; this page is the map.

## Folders

| Path | What |
|---|---|
| `src/app/` | Routes only (Expo Router). Each file is a few lines that render a feature screen. |
| `src/features/<feature>/` | Screens and their logic: `selling` (W6), `orders` (W7), `bar` (W8), `manage`, `admin`, `metrics` (W9), `session` (sign-in, events, PIN), `dev` (the gallery). Each has a `mutations.ts`. |
| `src/ui/` | The components, from the mockups. Import from `@/ui`. |
| `src/api/` | The data layer. Import from `@/api`. |
| `src/auth/` | Sign-in (Access PKCE), the session, signing out. |
| `src/shell/` | App-wide glue: the current event (`useEventId`, `useCurrentEvent`, `useEventEyebrow`), placeholders. |
| `src/motion/` | Springs, layout animations, `usePressScale`, `useBump`, `useShake`. |
| `src/platform/` | Haptics, sounds, push, storage (MMKV), phone/tablet layout, over-the-air updates. |
| `src/theme/` | `useTheme`, `makeStyles`, category tones, the per-device theme override. |
| `src/art/` | Generated maps of the bundled illustrations and icons (`npm run sync-assets -w @comandes/member`). |
| `src/strings.ts` | Every text, in Catalan. |

## Routes

```
/                         → /events or /sign-in
/sign-in                  (auth)
/auth                     the OAuth redirect (web popup)
/events                   event picker (skips to the only open event; ?pick=1 to choose)
/pin                      first-time PIN
/admin                    admin stack (spans events)
/[eventId]                → nova, or bar on a shared tablet
/[eventId]/(tabs)         comandes · per-portar · nova (the raised +) · jo · mes
/[eventId]/comandes/[orderId]
/[eventId]/bar            the bar view (tablet)
/[eventId]/manage         manager stack
/[eventId]/metrics
/dev/ui                   the component gallery, both themes (dev builds)
```

Signed out, only `(auth)` exists; signed in, only `(app)` (`Stack.Protected` in the root layout). The `[eventId]` layout validates the id, provides the event, and keeps its live socket open. Phone or tablet comes from the window (`useDeviceLayout`), not the device.

## Adding a screen

1. Write it in `src/features/<feature>/FooScreen.tsx`, starting from `<Screen title eyebrow={useEventEyebrow()}>` (header, bubbles, offline banner, tab-bar clearance; `width="wide"` for the bar view and admin tables).
2. Add the route file: `export default FooScreen;` (or a small wrapper that validates params with the contract's id schemas, like `comandes/[orderId].tsx`).
3. Texts go in `src/strings.ts`. Data comes from `@/api` queries. Every change is a `defineMutation`.
4. A new component goes in `src/ui/` and in the gallery (`src/features/dev/UiGallery.tsx`), checked in light and dark.

## Data (`src/api/`)

- **Client.** `api` is `@comandes/client` (typed from the contract), configured in `client.ts`, the only file that knows the transport: bearer tokens in the secure store on native, the httpOnly cookie on the web, refresh on 401, the acting member on shared devices. Idempotency-Key, If-Match and approvals are call options: `api.orders.cancel({ params, body }, { idempotencyKey, ifMatch: order, approval })`. Errors become `ApiError` (`kind`, `status`, `problem`; `errorMessage(error)` gives the Catalan toast).
- **Strict reading.** `@comandes/client` returns lenient values (a newer API's enum values pass through); `api` parses every output once more with the contract's schema (`src/api/strict.ts`), so features only see `z.output` types. What doesn't parse is `ApiError('outdated')` («Actualitza l'app»); an order that doesn't is left out of the caches and listed by `useUnreadableOrders(eventId)`, to show read-only.
- **Queries.** TanStack Query 5, one `queryOptions` per resource in `queries.ts`, keys from `keys.ts` (everything of an event under `['event', id]`). Queries are `offlineFirst`; failures retry only when retrying can help.
- **Persistence.** The cache, paused mutations included, is persisted to MMKV for a day (synchronous, so the theme and the cache are there on the first frame; localStorage on the web). Every storage read is checked with Zod.
- **Mutations.** Every change goes through `defineMutation` (in the feature's `mutations.ts`, listed in `src/features/mutations.ts`) and `useOptimisticMutation`:

  ```ts
  export const markReady = defineMutation({
    key: ['orders', 'ready'],
    run: (input: Ready, { idempotencyKey }) => api.orders.ready({ params: input }, { idempotencyKey }),
    optimistic: (client, input) => optimisticUpdate<Order[]>(client, keys.orders.open(input.eventId), (orders) => …),
    onSuccess: (client, order) => upsertOrder(client, order),
  });
  const ready = useOptimisticMutation(markReady);
  ready.mutate({ eventId, orderId, stationId });
  ```

  Each `mutate` gets an Idempotency-Key kept in its variables, so retries and the resume after a restart reuse it. The optimistic change applies at once; offline, the mutation pauses and resumes when NetInfo says the network is back; a final failure restores the snapshot, plays the error haptic and shows a toast (`errorMessage` returns `null` to handle it yourself, e.g. `approvalRequired` opening the PIN pad). Mutations run in order (`scope: 'comandes'`) unless they set `scope: null`.
- **Live.** `useLiveConnection(eventId)` (the event layout) opens the member WebSocket through `connectMemberSocket`; each message lands in the cache (`live-apply.ts`): the snapshot fills the event, the menu and the open orders; `order.upserted` updates them by `seq`; `changed` refetches a resource. The resume cursor is a query, persisted with the data it describes. `useLiveStatus` drives the «Connectat» pill; `useLiveMessages` lets the bar view play a sound on arrivals.
- **Online.** `useOnline()` and `usePendingChanges()` feed the offline banner.

## Components (`src/ui/`)

Text (variants from the mockups) · Button (primary, ok, plain, soft, tint, danger; sm/md/lg; loading; press spring and haptic) · IconButton · Glyph (UI symbols) · Card (category tones, `well`, selected) · Chip · Pill, OrderStatusPill, PaymentPill, Tag (card stickers), Badge · Sticker (an illustration with the app-drawn drop shadow; bundled key, resolved source or catalog URL) · Icon (token icons, tinted) · Avatar · Banner, OfflineBanner, ConnectionPill · Sheet · Dialog and `confirm()` · Toast (`toast.show({ message, action })`) · Keypad and `useMoneyEntry` · PinPad · SegmentedControl · Stepper · ListRow · Divider · EmptyState · Skeleton · TextField, SearchField · TabBar · MasonryList (FlashList v2 masonry) · SuccessCheck · Screen, ScreenHeader, BackChip.

Colours, fonts, radii and shadows come from `useTheme()` (the @comandes/theme tokens); a colour literal fails lint. Styles: `makeStyles((theme) => …)` or inline objects; the React Compiler memoizes.

**Illustrations.** `entrySticker(entry, { variantId, optionIds })` applies the domain's rule (combination, option, variant, product, placeholder). A catalog URL that names a starter file uses the bundled copy; uploaded ones load from their URL (expo-image caches them).

**Sheets.** Every sheet and every flow inside one is a `<Sheet>`, drawn by the app (a transparent Modal, Reanimated and Gesture Handler): the same on iOS, Android and the web, and able to open over the bar's modals and under Apple's Tap to Pay screen, which native form sheets can't (Android's has no nested stack or header). It's dragged from anywhere on native (the content scrolls back to its top first), snaps between its snap points, and closes when flung or dragged down. A flow with steps passes `step` (`key`, `depth`: the content slides forward or back) and `onBack` on every step after the first: a back button shows before the title, and Android's back, Esc and VoiceOver's escape go one step back, closing only at the first step. A close that leaves `open` true (a `confirm`, a refusal) springs the sheet back fully open, whatever started it. The rules are pure in `ui/sheet-motion.ts` (tested). `BarModal` takes `onBack` the same way. Expo Router's `formSheet` stays for whole routes with no steps, if one is ever wanted.

## Motion and haptics

- `springs.press | snappy | gentle | bouncy` (150–300 ms), `listItem` and `arrival` layout animations, `useBump` (cart, badges), `useShake` (wrong PIN), `<SuccessCheck>`. All follow the system's reduced-motion setting.
- Shared values: use `.get()`/`.set()` (the React Compiler's rules reject `.value =`).
- `haptics.selection | success | warning | error`: selection on picks (Button, Chip, tabs do it), success when money is taken or an order is ready or handed over, warning for sold out and conflicts, error for failures (the mutation layer does it). The web vibrates where it can.
- `sounds.newTicket()`, `sounds.ready()` (expo-audio; plays in silent mode). On the web, call `sounds.unlock()` from a tap first.

## Strings

`t` in `src/strings.ts`: short, informal Catalan; plurals and amounts as functions (`t.orders.payment.unpaid(owed)`). GLOSSARY.md's words.

## Commands

- `npm run check -w @comandes/member`: typecheck (app and scripts), lint, format, tests.
- `npm run dev -w @comandes/member`, then `w` for the web. Against `wrangler dev` on :8787 by default; `EXPO_PUBLIC_API_ORIGIN` picks another API. `EXPO_PUBLIC_FAKE_API=1` runs it on an in-memory fake instead (src/features/orders/dev/; sign in with «Entrada de prova»; any PIN but 0000 approves).
- `npm run sync-assets -w @comandes/member` after changing design/illustrations or design/icons, then `npm run format -w @comandes/member`.
- Build switches (app.config.ts, checked with Zod; `variants/*.env` per variant): `APP_VARIANT` (`development` · `preview` · `production`: name, ids, icon, update server), `APPLE_ACCOUNT=personal`, `BUILD_NUMBER`, `TAP_TO_PAY_IOS=1` / `TAP_TO_PAY_ANDROID=1` (Stripe Terminal's plugin and the entitlement), `GOOGLE_SERVICES_JSON`, and `LEGACY_EAS=1` (today's config for `eas update`, until the cut on 28 Dec). docs/ops/mobile.md has the details.
- Updates (our update servers, signed, `fingerprint` runtime version; ADR 0016): `src/platform/updates.ts` looks every minute while the app is open and applies an update at a safe moment (20 s untouched, 8 s on the event picker; nothing unsent, no hold, no field focused; at most once a minute), or at once right after a cold start nobody has touched yet. Payments, sheets, dialogs and unsaved edits hold it (`useHoldUpdates`, `src/platform/update-holds.ts`); the «Hi ha una versió nova» banner offers «Actualitza». Publish with `npm run update:production`, which refuses while an event is open.
- Icon and splash: `python3 design/app-icon/build.py` (design/app-icon/README.md).
