# Accessibility and copy review

A pass over both apps on 30 Nov 2026 against CLAUDE.md › UI (short natural Catalan, labels on every control, 44 pt targets, contrast, text that scales, reduced motion), `GLOSSARY.md`, `docs/spec/screens.md` and the Pastel tokens.

- **Customer app** (`apps/customer`): reviewed and fixed in place. What changed, and what's left, is in [Customer app](#customer-app).
- **Member app** (`apps/member`): reviewed only, because other agents are editing it. The fixes to make are in [Member app](#member-app), as `file:line — issue — fix`.
- **Both:** one wording per concept, in [Consistency](#consistency).

## Customer app

How it was checked:
- Run in mock mode (`vite --mode mock`) in Chrome.
- axe-core 4.10 on every screen (home, menu, product sheet, cart, order, ready board), light and dark: no violations before or after the changes.
- Contrast computed from `packages/theme` for every text and control pair that's used.
- Reflow checked at 400 % zoom (a 320 px wide viewport).
- Focus and live announcements checked in the DOM after each step.
- `npm run check -w @comandes/customer` and the Playwright e2e suite both pass.

axe passing doesn't mean much on its own here: the real problems were in behaviour, which axe doesn't test.

### Fixed

**Focus and page changes**
- `src/lib/router.svelte.ts`: after a page change, focus now moves to the new page's `h1`. Before, the tapped link was removed, so focus fell to `<body>` and screen readers said nothing.
- `src/App.svelte`: each page has its own `document.title`, for example "Menú · Quina Musical 2026" or "Comanda 46 · …". Before, every page was titled "comandes" (WCAG 2.4.2).
- `src/components/Sheet.svelte`: when a sheet closes, focus goes back to whatever opened it (the product card, or "Canviar taula"). Before, it was lost to `<body>`.
- `src/components/Sheet.svelte` + `Toasts.svelte` + `lib/toasts.svelte.ts`: toasts now render inside an open sheet. A modal `<dialog>` makes the page inert and sits in the top layer, so toasts such as "Com a màxim 2" or "Només en queden 3" were dimmed under the scrim and hidden from screen readers.
- `src/routes/OrderPage.svelte`: the "Segur que la vols cancel·lar?" confirmation now:
  - takes focus on "No, la vull";
  - closes with Esc;
  - hands focus back to "Cancel·lar la comanda";
  - is labelled and described by its heading and note.
- `src/routes/CartPage.svelte`, focus in three more places:
  - **"Portar-m'ho" with no place given:** focus goes to "On ets?" and the field is marked `aria-invalid`.
  - **The last unit of a line removed:** this is announced, and focus stays on the page.
  - **While a card payment is confirming:** the page behind the overlay is `inert`, and focus comes back to the order button if the payment fails.

**Live regions**
- `src/components/Toasts.svelte`: the two live regions are now always in the DOM. Errors use `role="alert"`, other toasts `role="status"`, and a hidden `announce()` region is added. A region added together with its text is often not read.
- `src/lib/toasts.svelte.ts`: error toasts stay 6 s instead of 3.2 s (WCAG 2.2.1).
- `src/routes/OrderPage.svelte`: status changes are announced, for example "Comanda 46: Llesta, passa a recollir-la. A la barra, digues el número 46." Before, the whole big card was `aria-live`, so it re-read the number and everything else.
- `src/components/Success.svelte`: "Pagada!" and "Comanda enviada!" are announced. The overlay itself is `aria-hidden`.
- `src/components/ProductSheet.svelte`: adding to the cart announces "Afegit a la cistella: Cervesa".
- `src/App.svelte`: announces when the bar pauses or reopens customer orders.
- `src/components/OfflineBanner.svelte`: the status region now stays in the DOM and only the banner inside it comes and goes.
- `src/routes/EventGate.svelte`: "Carregant el menú…" is a status.

**Semantics**
- `src/components/Steps.svelte`: done steps say ": fet". The numbered dots are hidden from screen readers, which used to read them as "1 Rebuda".
- `src/routes/OrderPage.svelte`, "Activa el so" / "So activat": `aria-pressed` was removed, because the label already says the state and a toggle's name mustn't change.
- `src/routes/OrderPage.svelte`, "T'avisarem": now `aria-disabled`, because tapping it does nothing more.
- `src/routes/OrderPage.svelte`, removed lines: they say "Retirada:" to screen readers and use `--text-2`. Before, `opacity: .5` gave them about 3:1.
- `src/routes/MenuPage.svelte`: the category chips are a `role="group"`, not a `<nav>` (they filter; they don't navigate).
- `src/components/payment/StripePay.svelte`: the Stripe frames sit in Catalan-labelled groups: "Pagament", "Apple Pay o Google Pay" and "Targeta". Stripe titles its iframes in English.

**Contrast**

Every pair in use passes in both themes; the computed ratios are in the table below. Two things were fixed:
- **Field edges** (`src/app.css` `.field`, and the Stripe `.Input`/`.Tab` rules) were `--line`, only 1.35:1 against the surface. They now use `color-mix(--text-3 75 %, --line)`, which gives 3.7:1 on the surface and 3.3:1 on the page in light, and over 4.5:1 in dark (WCAG 1.4.11).
- **Removed order lines:** see Semantics above.

**Text size and reflow**
- **Every `font-size` and px `line-height` in `src`** (105 of them) is now `rem`, so text follows the browser's text-size setting and not only page zoom. At the default size nothing changes.
- **`.topbar-title`** wraps instead of being cut off with an ellipsis. "La cistella" read as "La …" at 400 % zoom (WCAG 1.4.10).
- **Product names** on menu cards wrap to two lines before they're clamped.
- **Category chips** use `min-height`, not a fixed `height`.
- **The long cart chips** ("No és la teva taula? Canviar taula") wrap.
- **`.cats`** has 8 px of padding, so the scroller no longer clips the focus ring.

**Reduced motion**
- `src/app.css`: the global reduced-motion rule now also sets `animation-iteration-count: 1` and `scroll-behavior: auto`. The infinite loading bounce (`EventGate`) and the paying pulse (`CartPage`) were running at 0.01 ms per loop, which flickers. Everything else was already guarded: Svelte transitions take `duration: 0`, view transitions are skipped, and the confetti is hidden.

**Ready board legibility from 5 m**
- `src/routes/ReadyBoard.svelte`: no board text is now smaller than 2.08 vw. That's 40 px on a 1080p TV, about 2.5 cm tall on a 55" screen, which reads from 5 m. Three pieces of text were raised to it: "Comanda N · ja la pots recollir" (was 1.46 vw, about 1.7 cm), "En preparació:" and the empty-board line.
- The numbers are large enough: the newest is 36 vh or more, grid tiles are at least about 5 cm even with 30 ready, and "en preparació" is 3.96 vw.
- Contrast on the board is at least 6.2:1 in both themes.

**Copy**
- **The pay-later order button:** was "Demanar · pagaré en rebre-ho"; now "Demanar i pagar 7,50 € després". It matches "Demanar i pagar 7,50 €", shows the amount and says that ordering means paying (EU "order with obligation to pay"). The e2e test was updated to the new name.
- **Picking a table:** was "Triar la taula" in the cart and "Triar taula" at home; now "Triar taula" everywhere. The table sheet is titled "Triar taula" until a table is chosen, then "Canviar taula".
- **Unavailable sticker:** default was "Ara no"; now "No disponible", the manager menu's word.
- **Load error:** was "No hi ha connexió / Hi ha molta gent connectada"; now "No s'ha pogut carregar / Torna-ho a provar d'aquí a un moment". The old text guessed a cause it didn't know.
- **Offline banner:** was "Ho tornarem a provar sols."; now "Ho tornarem a provar." ("sols" read as "on our own").
- **Queued order:** was "L'enviarem sola quan…"; now "L'enviarem quan…", which matches the cart's toast.
- **Error `cancelNeedsBar`:** was "Una part ja és pagada a la barra"; now "Ja n'has pagat una part a la barra".
- **What's left of a limited entry:** was "Queden 1"; now "Queda 1" (also "Només en queda 1"). There are new helpers in `src/lib/format.ts`.
- **"+18" in the product card's label:** screen readers read it as "plus eighteen", so it now says "amb alcohol, només per a majors d'edat".
- **Nothing to pay:** was "Sense cost"; now "Res a pagar", which mirrors the member app's "Res a cobrar".

### Contrast table (from `packages/theme/src/tokens.ts`)

| Pair | Light | Dark |
|---|---|---|
| `--text` on `--bg` | 13.4 | 15.8 |
| `--text-2` on `--bg` / `--surface` | 6.2 / 7.0 | 9.3 / 8.1 |
| `--text-3` on `--surface` (placeholders, step labels) | 5.6 | 7.7 |
| `--text-2` on the lowest category card (`--cat-mix`) | 5.3 | 6.4 (`--cat-drink`) |
| `--on-primary` on `--primary` | 6.7 | 6.2 |
| `--primary` links on `--bg` | 6.0 | 6.2 |
| Status pills (`ok`, `warn`, `bad`, `info`) | ≥ 5.1 | ≥ 7.4 |
| Sticker badges (`--tag-bg`): `--bad-text` / `--warn-text` in light, `--bg` in dark | 6.5 / 6.0 | 16.0 |
| Error toast (`--surface` on `--bad-text`) | 6.5 | 7.9 |
| Field edge (new mix) on `--surface` | 3.7 | 5.4 |
| Focus ring (`--focus`) on `--bg` | 6.0 | 10.2 |

### Left for the lead

1. **Stripe Elements locale.** It's `locale: 'auto'`. Stripe has no Catalan, so a `ca` browser gets English labels in the card form. Choosing `'es'` for `ca*` browsers would be closer for most customers, but it's a product call. For now it stays `auto`.
2. **A `fieldBorder` token.** The 3:1 field edge is a `color-mix` of two tokens in the customer app. The member app's `TextField` has the same `--line` edge (see below). One `fieldBorder` colour in `packages/theme` would serve both.
3. **Option groups with `max: 1`.** These are toggle buttons (`aria-pressed`) in `ProductSheet`. Radio semantics (`role="radiogroup"`) would say "1 of 3", but they work as they are.
4. **iOS Dynamic Type.** It doesn't reach web pages unless the root font is `-apple-system-body`. Since sizes are now `rem`, adopting it is a one-line change in `app.css`, but it makes the default text 17 px instead of 16 px, so it's a design call.

## Member app

Every line number was checked against the tree on 30 Nov. The paths are under `apps/member/src/`.

**Status:** all of the accessibility items below and the copy items (except 1, the glossary) were fixed on 30 Nov, and the [Consistency](#consistency) list was applied. The glossary proposal is at the end, in [Catalan UI words](#catalan-ui-words-proposal-for-glossarymd). Checked on the web in Chrome: modals are named, focus starts on their first control and goes back to the opener on close or Esc, states are exposed, toasts and announcements land inside open modals, and every target is 44 px or more. axe-core couldn't be loaded into the page this time, so those checks were made with a DOM script.

What's already good:
- **Reduced motion:** every Reanimated preset and spring passes `ReduceMotion.System`, and `Sheet`, `Skeleton` and `SuccessCheck` also check `useReducedMotion`.
- **Colours:** there's no hex outside `theme/` and `art/`.
- **Contrast:** every token pair passes AA except the two in A9 and A10.
- **Words:** all the spec's key words are there, and "voluntari", "staff", "TPV", "usuari" and "cambrer" never appear.

### Accessibility

1. **Nothing is announced on iOS.**
   - `accessibilityLiveRegion` works only on Android and the web, and nothing calls `AccessibilityInfo.announceForAccessibility`.
   - Affected: toasts (`ui/Toast.tsx:56-57`), PIN errors (`ui/PinPad.tsx:95`), the offline and "Demana el DNI" banners (`ui/Banner.tsx:39`, `:82`, `:118`), field errors (`ui/TextField.tsx:62`) and the change to give back (`features/selling/charge/panels.tsx:37`, `:151`, `:192`).
   - Fix: add a `platform/announce.ts` (on iOS, `announceForAccessibilityWithOptions(msg, { queue: true })`), and call it from `toast.show`, the PinPad error, OfflineBanner's mount and the ID banner.
2. **`app/_layout.tsx:57`: toasts go under sheets and dialogs.**
   - ToastHost is at the root, but sheets and dialogs are RN `Modal`s (`ui/Sheet.tsx:151`, `ui/Dialog.tsx:46`). Rollback and "Desfer" toasts raised while one is open are hidden, for example from `CategoriesScreen.tsx:252`.
   - Fix: render a ToastHost inside Sheet and Dialog, as the customer app now does, or use iOS `FullWindowOverlay`.
3. **`ui/toast-store.ts:50`: action toasts close too soon.** A toast with an action closes after 5 s, even with a screen reader on (WCAG 2.2.1). Fix: when `isScreenReaderEnabled`, don't auto-close action toasts, or give them 15 s or more.
4. **`ui/Stepper.tsx:24-34`: the stepper is invisible to iOS.**
   - Its `adjustable` role, actions and value sit on a View that isn't `accessible`, so iOS ignores them.
   - The buttons say only "Menys" / "Més" (`:38`, `:52`), and the new value isn't announced.
   - Fix: make the stepper `accessible` with a text value, or label the buttons "‹name›: una menys" / "una més".
5. **`ui/Sheet.tsx:161-166`: the scrim gets VoiceOver's first focus.**
   - The full-screen scrim is a "Tancar" button. VoiceOver focuses it first when a sheet opens, and announces it even when the sheet isn't dismissible.
   - Fix: give it `accessible={false}` and `importantForAccessibility="no"`, and focus the title on open (`setAccessibilityFocus`).
6. **`ui/Sheet.tsx:130-132`, `:157`, `:173-177`, `:197`, `:206`: `dismissible` is half-honoured.**
   - There's no `onAccessibilityEscape`.
   - A sheet with no title has no close button.
   - The close button, the pan gesture and `onRequestClose` all ignore `dismissible`, so `ChargeSheet.tsx:339` (`dismissible={!busy}`) doesn't stop a busy Tap to Pay sheet closing.
   - Fix: honour `dismissible` everywhere, add escape, and always show a close button when the sheet is dismissible.
7. **`ui/Dialog.tsx:55-65`: the same scrim problem.** The scrim button duplicates "Cancel·lar", takes first focus, and has no escape. Fix: as in 5 and 6.
8. **`features/bar/TicketCard.tsx`: tickets read badly.**
   - At `:122` (strings `bar/strings.ts:84-85`), a line's label replaces its children, so the options ("amb gel") and the note aren't read. "fet" / "per fer" repeats the checkbox state.
   - Fix: label it "2 × Cervesa, amb …, nota: …" and drop fet/per fer.
   - At `:76`, `accessibilityLabel` is on a container that isn't `accessible`, so VoiceOver ignores it; the same happens at `features/bar/Sidebar.tsx:56`, `:95` and `features/bar/ActingMember.tsx:153`. The ticket's summary ("Comanda 12, Taula 5, fa 3 minuts") is never read; VoiceOver hears "12, heading".
   - Fix: put the summary on the header row, as `accessible` with the header role.
9. **`features/manage/map/palette.ts:16`: `['ageWarn', 'text']` is 1.40:1 in dark.** Fix: use a theme-aware ink, like `TicketCard.tsx:258` (`bg` in dark).
10. **`ui/TextField.tsx:53`, `:94`: input borders are 1.35:1.** They're `line` on `surface`, and non-text needs 3:1 (WCAG 1.4.11). Fix: use `text3`, or the shared `fieldBorder` token proposed above (the customer app uses a 75 % mix: 3.7:1 / 5.4:1).
11. **Targets under 44 pt:**
    - `features/selling/checkout/TablePicker.tsx:205-214`: table targets follow the map's scale and can shrink below 44 pt. Fix: add `hitSlop` to reach 44.
    - `ui/TabBar.tsx:61-68`: the raised "+" is drawn 24 px above its 64 px Pressable, so taps on its top part may miss. Fix: `hitSlop={{ top: 24 }}`.
12. **Scaled text gets clipped:**
    - `ui/PinPad.tsx:139`, `:151`: compact keys are a fixed 48 px tall, and 22 pt digits at 2× clip. Fix: `minHeight`, or `maxFontSizeMultiplier` 1.5.
    - `ui/Pill.tsx:199`: the Badge is a fixed 20 px tall with 1.6× text. Fix: `minHeight`, or `maxFontSizeMultiplier` 1.2.
    - `ui/Avatar.tsx:73-78`: the initials sit in a fixed circle. Fix: `maxFontSizeMultiplier` 1; it's decorative.
    - `features/selling/cart/CartBar.tsx:47`: a fixed 58 px height holds four items on one line. Fix: `minHeight`, and let it wrap.
    - `ui/Chip.tsx:103`, `ui/SegmentedControl.tsx:89`: `numberOfLines={1}` cuts "Recollida" at large sizes. Fix: allow 2 lines.
    - `ui/TabBar.tsx:92-96`: tab labels are 11 pt, capped at 1.3×. Fix: 12–13 pt.
13. **Roles:**
    - `ui/TabBar.tsx:128`: `tablist` isn't an iOS role. Fix: use `tabbar` on iOS.
    - `ui/Toast.tsx:56`, `ui/Banner.tsx:39`: `summary` is iOS's summary trait and becomes `role=region` on the web. Fix: use `status`, and keep `alert` for errors.
    - `features/selling/checkout/CheckoutView.tsx:134`, `features/bar/SalePanel.tsx:174-190`: the handover chips are buttons with `selected`, in a radiogroup with no label. Fix: use `SegmentedControl`, or give Chip a radio role with `checked`, and label the group "Lliurament".
    - `features/selling/menu/MenuGrid.tsx:133`: a `tablist` holds button chips. Fix: give them the tab role, or drop the tablist.
14. **`ui/TextField.tsx:27-34`: the label is read twice.**
    - The visible label is read, then repeated as the field's label, and the hint and error aren't attached to the field.
    - Fix: hide the visible label from accessibility, and use `accessibilityHint={error ?? hint}` plus `aria-invalid`.
15. **Labels missing context:**
    - `MenuGrid.tsx:122` "Tancar" → "Tancar la cerca".
    - `CheckoutView.tsx:167` "Canviar" → "Canviar la taula".
    - `features/manage/people/PeopleScreen.tsx:311` "Anul·lar" and `:382` "Treure": add the email or the device's name, as `:156` does.
    - `features/bar/BarHeader.tsx:114`: the switch's label repeats its state and the rule. Fix: label "Comandes de clients", hint "Només responsables, amb PIN".
    - `features/selling/menu/menu-view.ts:171`: "+18" inside labels is read as "més divuit". Fix: "només per a majors d'edat", as the customer app now says.

### Copy

1. **`GLOSSARY.md` (lines 31, 39, 111, 123, 163):** these UI words are on Avoid lists without the "(in docs; it's the word in the Catalan UI)" note that "comanda" and "fitxa" get:
   - "responsable"
   - "client"
   - "invitació"
   - "caixa"
   - "datàfon"

   The spec and mockups use all five on screen. Fix (for the lead): add the note to those entries, and add **Station ticket** (`docs/spec/domain.md:145`) with its UI word.
2. **`strings.ts:95`:** an event's status is feminine ("Oberta", "Tancada"), but "esdeveniment" is masculine, and `features/manage/strings.ts:45` and `features/admin/strings.ts:268` already say "Obert" / "Tancat". Fix: use "Obert" / "Tancat".
3. **Plurals used for 1:**
   - `features/selling/strings.ts:20` `Queden ${n}`.
   - `features/selling/strings.ts:76` and `strings.ts:62` `Només en queden ${n}`.
   - Also `features/manage/strings.ts:96`, `:130`, `:156`, `:177` and `features/metrics/strings.ts:59`.

   Fix: "Queda 1" / "Només en queda 1", as the customer app's `left()` does.
4. **A participle or article after a name that doesn't agree** ("Cervesa afegit"):
   - `features/selling/strings.ts:32` `${name} afegit`, plus `:50` and `:72-73` `Un ${name} menys`.
   - `features/bar/strings.ts:209-210` `Afegir un ${name}`.
   - `features/manage/strings.ts:99`, `:144`, `:160`, `:162`, `:179`, `:203`, and `:245` "Sí, fer-lo".
   - `features/admin/strings.ts:61`, `:85-88`, `:148-149`, `:254-255`, `:286`, `:343`.

   Fix: put the name after a fixed word and a colon: "Afegit: Cervesa", "Treure'n un: Cervesa", "Desactivat: Laia", "Sí".
5. **`strings.ts:15-17`: `withArticle`.**
   - It falls back to the bare name, so the app says "Ho espera Pau" (`bar/strings.ts:75`) and "Ho demana Pau" (`:141`).
   - It misses "l'Helena" and wrongly gives "l'Irene".
   - Fix: reword so no article is needed ("Espera: Pau", "Demanat per Pau"), or store the article with each short name.
6. **`features/bar/strings.ts:56-57`:** "3 tiquets · les més antigues primer" puts a feminine adjective on a masculine noun, and "tiquet" is avoided. Fix: "3 comandes · les més antigues primer".
7. **`features/bar/strings.ts:134`:** "No sóc jo" → "No soc jo" (IEC 2016, no accent).
8. **`strings.ts:106`:** "Si no seràs responsable, el pots saltar." uses the future after "si". Fix: "Si no has de ser responsable, te'l pots saltar."
9. **`features/orders/strings.ts:284`:** "Tens assignades la 10, 11 i 12" has the wrong article and number. Fix: "Les teves taules: 10, 11 i 12" / "La teva taula: 🌵".
10. **`features/orders/strings.ts:319`:** "Hi hauria de tenir" → "Hi hauria d'haver", or "Esperat".
11. **`features/selling/strings.ts:266`:** "al cobrar" is the Spanish construction; the rest of the app uses "en" + infinitive. Fix: "en cobrar".
12. **`features/selling/strings.ts:127-129`:** "Ho preparen… quan estigui llest" doesn't fit "la comanda". Fix: "La preparen a la barra. T'avisarem quan estigui llesta."
13. **Screen names that don't match:**
    - `strings.ts:130`: the Més row says "Xifres" but opens "Mètriques" (`features/metrics/strings.ts:12`). Fix: pick one; "Xifres" is the friendlier.
    - `strings.ts:128` says "Eines de responsable", but the hub it opens is titled "Gestió" (`features/manage/strings.ts:43`). Fix: use one name.
    - `features/bar/strings.ts:175` points to "Més › Gent", which doesn't exist. Fix: "Més › Eines de responsable › Persones".
    - `features/manage/strings.ts:39` and `features/manage/close/strings.ts:9`: the closing wizard's tab is "Tancar", the same word as every close button. Fix: "Tancament".
14. **Give-aways:**
    - `features/selling/strings.ts:206` confirms with "Convidar", but `features/orders/strings.ts:116`, `:223`, `:244` and `:247` say "Invitar". Fix: use "Invitar" for give-aways.
    - The give-away reason "Invitació" (`features/selling/strings.ts:201`, `features/orders/strings.ts:158`, `features/metrics/strings.ts:111`) is also the method's name, so a tag reads "Invitació · Invitació" (`features/orders/strings.ts:119`). Fix: rename the reason, for example "Cortesia".
    - `features/bar/strings.ts:79`: the paid pill for "nothing due" says "Invitació", but `strings.ts:144` says "Res a cobrar". Fix: "Res a cobrar".
15. **`features/manage/strings.ts:73`:** "convidats" means guests, which the glossary avoids. Fix: "Responsables, membres externs i tauletes".
16. **`features/manage/strings.ts:66`, `:87`, `:214`, `features/metrics/strings.ts:55`, `:58`, `:88`:** "entrada" for a menu entry reads as an admission ticket, and `features/selling/strings.ts:58` uses it in that sense. Fix: "productes", or always "entrades del menú".
17. **`features/selling/strings.ts:181`:** "quan surti el tiquet" gives "tiquet" a third meaning (receipt). Fix: "Cobra-ho al datàfon i confirma-ho quan surti el rebut."
18. **`strings.ts:67` and `features/bar/strings.ts:144-145`** word the same PIN error two ways. Fix: share one string: "PIN incorrecte · queden 3 intents" (and "queda 1 intent").
19. **Imperative buttons among infinitive ones:**
    - `features/selling/strings.ts:168` "Esborra" → "Esborrar".
    - `:221` "Cobra amb un altre mètode" → "Cobrar d'una altra manera".
    - `features/metrics/strings.ts:75` "Descarrega CSV" → "Descarregar el CSV".
20. **Mixed apostrophes:** some strings use ’ (`strings.ts:87`, `features/bar/strings.ts:191`, `features/orders/strings.ts:348`, `features/manage/strings.ts:138`, `:142`, `:218`, `features/admin/strings.ts:76`, `:80`, `features/metrics/strings.ts:46`, `:72`), the rest use '. The customer app uses ' throughout. Fix: pick one for both apps.
21. **Smaller fixes:**
    - `features/manage/strings.ts:369-370`: "Desada ara mateix" → "Desat ara mateix" (it's "el mapa").
    - `features/metrics/strings.ts:129`: "10%" → "10 %".
    - `features/admin/strings.ts:265` "Cada festa…" and `strings.ts:22` "de les festes": the glossary avoids "party". Fix: "esdeveniment(s)".
    - `features/admin/strings.ts:375`: a webhook delivery is "Lliurat". Fix: "Enviat".
    - `features/manage/strings.ts:480`: "notificacions" → "avisos", as everywhere else.
    - `features/selling/strings.ts:95-96`: "Nom del client (opcional)" / "Com el cridem?" assumes a man. Fix: "Nom (opcional)" / "Com es diu?".
    - `features/selling/strings.ts:268`: "que l'escrigui ell" → "…el client".
    - `ui/Dialog.tsx:35`: the default cancel is "Cancel·lar", next to "Sí, …" confirms, and it clashes with cancelling orders. Fix: default to "No".
22. **Tap to Pay:**
    - `features/selling/tap-to-pay/TapToPayProvider.native.tsx:129`: the text is hard-coded, with odd word order ("La ubicació cal…"). Fix: move it to strings as "Cal la ubicació per cobrar amb targeta."
    - `tap-errors.ts:63`: "el NFC" → "l'NFC".
    - `tap-errors.ts:81`: "S'ha apartat massa d'hora" → "Has apartat la targeta massa aviat".
    - `features/selling/strings.ts:250`: "Aquest mòbil no pot" → "No va en aquest mòbil".
23. **Minor:**
    - `features/manage/cash/strings.ts:55`: "Desar recompte" → "Desar el recompte".
    - `features/admin/strings.ts:101`: "Uns esdeveniments" → "Només alguns".
    - `features/admin/strings.ts:397`: "Escollit" → "Triat", as in `:396` and `features/orders/strings.ts:331`.

## Consistency

The same concept, worded differently across the apps (and sometimes within one), with the single wording to use. One rule settles most cases: **members "cobren", customers "paguen"**. Each app speaks from its own side, and the order's state uses the same word in both.

| Concept | Customer app | Member app today | Use |
|---|---|---|---|
| Order ready (status) | "Llesta", "Llesta, passa a recollir-la"; board "Llestes per recollir" | "Llesta" (`strings.ts:137`), "llest" (`features/selling/strings.ts:128`) | **"Llesta"** (it's "la comanda") everywhere. **"Llest"** only as the bar view's button (mockup BarView). **"A punt"** never for orders; keep it for the card reader. |
| Charging | "Pagar ara", "Pagar quan m'ho portin", "Demanar i pagar 7,50 €" | "Cobrar", "Cobrar ara/després"; but "Pendent de pagar" (`strings.ts:135`) | Customer: **"Pagar"**. Member: **"Cobrar"**, so `strings.ts:135` becomes "Pendent de cobrar". |
| Unpaid badge | "Per pagar" | "Per cobrar X" (`strings.ts:145`), "Pendent de cobrar", "Falta cobrar", "sense cobrar" | Customer **"Per pagar"**; member **"Per cobrar 7,50 €"** for the badge and the filter (the spec's "Sense pagar" filter and the mockup's "A cobrar" amount heading can stay as they are). Drop "Pendent de" and "Falta". |
| Paid | "Pagada" | "Pagada"; "Pagat" for amounts | **"Pagada"** for the order, **"Pagat"** for an amount. Already consistent. |
| Nothing to pay | "Res a pagar" (was "Sense cost") | "Res a cobrar" (`strings.ts:144`), "Invitació" (`features/bar/strings.ts:79`) | Customer **"Res a pagar"**, member **"Res a cobrar"**. Never "Invitació" as a state. |
| Partly paid | "Pagada en part" | "Falta X" (`strings.ts:146`) | **"Pagada en part"** (customer) / **"Falta 3,00 €"** (member, which shows the figure). |
| Refunded | "Retornada"; "Et tornem X pel mateix mitjà" | "Retornada", "Retornat", "Retorn(s)", "devolució" | **"Retornada"** (the order), **"Retorn"** (the noun). Drop "devolució". |
| On the spot | — | "Ara", "Venda al moment", "Comanda ara", "comanda d'ara", "Lliurada ara", "Lliurada al moment" | **"Ara"** for the handover chip; **"Venda al moment"** for an order handed over on the spot. |
| Pickup | "Recollir a la barra" | "Recollida", "Per recollir" | Member chip **"Recollida"** (spec). Customer **"Recollir a la barra"** (in their own words). |
| Delivery | "Portar-m'ho", "De camí", "Te la portem a la taula 12" | "A taula", "Per portar", "Taula X" | Member chip **"A taula"**, tab **"Per portar"** (spec). Customer **"Portar-m'ho"** / **"De camí"**. |
| Handed over | "Lliurada" | "Lliurada" (status), "Lliurat" (button), "Lliurat" (webhooks, `features/admin/strings.ts:375`) | Status **"Lliurada"**. Buttons as in the spec ("Lliurar" in the order, "Lliurat" in Per portar). Webhooks **"Enviat"**. |
| Received | "Rebuda" | "Rebuda", "Creada", "Comanda enviada" | **"Rebuda"** as the status. "Comanda enviada!" is only the moment of sending, in both apps. |
| Cancelled | "Cancel·lada" | "Cancel·lada" | Already consistent. "Anul·lada" only for invitations to people. |
| Order number | "El teu número" (eyebrow), "Comanda 46"; board "Comanda 74 · ja la pots recollir" | "Número N" (`features/selling/strings.ts:123`), "Comanda N", "La N" (`features/bar/strings.ts:98`) | **"Comanda 46"** standing alone; "número" only as an eyebrow label. |
| Table | "Taula 12", "Sense taula", "Triar taula", "Canviar taula" | "Taula X", "A quina taula?", "Canviar" | **"Taula 12"**, **"Triar taula"**, **"Canviar taula"** (not a bare "Canviar"). |
| Place that isn't a table | "On ets?" | "Un altre lloc", "Lloc" | Member **"Un altre lloc"** (spec); customer **"On ets?"** (their own words). |
| Give-away | — | "Invitació", "Invitar línia", "Convidar" (`features/selling/strings.ts:206`); also "Invitació" for inviting people | Give-away: **"Invitació"** / **"Invitar"**. For people, **"Convidar"** as the verb and "Accés" as the noun (for example "Dona accés a algú de fora"), so "Invitació" means only one thing. The lead decides. |
| Unavailable | "No disponible" (was "Ara no"), "ara no es ven" | "No disponible", "Ara no es ven" | **"No disponible"** (badge), **"Ara no es ven"** (sentence). |
| Sold out | "Esgotat", "s'ha esgotat" | "Esgotat" | Already consistent. |
| Limited | "Queda 1" / "Queden 3" (fixed) | "Queden ${n}" even for 1 | **"Queda 1" / "Queden 3"**. |
| Offline | "Sense connexió. Ho tornarem a provar.", "Reconnectant…" | "Sense connexió. Ho enviarem quan torni.", "Connectant…", "Reconnectant…", "No hi ha connexió." | **"Sense connexió"** plus one short sentence on what happens next; **"Reconnectant…"**. Drop "No hi ha connexió". |
| Retry | "Tornar-ho a provar" (button), "Torna-ho a provar." (message) | Both of those, plus "Torna-hi", "Reconnectar", "Tornar a connectar", "Tornar-ho a fer" | Button **"Tornar-ho a provar"**; message **"Torna-ho a provar."**. |
| Closing a sheet | "Tancar" | "Tancar"; "Tancar" also for the closing wizard | **"Tancar"** only to close. The wizard becomes **"Tancament"**. |
| Confirmations | "No, la vull" / "Sí, cancel·la-la" | Default "Cancel·lar" / "Sí, …" | **"No"** / **"Sí, ‹verb›"**. **"Cancel·lar"** only for cancelling an order or a charge. |
| Member | "un membre de Barrakudes" | "membre", "Extern", "algú de fora", "convidats", "Gent", "la gent" | **"membre"** / **"membre extern"**. Drop "convidats" and "Gent". |
| Customer | (talks to them as "tu") | "client" (UI word), "ell" | **"client"** in the member UI, never with "ell". |
| Manager | — | "responsable" | **"responsable"** (the UI word); GLOSSARY.md should say so. |
| Notifications | "Avisa'm", "T'avisarem", "Avisos a l'iPhone" ("notificació" for the OS's own) | "avisos", "notificacions" (`features/manage/strings.ts:480`) | **"avís/avisos"** for the feature, **"notificació"** only for the phone's or browser's setting. |
| +18 | "+18" sticker; screen readers hear "només per a majors d'edat" | "+18", read as "més divuit" | Same: the visible **"+18"**, with that screen-reader text. |
| ID check | "et podem demanar el DNI", "Tingues el DNI a punt" | "Demana el DNI", "No ha passat el DNI" | Already consistent: **"el DNI"**. |
| Event | "esdeveniment" | "esdeveniment", "festa" (`features/admin/strings.ts:265`, `strings.ts:22`) | **"esdeveniment"**. |
| Station ticket | — | "tiquet(s)" (bar), "tiquet" = receipt (`features/selling/strings.ts:181`) | **"comanda"** in the UI, and **"rebut"** for a receipt. Never "tiquet". |
| Menu entry | "producte" | "entrada", "producte" | **"producte"** in the UI. "Entrada" reads as an admission ticket. |
| Metrics | — | "Xifres", "Mètriques" | **"Xifres"** everywhere. |
| Percentages | "IVA inclòs (10 %)" | "10%", "10 %" | **"10 %"**, with a space. |
| Apostrophe | ' | ' and ’ mixed | One of them in both apps. Straight ' is simpler: it's what the customer app and most of the member strings use. |

## Catalan UI words (proposal for `GLOSSARY.md`)

The glossary's terms are English, for code and docs; the apps speak Catalan. Five words on _Avoid_ lists ("responsable", "client", "caixa", "datàfon", "invitació") are the on-screen word for that very term, so the _Avoid_ lines look like they forbid them. This table gives each term its one Catalan word on screen, as the member app now uses them. The lead decides whether `GLOSSARY.md` takes it (as a column, or as "(in docs; it's the word in the Catalan UI)" notes like "comanda" and "fitxa" already have).

| Term | On screen | Note |
|---|---|---|
| Event | esdeveniment | Never "festa". Its states: "En preparació", "Obert", "Tancat". |
| Member | membre | |
| External member | membre extern | Never "convidat". |
| Everyday work | — | Not named on screen. |
| Role | — | Shown as the role itself ("responsable", "admin"). |
| Manager | **responsable** | On the _Avoid_ list: needs the UI note. |
| Admin | admin (the screen: "Administració") | |
| Customer | **client** | On the _Avoid_ list: needs the UI note. Never "ell". |
| Catalog | catàleg | |
| Product | producte | Also the member UI's word for a menu entry. |
| Variant | variant (the pick asks "Quin?") | |
| Option group | opcions (the pick asks, for example, "Amb què?") | |
| Illustration | dibuix | |
| Station | estació (the bar: "barra") | |
| Token | fitxa | Already noted. |
| Menu | menú | |
| Menu entry | producte | Not "entrada", which reads as an admission ticket. |
| Station ticket | comanda | Proposed new entry (`docs/spec/domain.md:145`). Never "tiquet"; a receipt is "rebut". |
| Order | comanda | Already noted. |
| Order number | "Comanda 46"; "número" only as a label | |
| Handover | lliurament | |
| Pickup | Recollida (member) · "Recollir a la barra" (customer) | |
| Delivery | A taula / Per portar (member) · "Portar-m'ho" (customer) | |
| On the spot | Ara (the chip) · "Venda al moment" (the order) | |
| Payment | pagament; members "cobren", customers "paguen" | |
| Give-away | **invitació** / invitar (its reason: "Cortesia") | On the _Avoid_ list ("invitation"): needs the UI note. For people, "Convidar" and "Accés" would keep "invitació" to one meaning; today people invitations still say "Invitació". |
| Custom amount | import lliure | |
| Refund | retorn (the order: "Retornada") | Never "devolució". |
| Cash box | **caixa** | On the _Avoid_ list: needs the UI note. |
| Venue map | mapa (del recinte) | |
| Table | taula | |
| Landmark | punt de referència | |
| Area | zona | |
| Assigned tables | taules assignades ("Les teves taules: 10, 11 i 12") | |
| Shared device | tauleta compartida | |
| Acting member | "Qui fa servir la tauleta?" | Not a noun on screen. |
| Personal device | el teu mòbil | |
| External card terminal | **datàfon** | On the _Avoid_ list: needs the UI note. Never "TPV". |
| Member app | comandes | The app's name. |
| Bar view | Barra | |
| Ready board | — | Not named on screen. Its heading: "Llestes per recollir". |
| Customer app | — | Not named on screen. |
| Quina player app | — | Not named in comandes. |
