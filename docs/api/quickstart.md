# Quickstart: a customer orders and pays

This walks through what a customer-facing app does, from a table QR to a drink on the table: find the event, read the menu and the tables, place an order paid on the phone, pay it with Stripe or on PAYCOMET's page, follow it live, and cancel it. Each step shows `curl` and the same call with [`@comandes/client`](../../packages/client/README.md).

Read [README.md](README.md) first for the keys, the headers and the errors. The examples use staging, where Stripe is in test mode. The ids in the responses are examples.

## 0. Set up

You need your app's publishable key (`cpk_…`). Run your app on one of your API client's allowed origins.

```sh
API=https://comandes-staging.barrakudesbegur.org/v1
CPK=cpk_…            # your publishable key
```

`@comandes/client` isn't on npm yet. Build it with `npm run build -w @comandes/client` and depend on `packages/client/dist`, or copy that build into your repo with `scripts/vendor-client.sh <dest>`.

```ts
import { createComandesClient, isComandesError, newIdempotencyKey, subscribeEvents } from '@comandes/client';

const TOKEN_KEY = 'comandes:quina-2026:ct';
const isCustomerToken = (value: string | null): value is `ct_${string}` => value?.startsWith('ct_') === true;

const client = createComandesClient({
  baseUrl: 'https://comandes-staging.barrakudesbegur.org/v1',
  clientKey: 'cpk_…',
  // Read for every request, so a token saved after the first order is used from then on.
  auth: {
    kind: 'customer',
    token: () => {
      const stored = localStorage.getItem(TOKEN_KEY);
      return isCustomerToken(stored) ? stored : undefined;
    },
  },
  devWarnings: import.meta.env.DEV,
});
```

The client sends `Comandes-Client`, `Authorization`, `Idempotency-Key` and `If-Match` for you, retries what's safe to retry, and throws problems as `ComandesError`.

## 1. Find the event

A table QR or a link names the event by its slug. `GET /events/{eventId}` gives the same, by id.

```sh
curl "$API/events/by-slug/quina-2026" -H "Comandes-Client: $CPK"
```

```json
{
  "id": "evt_01mawhdag10000000000000001",
  "slug": "quina-2026",
  "name": "Quina Musical 2026",
  "status": "open",
  "startsAt": "2026-12-27T20:00:00.000Z",
  "timeZone": "Europe/Madrid",
  "currency": "eur",
  "defaultVatRate": 10,
  "customerOrdering": { "paused": false },
  "unpaidOrderLimits": { "maxOpenOrders": 10, "maxTotalCents": 100000 },
  "payFirst": { "mode": "above", "aboveCents": 3000 },
  "seller": {
    "name": "Barrakudes",
    "taxId": "G00000000",
    "address": "Begur",
    "email": "hola@example.org",
    "privacyUrl": "https://comandes.barrakudesbegur.org/privacitat"
  },
  "notices": {
    "ageRestriction": "No venem alcohol a menors de 18 anys.",
    "noWithdrawal": "No hi ha dret de desistiment.",
    "notAnInvoice": "Això no és una factura."
  },
  "stripe": {
    "publishableKey": "pk_test_51Example",
    "livemode": false,
    "captureMethod": "automatic_async",
    "paymentMethodConfiguration": "pmc_1Example"
  },
  "seq": 1230
}
```

```ts
const event = await client.events.getBySlug({ params: { slug: 'quina-2026' } });
const eventId = event.id;
```

- Orders are taken only while `status` is `open`.
- While `customerOrdering.paused` is true, new orders get `orderingPaused`: show `customerOrdering.message` if there is one.
- Show `seller` and `notices.noWithdrawal` before paying, `notices.ageRestriction` on entries with alcohol, and `notices.notAnInvoice` on the confirmation. Consumer law asks for them.
- For the full texts behind a link («Qui ven», «Privadesa»), `GET /events/{eventId}/legal` gives them as blocks to render in your app: `heading`, `paragraph` (runs of `spans`, each maybe `strong` or a link `href`; a `note` one says the seller isn't filled in yet), `list` and `facts` (the seller's name, NIF, address and contact). Join a block's spans as they come: the spacing is in them.
- **Paying on the phone** (ADR 0015, 0017): with `redsys` or `paycomet` (`{ "livemode": false }` on staging), «Pagar ara» goes to that bank's page (step 7b). With only `stripe`, load Stripe.js with `stripe.publishableKey` (step 7a). With none, card payments are off: offer only paying at handover. A test environment hands out a test key and test terminals, so you need no separate configuration.
- `redsys` and `paycomet` come and go when a manager switches the event's provider, with no deploy; never both at once. Without a choice, an event is on Redsys wherever Redsys is set up. The public stream's `event.updated` is your cue to read the event again ([streams.md](streams.md)); for the moment in between, step 7b handles `paymentProviderChanged`.
- An order placed without `paymentProvider` pays with Stripe, whatever the event's provider: an app that hasn't moved to the bank's page yet keeps working.

