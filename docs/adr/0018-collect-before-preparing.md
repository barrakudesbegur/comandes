# Customers may order anything unpaid; members decide what's collected first

Until now a customer could have one unpaid order at a time, of €30 at most, so that nobody could flood the bar with fake orders. It also refused real ones: a table ordering dinner for eight, or a second round before the first arrived. The user asked to let customers order anything, and to move the decision to the members: go to the table with the datàfon and the cash before preparing, trust the customer and skip it, or have someone walking around charging everyone as they order.

So the limits are gone, and an unpaid order can be **on hold** instead («Cobrar abans»): `Order.hold`, a mark on a placed order, not a new status. It keeps its number and its stock, but it's in no station's queue and in no count until it's **paid** (by any method, by itself), or a member **lets it through** («Preparar igualment»).

- **Which start on hold** is the event's setting, `payFirst`: `never`, `above` an amount (the default, €50: a round of drinks for a table goes straight through, dinner for eight waits; the user's call, 18 Dec), or `always`, for a night with someone charging table by table. What the customer's other open orders owe counts too, so a big order split into small ones waits like a big one.
- **Any member can hold** an unpaid order at any moment, such as one that looks like a prank, or let one through. It's everyday work, in the history with who did it.
- **The floor is told, not the bar.** Who would bring the order gets «Cobra la 23 a la taula B3», with the amount and how the customer said they'd pay. «Hi vaig» says who goes, for five minutes, so two members don't walk to the same table. A pickup that doesn't say where its customer is tells nobody: they pay at the bar.

## Why a mark, and not a status

A held order is still a placed order: it can be paid, changed, cancelled, moved to another table and found by its number. A status of its own would have to be handled in every switch over statuses, here and in quina's player, for one difference: whether stations see it. `taken` (ADR 0012) is a mark for the same reason.

## What others do

Toast sends orders above an amount to approval, and leaves held items out of its all-day counts. Several table-ordering systems keep cash orders off the kitchen's screen until the cashier records the payment, which then releases them with no extra step. ThekenFunk, made for club festivals, treats a guest's order as a request that a server takes over and charges. None of those we read reminds anyone about an order left on hold, and that's the real risk: it's forgotten, and the customer waits for nothing. (Research of 17 Dec 2026, from the products' help pages.)

## Consequences

- **Held orders are hard to forget.** The bar shows them in a strip of their own above the queue; after 4 minutes with nobody going it turns red, and the whole floor is told again, once (`HOLD_REMINDER_MS`, the room's alarm). They never expire by themselves: the delay may be ours.
- **A released order queues from then** (`releasedAt`), not from when it was placed, so it doesn't overtake those already waiting. Its ticket still says when the customer ordered.
- **The customer is told what happens next, never why:** «Ara passem a cobrar-te. Quan estigui pagada, la preparem», or «Paga-la a la barra». Paying on the phone is always offered, and starts it at once.
- **On hold, nothing of it leaves,** not even a bingo card that was ready from placing: it goes with whoever collects.
- **A ceiling stays** against a script or a prank, the same at every event and far above what anyone orders: 10 open unpaid orders and €1,000 per customer (`UNPAID_ORDER_CEILING`). `PublicEvent.unpaidOrderLimits` still carries it, for clients that read it. The rate limits are as they were.
- **Fake orders can still hold stock and numbers** until somebody rejects them. With the bar, the floor and the customer in one tent, that's quick to see; pausing customer orders and blocking a customer stay as they were.
- **Nothing to migrate.** Events saved before this get the default setting when they're read, and their old limits are ignored.

With the same change, a customer who chose to pay now and didn't can **pay at handover instead** (`POST …/pay-at-handover`), and can say **how they'll pay** (`handoverPayment`: card, or cash and with which note), so the member comes prepared.

Decided on 17 Dec 2026, from the user.
