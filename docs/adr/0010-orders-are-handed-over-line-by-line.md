# Orders are handed over line by line, with no new order status

At the Quina Musical a member walks between the tables with a tray: a customer takes a beer and a bingo card from it and orders a bikini the bar has to make. Or the drinks go out first and the bikini later. So an order is handed over in parts. Each line now records its own progress: when its station marked it ready (`readyAt`) and when, by whom and on which device it was handed over (`handedOver`). The order's status follows from its lines: it stays `placed` or `ready`, keeping its number, until every line still on it is handed over, and then it's `handedOver`, with `handedOverAt` the time of the last part.

We kept the status list as it was on purpose. quina's player app reads order statuses through the API, and a new status (say, `partlyHandedOver`) would break every client that switches on them. Everything about parts is additive: two optional line fields, an optional `lineIds` body on «Llest», «Desfer» and the handover, and an optional `handOverNow` on a new line. Older orders read the same: an order handed over whole counts every line as handed over, and lines stored before `readyAt` existed take their readiness from their station's ticket when the room reads them. That's why no SQLite migration was needed.

## Consequences

- **Station tickets are worked out from the lines.** A ticket holds only the lines still to hand over, and a station can mark part of it ready. Orders still store their tickets, kept in step with the lines, so a rolled-back Worker reads them correctly.
- **Lines from the tray** (`handOverNow`, members only, any kind of handover) are handed over as the order is placed and never reach a queue. On the spot is the same rule applied to the lines the member can hand over at once.
- **A partial handover drops the taken mark.** The member brought what they carried, and the rest is taken again when it's ready. (Taken is now per line, ADR 0012: a handover drops only the handing member's marks.) So "a payment that settles a taken delivery hands it over" can never hand over a part nobody carries. The member app hands over the lines first and then charges.
- **Lines the customer already has stay.** They can't be removed, and an ID check never removes them. Only a manager can cancel or reject the rest. A cancellation gives back only the stock of lines not handed over, and refunds go as before.
- **What a part emits.**
  - Events: `order.ticket_ready` and `order.ticket_unready` now reach the customer, as `order.updated` on their stream and webhooks, and a new `order.lines_handed_over` does too. When the same change moves the whole order, only `order.ready`, `order.unready` or `order.handed_over` goes out to them.
  - Pushes: a part ready of a delivery is pushed to its table's members, and to the customer.
  - The ready board shows a pickup's number while any part of it waits to be collected.

Decided on 3 Dec 2026, from the user's report after using the app.