## 2. Read the menu

```sh
curl "$API/events/$EVENT_ID/menu" -H "Comandes-Client: $CPK"
```

```json
{
  "categories": [
    { "id": "cat_01mawhdag11800000000000001", "name": "Begudes", "sortOrder": 0, "tone": "drink" }
  ],
  "entries": [
    {
      "id": "ent_01mawhdag11g00000000000001",
      "productId": "prd_01mawhdag10r00000000000001",
      "categoryId": "cat_01mawhdag11800000000000001",
      "stationId": "sta_01mawhdag11m00000000000001",
      "name": "Cervesa",
      "alcohol": true,
      "vatRate": 10,
      "allowNotes": false,
      "customerVisible": true,
      "sortOrder": 1,
      "availability": { "kind": "limited", "remaining": 48 },
      "variants": [{ "id": "var_01mawhdag10w00000000000001", "name": "Cervesa", "priceCents": 250 }],
      "optionGroups": [],
      "combinations": [],
      "illustration": {
        "url": "https://comandes.barrakudesbegur.org/v1/illustrations/product-cervesa.svg",
        "mediaType": "image/svg+xml"
      },
      "lineName": { "one": "Cervesa", "other": "Cerveses" },
      "tone": "beer",
      "updatedAt": "2026-12-27T20:00:00.000Z"
    },
    {
      "id": "ent_01mawhdag21g00000000000002",
      "productId": "prd_01mawhdag20r00000000000002",
      "categoryId": "cat_01mawhdag11800000000000001",
      "stationId": "sta_01mawhdag11m00000000000001",
      "name": "Combinat",
      "alcohol": true,
      "vatRate": 10,
      "allowNotes": true,
      "customerVisible": true,
      "sortOrder": 1,
      "availability": { "kind": "available" },
      "variants": [
        { "id": "var_01mawhdag20w00000000000002", "name": "Gin", "priceCents": 500 },
        { "id": "var_01mawhdag30w00000000000003", "name": "Rom", "priceCents": 500 }
      ],
      "optionGroups": [
        {
          "id": "grp_01mawhdag11400000000000001",
          "name": "Amb què?",
          "min": 1,
          "max": 1,
          "options": [
            {
              "id": "opt_01mawhdag11000000000000001",
              "name": "Tònica",
              "priceDeltaCents": 0,
              "soldOut": false,
              "illustration": {
                "url": "https://comandes.barrakudesbegur.org/v1/illustrations/option-combinat-tonica.svg",
                "mediaType": "image/svg+xml"
              }
            },
            {
              "id": "opt_01mawhdag21000000000000002",
              "name": "Red Bull",
              "priceDeltaCents": 100,
              "soldOut": true,
              "illustration": {
                "url": "https://comandes.barrakudesbegur.org/v1/illustrations/option-combinat-red-bull.svg",
                "mediaType": "image/svg+xml"
              }
            }
          ]
        }
      ],
      "combinations": [],
      "lineName": { "one": "Combinat", "other": "Combinats" },
      "tone": "mix",
      "updatedAt": "2026-12-27T20:00:00.000Z"
    }
  ],
  "seq": 1230
}
```

```ts
const menu = await client.menu.get({ params: { eventId } });
```

- Categories and entries come in display order. Only the categories the entries use are listed.
- Colour an entry's card with its own `tone` when it has one, else its category's (`drink`, `beer`, `mix`, `food`, `card`): inside «Begudes», Cervesa is `beer` and Combinat `mix`.
- `availability.kind` is `available`, `limited` (with `remaining`), `soldOut` (show «Esgotat») or `unavailable` (not on sale right now, with an optional `reason` such as «Durant la quina»; never shown as sold out). An `unavailable` with `audience: "customers"` is off sale to customers only: to a player it's just unavailable, while members keep selling it at the bar.
- A product with one variant still has it in `variants`. Show its name only when there are several.
- An option group asks for `min` to `max` picks (no `max`: no limit). Options with `soldOut: true` can't be picked.
- Pick the illustration to show with the most specific match: a combination of what was picked, then the option, the variant, the product, and a placeholder. `resolveIllustration()` in `@comandes/client/contract` does it.
- Name a pick the same way, from the `lineName`s (`{ one, other }`, singular and plural) on the entry, its variants, options and combinations: `resolveLineName()` gives the name and the picks it doesn't say («Combinat» · «Gin», «Tònica»), and `countedLineName()` writes «2 Cerveses». With no line name, a pick is called by the product's name. Each order line comes back with the `lineName` and `otherPicks` it was placed with.
- Prices and availability change during the night. Keep the menu current with the public stream ([streams.md](streams.md)).

