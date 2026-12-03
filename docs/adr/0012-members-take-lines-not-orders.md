# Members take lines, not orders

Since orders are handed over in parts (ADR 0010), each line knew when it was ready and when it was handed over, but «M'ho emporto» still marked the whole order: `Order.taken`. So a bikini that got ready after the member walked off with the drinks, or a beer that stayed at the bar because the tray was full, read «De camí» too. The customer was told something was coming that nobody was bringing. quina's session found it, and it goes against how split shipments are tracked: a parcel in two boxes shows one as shipped and the other as still at the warehouse. Only what actually left reads as on its way.

So `taken` (`{ memberId, at }`) is now a mark on each line, like `readyAt` and `handedOver`:

- **Taking** marks with the member the lines that are ready, not handed over, not removed and not carried by anyone. Taking again adds the lines that got ready since; with nothing new, it changes nothing. When everything ready is carried by others, the take moves it to this member, as before, so a member who left without the order can't strand it.
- **Handing over** clears the handing member's marks on the lines they didn't hand over: they brought what they carried, and the rest is to bring again. Other members' marks stay. A handed-over line keeps its mark, as who brought it.
- **Undoing ready** clears the mark: a line that's not ready can't be on its way.

`Order.taken` stays, as a copy kept in step: the latest line mark among the lines still to hand over, absent when nobody carries anything. Older readers and `OrderSummary.takenAt` read it. Orders stored before this get a line mark on the lines that were to bring then, when the room reads them. No migration was needed.

## Consequences

- **Where a line stands is one rule.** `lineStage(order, line)` gives `preparing`, `ready`, `taken` or `handedOver`. The apps show «De camí» per line from it. `linesToTake(order)` is what a take would mark, and `linesTakenBy(order, memberId)` what a member carries.
- **A payment hands over only what's carried.** "A payment that settles a taken delivery hands it over" now needs every line still to hand over to be carried, so a line nobody brought is never handed over by a charge.
- **`order.taken` fires for each part taken.** Its webhook, its customer push («De camí») and the members' silent push go out again when the lines that got ready later are taken.
- **Changes say which lines they touched.** quina asked for webhooks to say what changed, so every order webhook carries `change: { type, lineIds }`: the event log entry behind it (for example `order.ticket_ready` behind an `order.updated`), and the lines whose marks moved. The member socket's `change` carries `lineIds` too. Receivers should still fetch the order before acting, and drop older `version`s, as Stripe recommends for its thin events.

Decided on 3 Dec 2026, from quina's suggestion, checked against how split shipments are tracked.
