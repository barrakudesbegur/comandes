# A pickup can be brought: it becomes a delivery

At the Quina Musical a player who asked to collect at the bar can be stuck at their table: a game is on, a line is nearly done. Their bikini then waits on the shelf going cold, and their number stays on the ready board. The user asked for the members to know where every player sits, even one who chose to collect, so they can bring it if the player doesn't come, or bring it straight away without calling them over, while still respecting what the customer chose.

So a **pickup may say where the customer will be**: `{ kind: 'pickup', destination? }`, the same table or place a delivery has, with the table's label kept as it was. It's optional, and the customer app asks for it with why: «On seràs? Si no passes, t'ho portem». Restaurants that run order-at-the-counter service do the same with table locators, such as [LRS's Table Tracker](https://www.lrsus.com/guest-experience-technology/order-delivery-tracking/): the guest takes a tracker to their seat, and staff bring the food to wherever it is.

And a member can **bring a pickup** («Portar-la»): `POST …/orders/{orderId}/bring` turns it into a delivery, `{ kind: 'delivery', destination, fromPickup: { memberId, at } }`, while it's placed or ready. It goes to the pickup's own destination, or to a table or place the member gives. It keeps its number, payment choice, lines and marks, and the member can take what's ready in the same tap.

We convert it to a delivery instead of adding a "taken pickup". Everything a member bringing something needs is already a delivery's: its table's members are told, lines are taken one by one (ADR 0012) and handed over in parts (ADR 0010), the customer sees «De camí», a payment can be taken at the table, and a delivery is never on the ready board, so the number leaves it. A special pickup would need each of those again, in every app and in quina's. `fromPickup` keeps the story: who switched it, and when, so «No t'hem vist» can be told from «Te la portem».

## Consequences

- **One new log entry, as `order.updated`.** `order.handover_changed` reaches members, the customer's stream, the public ready board and webhooks (`order.updated` with `change.type` `order.handover_changed`). Then the usual delivery events follow: `order.taken`, `order.handed_over`.
- **Waiting has a threshold.** `PICKUP_WAIT_BEFORE_BRINGING_MS` (5 minutes from the first part ready, `waitingPickups`) decides when the member app lists a pickup under «Ningú l'ha vinguda a buscar». Members may bring one earlier.
- **Pushes.** The table's other members get «La 23 va a la taula B3» while something ready is carried by nobody. The customer gets «Te la portem a la taula B3», or «No t'hem vist: …» when something had waited ready a minute or more.
- **Everyday work.** `order.bring` has the level of `order.take`. Bringing one already brought changes nothing, so a retry or two members tapping at once are harmless. A delivery placed as one, or an order on the spot, can't be "brought".
- **Nothing to migrate.** Both fields are optional, and orders keep their handover in their JSON document.

Decided on 4 Dec 2026, from the user, through quina's session.