## 3. Read the tables

A table QR carries a table id (`k7m2q`). Save it, and show its label from this list. Table ids survive copying the venue map, so a saved id stays valid at later events that copy it.

```sh
curl "$API/events/$EVENT_ID/tables" -H "Comandes-Client: $CPK"
```

```json
{
  "tables": [
    { "id": "p3xw9", "label": "12", "areaId": "are_01mawhdag13000000000000001" },
    { "id": "k7m2q", "label": "🌵", "areaId": "are_01mawhdag13000000000000001" }
  ],
  "areas": [{ "id": "are_01mawhdag13000000000000001", "label": "Carpa" }],
  "version": 4,
  "map": {
    "width": 360,
    "height": 388,
    "tables": [
      { "id": "p3xw9", "shape": "rect", "x": 40, "y": 90, "width": 56, "height": 52, "rotation": 0 },
      { "id": "k7m2q", "shape": "round", "x": 110, "y": 90, "width": 52, "height": 52, "rotation": 0 }
    ],
    "landmarks": [
      { "id": "lmk_01mawhdag13000000000000001", "label": "Escenari", "x": 180, "y": 28, "width": 344, "height": 40, "icon": "stage" }
    ],
    "areas": [{ "id": "are_01mawhdag13000000000000001", "label": "Carpa", "x": 4, "y": 56, "width": 352, "height": 270 }]
  }
}
```

```ts
const { tables, areas, map } = await client.venue.listTables({ params: { eventId } });
```

- **`map`** is the venue map to draw a table picker on, in map units, as on a screen: (0, 0) top-left, x right, y down, from 0 to `width` and `height`. A table's `x`, `y` is its centre, and it turns clockwise about it by `rotation` degrees. An area's `x`, `y` is its top-left corner. A landmark's `x`, `y` is the centre of its label or, when it has a `width` and a `height`, of its band (the stage along one side, say). Its `icon` is `bar`, `stage`, `prizes`, `entrance` or `wc`; anything else shows a pin. Labels are only in `tables`: match them by `id`.
- **`version`** is the venue map's. The public stream sends `venue_map.updated` with the new one when a manager saves the map, and its snapshot carries `venueMapVersion` ([streams.md](streams.md)): fetch the tables again when yours is older.

## 4. Get a customer token (optional)

The first order placed without a token creates the customer and returns its token, so you can skip this step. Create one first if you want the customer's stream open before they order.

```sh
curl -X POST "$API/events/$EVENT_ID/customers" \
  -H "Comandes-Client: $CPK" \
  -H "Idempotency-Key: \"$(uuidgen)\""
```

```json
{
  "customerId": "cus_01mawhdag12000000000000001",
  "token": "ct_3ahrz6dmv29gqy5ckt18fpx4bjs07enw",
  "customerProof": "wsNFoy9zokDpTvsgkPUB43wtOLW_-sMMMkQ0eO9AzOY"
}
```

```ts
const issued = await client.customers.create({ params: { eventId } });
localStorage.setItem(TOKEN_KEY, issued.token);
```

- Keep the **token** on the phone, in localStorage plus a cookie copy. It's the only way back to the customer's orders. Never send it to your server.
- If your server needs to know who the customer is (to send them pushes from your own webhooks, say), send it **`customerId` and `customerProof`** instead. Your server checks them with its proof key: see [README.md](README.md#which-customer-is-this-customer-proofs). `GET /events/{eventId}/customers/me` gives both again, for a phone that lost them.

## 5. Build the cart and its total

Each line names a menu entry, a variant (always, even when there's only one) and the options picked (`[]` for none):

```json
{
  "lines": [
    {
      "kind": "menuEntry",
      "menuEntryId": "ent_01mawhdag11g00000000000001",
      "variantId": "var_01mawhdag10w00000000000001",
      "optionIds": [],
      "quantity": 2
    },
    {
      "kind": "menuEntry",
      "menuEntryId": "ent_01mawhdag21g00000000000002",
      "variantId": "var_01mawhdag20w00000000000002",
      "optionIds": ["opt_01mawhdag11000000000000001"],
      "quantity": 1,
      "note": "Amb poc gel"
    }
  ],
  "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q" } },
  "paymentChoice": "payNow",
  "customerName": "Laia",
  "expectedTotalCents": 1000
}
```

- **The total:** each line is (the variant's `priceCents` + the picked options' `priceDeltaCents`) × `quantity`, and the order adds up its lines. Here 2 × 250 + 1 × (500 + 0) = 1000. Send it as `expectedTotalCents`: the server prices the order itself, and refuses it with `priceChanged` if the totals differ. `priceOrder()` in `@comandes/client/contract` is the server's own rule.
- **The price label:** an entry may carry a `priceLabel` («Des de la Quina 3»), set with its price (ADR 0013). Show it as is, next to the price. Send each line's `expectedPriceLabel` too (`null` when it showed none): the label can change while the price stays the same, and the server then refuses the order with `priceChanged` and the lines' labels now. Each placed line keeps its `priceLabel`.
- **Limits:** 1–50 lines, a quantity of 1–99, a `note` of up to 140 characters and only on entries with `allowNotes`, and each option group's `min` and `max`.
- **Handover:** `{ "kind": "pickup" }` (the customer collects it at the bar when its number is called), or `delivery` to a table (`{ "kind": "table", "tableId": "k7m2q" }`) or to a place the customer describes (`{ "kind": "place", "place": "Al costat de l'escenari" }`, up to 80 characters). A pickup can say where the customer will be, with the same `destination`, optional: `{ "kind": "pickup", "destination": { "kind": "table", "tableId": "k7m2q" } }`. Ask for it, saying why («On seràs? Si no passes, t'ho portem»): if they don't come, or a member chooses to bring it straight away, it becomes a delivery there (`handover.fromPickup`, ADR 0014), and your app gets an `order.updated`.
- **Paying:** `payNow` pays on the phone before it's prepared, and needs a total of €0.50 or more with either provider (less gets `amountTooLow`). `atHandover` pays a member, in cash or by card. A large one may come back with `hold`: a member collects it before it's prepared (`payFirst` says which, so you can tell the customer first). `handoverPayment` says how they'll pay, if they like. `unpaidLimitReached` is a ceiling against abuse nobody should meet.
- **Changing their mind:** `POST …/orders/{orderId}/pay-at-handover` turns an order `awaitingPayment` into one paid at handover, with the same id.
- `customerName` (up to 40 characters) is the name to call out. It's optional.

## 6. Place the order

```sh
KEY="\"$(uuidgen)\""   # one key for this cart: send it again on every retry
curl -X POST "$API/events/$EVENT_ID/orders" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT" \
  -H "Idempotency-Key: $KEY" \
  -H 'Content-Type: application/json' \
  -d @cart.json
```

`cart.json` holds the body from step 5. Leave out `Authorization` when the phone has no token yet. The answer is `201`:

```json
{
  "order": {
    "id": "ord_01mawhdag10400000000000001",
    "eventId": "evt_01mawhdag10000000000000001",
    "status": "awaitingPayment",
    "channel": "customer",
    "apiClientId": "cli_01mawhdag12400000000000001",
    "customerId": "cus_01mawhdag12000000000000001",
    "customerName": "Laia",
    "handover": { "kind": "delivery", "destination": { "kind": "table", "tableId": "k7m2q", "tableLabel": "🌵" } },
    "paymentChoice": "payNow",
    "lines": [
      {
        "id": "lin_01mawhdag10800000000000001",
        "kind": "menuEntry",
        "menuEntryId": "ent_01mawhdag11g00000000000001",
        "productId": "prd_01mawhdag10r00000000000001",
        "productName": "Cervesa",
        "variantId": "var_01mawhdag10w00000000000001",
        "options": [],
        "lineName": { "one": "Cervesa", "other": "Cerveses" },
        "otherPicks": [],
        "unitPriceCents": 250,
        "quantity": 2,
        "totalCents": 500,
        "vatRate": 10,
        "alcohol": true,
        "stationId": "sta_01mawhdag11m00000000000001",
        "illustration": {
          "url": "https://comandes.barrakudesbegur.org/v1/illustrations/product-cervesa.svg",
          "mediaType": "image/svg+xml"
        }
      },
      {
        "id": "lin_01mawhdag20800000000000002",
        "kind": "menuEntry",
        "menuEntryId": "ent_01mawhdag21g00000000000002",
        "productId": "prd_01mawhdag20r00000000000002",
        "productName": "Combinat",
        "variantId": "var_01mawhdag20w00000000000002",
        "variantName": "Gin",
        "options": [
          {
            "optionId": "opt_01mawhdag11000000000000001",
            "optionGroupId": "grp_01mawhdag11400000000000001",
            "name": "Tònica",
            "priceDeltaCents": 0
          }
        ],
        "lineName": { "one": "Combinat", "other": "Combinats" },
        "otherPicks": ["Gin", "Tònica"],
        "unitPriceCents": 500,
        "quantity": 1,
        "totalCents": 500,
        "vatRate": 10,
        "alcohol": true,
        "stationId": "sta_01mawhdag11m00000000000001",
        "note": "Amb poc gel",
        "illustration": {
          "url": "https://comandes.barrakudesbegur.org/v1/illustrations/option-combinat-tonica.svg",
          "mediaType": "image/svg+xml"
        }
      }
    ],
    "tickets": [
      {
        "stationId": "sta_01mawhdag11m00000000000001",
        "status": "preparing",
        "lineIds": ["lin_01mawhdag10800000000000001", "lin_01mawhdag20800000000000002"]
      }
    ],
    "paymentState": "unpaid",
    "refunded": false,
    "money": {
      "itemsCents": 1000,
      "giveAwayCents": 0,
      "dueCents": 1000,
      "paidCents": 0,
      "balanceCents": 1000,
      "refundedCents": 0,
      "pendingCents": 1000,
      "vat": [{ "vatRate": 10, "grossCents": 1000, "baseCents": 909, "vatCents": 91 }]
    },
    "payments": [
      {
        "id": "pay_01mawhdag10c00000000000001",
        "orderId": "ord_01mawhdag10400000000000001",
        "method": "customerPhone",
        "amountCents": 1000,
        "status": "pending",
        "stripePaymentIntentId": "pi_3Example",
        "createdAt": "2026-12-27T20:00:00.000Z"
      }
    ],
    "refunds": [],
    "createdAt": "2026-12-27T20:00:00.000Z",
    "expiresAt": "2026-12-27T20:15:00.000Z",
    "autoClosed": false,
    "updatedAt": "2026-12-27T20:00:00.000Z",
    "seq": 1231,
    "version": 1
  },
  "customer": {
    "customerId": "cus_01mawhdag12000000000000001",
    "token": "ct_3ahrz6dmv29gqy5ckt18fpx4bjs07enw",
    "customerProof": "wsNFoy9zokDpTvsgkPUB43wtOLW_-sMMMkQ0eO9AzOY"
  },
  "payment": {
    "paymentId": "pay_01mawhdag10c00000000000001",
    "clientSecret": "pi_3Example_secret_Example",
    "amountCents": 1000,
    "currency": "eur"
  }
}
```

```ts
const idempotencyKey = newIdempotencyKey(); // one per cart: keep it until the cart changes
const created = await client.orders.create({ params: { eventId }, body: cart }, { idempotencyKey });
if (created.customer !== undefined) localStorage.setItem(TOKEN_KEY, created.customer.token);
```

- `customer` is there only when this order created the customer: save its token at once, and send `customerId` and `customerProof` to your server if it needs them (step 4).
- A `payNow` order is `awaitingPayment`. It holds its stock, has no `number` yet, and members don't see it. It expires at `expiresAt`, 15 minutes on, if it isn't paid, and gives its stock back.
- `payment.clientSecret` is the PaymentIntent's client secret, for Stripe.js. With `paymentProvider: "paycomet"`, the answer has `redirect` instead (step 7b).
- With `atHandover`, the order is `placed` at once, with its `number`, and there's no `payment`. Skip to step 8.
- A refusal is a problem: see step 11.

## 7a. Pay with Stripe

Comandes' PaymentIntents have a fixed shape: the order's amount, in EUR, automatic payment methods narrowed by a Payment Method Configuration (card, Apple Pay and Google Pay only), `automatic_async` capture, and no `setup_future_usage`. So you can use Stripe's **deferred intent** flow: mount the Express Checkout Element (Apple Pay, Google Pay) and the Payment Element (cards) with the amount you show, place the order when the customer confirms, then confirm the payment with the client secret you got back.

```ts
import { loadStripe } from '@stripe/stripe-js';

if (event.stripe === undefined) throw new Error('Card payments are off: offer atHandover only');
const stripe = await loadStripe(event.stripe.publishableKey);
if (stripe === null) throw new Error('Stripe.js did not load');

const elements = stripe.elements({
  mode: 'payment',
  amount: totalCents, // the cart's total, as in expectedTotalCents
  currency: 'eur',
  captureMethod: event.stripe.captureMethod, // 'automatic_async': without it, confirmPayment refuses the intent
  paymentMethodConfiguration: event.stripe.paymentMethodConfiguration, // the intent's: card, Apple Pay, Google Pay
});
// `always`: with the default `auto`, Chrome often hides Google Pay even with cards saved (its «payment methods saved»
// check); the wallet's own sheet picks or adds the card.
const express = elements.create('expressCheckout', { paymentMethods: { applePay: 'always', googlePay: 'always' } });
express.mount('#express-checkout');

express.on('confirm', (confirmEvent) => {
  void (async () => {
    const { error: invalid } = await elements.submit();
    if (invalid !== undefined) return confirmEvent.paymentFailed({ reason: 'fail' });
    let created;
    try {
      created = await client.orders.create({ params: { eventId }, body: cart }, { idempotencyKey });
    } catch (error) {
      confirmEvent.paymentFailed({ reason: 'fail' });
      return showRefusal(error); // step 11
    }
    if (created.customer !== undefined) localStorage.setItem(TOKEN_KEY, created.customer.token);
    if (created.payment === undefined) return; // atHandover: nothing to pay now
    const { error } = await stripe.confirmPayment({
      elements,
      clientSecret: created.payment.clientSecret,
      confirmParams: { return_url: `${location.origin}/orders/${created.order.id}` },
      redirect: 'if_required',
    });
    if (error !== undefined) showPaymentError(error.message); // the order stays awaitingPayment: the customer can try again
  })();
});
```

The Payment Element works the same way, from your own «Pay» button: `elements.submit()`, place the order, `stripe.confirmPayment()`. Use a separate `elements` group for each, so a wallet payment never waits on an empty card form.

- **Keep the same `Idempotency-Key` while the cart is the same.** After a declined card, placing the order again with that key gets the same order and the same PaymentIntent back, so the customer simply tries another card.
- **If the cart changes,** cancel the `awaitingPayment` order (step 10), then place a new one with a new key.
- **Paying an order you already have** (after a reload, say): `POST /events/{eventId}/orders/{orderId}/online-payment` creates or reuses a PaymentIntent for what the order still owes, and answers `{ paymentId, clientSecret, amountCents, currency }`. It needs an `Idempotency-Key`.

```sh
curl -X POST "$API/events/$EVENT_ID/orders/$ORDER_ID/online-payment" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT" \
  -H "Idempotency-Key: \"$(uuidgen)\""
```

```json
{
  "paymentId": "pay_01mawhdag10c00000000000001",
  "clientSecret": "pi_3Example_secret_Example",
  "amountCents": 1000,
  "currency": "eur"
}
```

```ts
const { clientSecret } = await client.payments.createOnline({ params: { eventId, orderId } });
```

**When the payment succeeds,** Stripe tells Comandes, and the order becomes `placed` and gets its `number`. That arrives on the customer's stream as `order.placed`, usually within seconds. Until then, show «Pagant…», not the order number.

In test mode, pay with Stripe's test card `4242 4242 4242 4242`, any future date and any CVC.

## 7b. Pay on the bank's page

While the event has `redsys` or `paycomet` (step 1), «Pagar ara» sends the customer to that bank's own page (Banco Sabadell's TPV Virtual: Redsys, the default, or PAYCOMET), where they pay, and brings them back to your app. On Redsys's page: card and Bizum, plus Apple Pay and Google Pay once the bank switches them on. On PAYCOMET's: card, Apple Pay, Google Pay or Bizum. Nothing of the bank's runs in your page: no script, no frame. Both banks work the same way for you; the differences are noted below.

**Place the order** as in step 6, with two more fields in the body of step 5: `paymentProvider` (`"redsys"` or `"paycomet"`, as the event says), and `returnUrl`, the page in your app the customer comes back to.

```json
{
  "paymentChoice": "payNow",
  "paymentProvider": "redsys",
  "returnUrl": "https://quina.barrakudesbegur.org/comanda"
}
```

- **`returnUrl`** must be on one of your API client's allowed origins, the ones your web app already runs on, or the order is refused with `validation`. `http` or `https`, up to 2000 characters. Left out, the customer comes back to comandes' own customer app instead, so always send it.
- The answer has **`redirect`** instead of `payment`. The order is `awaitingPayment` and holds its stock, as with Stripe, and its payment in `order.payments` says `"provider": "redsys"` (or `"paycomet"`), with the bank's reference in `redsysOrder` (or `paycometOrder`).
- For Redsys, `redirect.url` is comandes' own page (`…/v1/redsys/pay/…`), which posts the signed form to Redsys's page at once: Redsys's page opens only from a form POST. To you it's just a URL.

```json
{
  "redirect": {
    "provider": "redsys",
    "paymentId": "pay_01mawhdag10c00000000000001",
    "url": "https://…",
    "amountCents": 1000,
    "currency": "eur",
    "expiresAt": "2026-12-27T20:15:00.000Z"
  }
}
```

**Send the customer there** in the same tab, with `location.assign`. Not in a frame or a new tab: Apple Pay and Google Pay show only on the whole page. Keep the same `Idempotency-Key` while the cart is the same, as in step 7a, so a double tap never places two orders.

```ts
const returnUrl = `${location.origin}/comanda`;
try {
  const created = await client.orders.create(
    { params: { eventId }, body: { ...cart, paymentProvider: event.redsys !== undefined ? 'redsys' : 'paycomet', returnUrl } },
    { idempotencyKey },
  );
  if (created.customer !== undefined) localStorage.setItem(TOKEN_KEY, created.customer.token);
  if (created.redirect !== undefined) location.assign(created.redirect.url);
} catch (error) {
  if (isComandesError(error, 'paymentProviderChanged')) {
    // Nothing was created. Pay this order with Stripe, now (step 7a).
    if (error.problem.reason === 'switched') void readEventAgain(); // the bank's block is gone
    payWithStripe();
  } else showRefusal(error); // step 11
}
```

**Back in your app,** the customer lands on `returnUrl` with `payment` and `orderId` added to its query: `https://quina.barrakudesbegur.org/comanda?payment=ok&orderId=ord_01mawhdag10400000000000001`.

- **`payment=ok`** only says they finished on the bank's page. The order is paid when its stream says so (`order.placed`, `paymentState` `paid`), usually within seconds: the bank's notification is what counts. Until then show «Confirmant el pagament…». After a minute or so, say it hasn't arrived yet («Encara no ens ha arribat. Si t'han cobrat, no tornis a pagar: arribarà en uns minuts.»): comandes keeps asking the bank by itself.
- **`payment=ko`:** they cancelled, the payment was refused, or (Redsys) they pressed Back on the bank's page. The order is still `awaitingPayment`, holding its stock, until it expires 15 minutes after it was placed. Offer another try.
- Take `payment` and `orderId` off the address once you've read them (`history.replaceState`), so a reload doesn't show the result again.

**Another try** (after `payment=ko`, or to pay now an order placed to pay at handover): `POST /events/{eventId}/orders/{orderId}/payment-redirect`, with a new `Idempotency-Key` and your `returnUrl`. It answers a new `PaymentRedirect`. The try before is superseded: if it's paid anyway, that money goes back by itself (`overpaid`). Ask for a new one too once `expiresAt` has passed. On Redsys every call makes a new try (Redsys refuses an order number twice), so call it when the customer taps, not ahead.

```sh
curl -X POST "$API/events/$EVENT_ID/orders/$ORDER_ID/payment-redirect" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT" \
  -H "Idempotency-Key: \"$(uuidgen)\"" \
  -H 'Content-Type: application/json' \
  -d '{"returnUrl":"https://quina.barrakudesbegur.org/comanda"}'
```

```ts
const redirect = await client.payments.createRedirect({ params: { eventId, orderId }, body: { returnUrl } });
location.assign(redirect.url);
```

**Falling back to Stripe.** `paymentProviderChanged` (409) answers a request for a bank's page that must pay with Stripe instead, `{ "provider": "stripe", "reason": "switched" }`. Nothing was created, neither the order nor a payment.

- `reason: "switched"`: a manager moved the event to another provider. Read the event again.
- `reason: "unavailable"`: the bank can't start payments right now. Pay this one with Stripe, and try the bank again next time.
- From placing the order: place it again for Stripe (step 7a). The refusal didn't use up your `Idempotency-Key`. From `…/payment-redirect`: pay the order you have with `…/online-payment` and Stripe.js.
- It's a 409, not a 503, so the client doesn't retry it: act on it at once. Keep Stripe's flow in your app for this, even when every event you know is on a bank's page.

On staging, each bank's test terminal takes its own test cards. Redsys: `4548810000000003`, 12/49, CVC 123, and Bizum `700000000` (https://pagosonline.redsys.es/desarrolladores-inicio/integrate-con-nosotros/tarjetas-y-entornos-de-prueba/). PAYCOMET: https://docs.paycomet.com/en/recursos/testcards.

## 8. Follow the order live

The customer's stream sends every change to their orders, each with the whole order. It opens with a `snapshot` of all of them.

```sh
curl -N "$API/events/$EVENT_ID/customers/me/stream" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT"
```

```text
retry: 3000

id: 1231
event: message
data: {"type":"snapshot","seq":1231,"at":"2026-12-27T20:00:00.000Z","orders":[…]}

: ping

id: 1236
event: message
data: {"type":"order.placed","seq":1236,"at":"2026-12-27T20:00:20.000Z","order":{…,"number":12,"status":"placed",…}}
```

```ts
const stream = subscribeEvents(client, { stream: 'customerOrders', eventId });
for await (const message of stream) {
  if (message.type === 'snapshot') showOrders(message.orders);
  else if (message.type === 'unknown') continue; // newer than this app: a fresh snapshot follows
  else showOrder(message.order); // order.placed, order.ready, order.taken, order.handed_over…
}
```

- The types are `order.created` (an order awaiting payment), `order.placed`, `order.ready`, `order.taken` (a member is bringing it: «De camí»), `order.handed_over`, `order.cancelled`, `order.payment_updated`, `order.expired` and `order.updated` (anything else, such as a line removed).
- `order` is always the whole order as it is now: replace what you have. Ignore one whose `seq` is lower than one you've already applied.
- After a drop, reconnect with `Last-Event-ID` to get only what you missed. The client does it for you. See [streams.md](streams.md), including how to use `EventSource` with a ticket.

## 9. Read orders

```sh
curl "$API/events/$EVENT_ID/orders/$ORDER_ID" -H "Comandes-Client: $CPK" -H "Authorization: Bearer $CT"
curl "$API/events/$EVENT_ID/orders?limit=20" -H "Comandes-Client: $CPK" -H "Authorization: Bearer $CT"
```

```ts
const order = await client.orders.get({ params: { eventId, orderId } });
const { items, nextCursor } = await client.orders.list({ params: { eventId }, query: { limit: 20 } });
```

A customer token reaches only its own orders (another one's is `notFound`). The list is newest first, as `{ items, nextCursor }`.

## 10. Cancel

A customer can cancel their own order while it's `awaitingPayment` or `placed`. Send the order's `version` as `If-Match`. The body, with a `reason`, is optional.

```sh
curl -X POST "$API/events/$EVENT_ID/orders/$ORDER_ID/cancel" \
  -H "Comandes-Client: $CPK" \
  -H "Authorization: Bearer $CT" \
  -H 'If-Match: "2"' \
  -H 'Content-Type: application/json' \
  -d '{"reason":"Ja no el vull"}'
```

```ts
const cancelled = await client.orders.cancel({ params: { eventId, orderId: order.id } }, { ifMatch: order });
```

- It answers the order, now `cancelled`. Pending payments are cancelled, what was paid on the phone is refunded automatically, and the stock comes back.
- `versionConflict` (412): the order changed since you read it (it was paid, say). Take `currentVersion`, or read the order again, and retry if it still makes sense.
- `invalidTransition` (409): it's already `ready` or later. The customer asks at the bar.
- `cancelNeedsBar` (409): part of it was paid another way (cash, a card at the bar), so it's cancelled at the bar.

## 11. Handle refusals

Placing an order can be refused for reasons the customer should see. Each is a problem with a `code` and the fields to show:

```json
{
  "type": "https://comandes.barrakudesbegur.org/problems/price-changed",
  "title": "The price changed",
  "status": 409,
  "instance": "/v1/events/evt_01mawhdag10000000000000001/orders",
  "requestId": "req_01mawhdag13m00000000000001",
  "code": "priceChanged",
  "totalCents": 1100,
  "expectedTotalCents": 1000
}
```

When a line sent `expectedPriceLabel` and its entry's label is different now, `lines` lists those lines with what they cost and say now. If only labels changed, `totalCents` equals `expectedTotalCents`:

```json
{
  "code": "priceChanged",
  "totalCents": 1000,
  "expectedTotalCents": 1000,
  "lines": [{ "lineIndex": 1, "menuEntryId": "ent_01mawhdag10000000000000004", "unitPriceCents": 500, "priceLabel": "Des de la Quina 4" }]
}
```

```ts
function showRefusal(error: unknown): void {
  if (isComandesError(error, 'priceChanged')) askAgain(error.problem.totalCents);
  else if (isComandesError(error, 'soldOut')) showLeft(error.problem.menuEntryId, error.problem.remaining);
  else if (isComandesError(error, 'unavailable')) showUnavailable(error.problem.menuEntryId);
  else if (isComandesError(error, 'orderingPaused')) showPaused();
  else if (isComandesError(error, 'unpaidLimitReached')) offerPayNow();
  else if (isComandesError(error, 'amountTooLow')) offerAtHandover();
  else showGenericError(); // a code this app doesn't know yet, too
}
```

| `code` | Show |
|---|---|
| `priceChanged` | The new total (`totalCents`), and each listed line's label now (`lines[].priceLabel`): ask again. Refresh the menu. |
| `soldOut` | How many are left (`remaining`) of `menuEntryId`. |
| `optionSoldOut` | That option (`optionId`) is sold out. |
| `unavailable` | The entry isn't on sale now (`reason`, if any). |
| `orderingPaused` | Ordering is paused: try again in a few minutes. |
| `eventNotOpen` | The event hasn't opened, or has closed. |
| `unpaidLimitReached` | Far too much left to pay at handover (a ceiling against abuse): pay now instead. |
| `amountTooLow` | Too little to pay by card: pay at handover instead. |
| `paymentProviderChanged` | Nothing to show: pay this order with Stripe instead (step 7b). |
| `unknownTable` | The saved table isn't at this event: pick another. |
| `customerBlocked` | This phone can't order. |

A network error or a timeout doesn't tell you whether the order was placed. Retry with the same `Idempotency-Key`: if it was, you get it back. The client does that for you.
