# Supporting the person running the bar

**2026 observation.** The organizer saw parts of the shift. A coordinator watched the tablet, called out new orders, picked available people, checked progress, gathered items by order and sent a runner. Members serving walk-ups could prepare and charge immediately while the coordinator was busy. The following trials still need the people who worked the shift.

## From order to tray

**Recommended first trial.** One person coordinates table orders. Keep the ability to delegate aloud. Help that person see what has arrived, group it on the counter and send the right tray without searching a second list.

1. Show table and order number together from arrival through dispatch. Keep the oldest waiting order easy to find, with elapsed time and a clear indication of what is still missing. A quick drink can leave while another order waits for food. Keep the waiting order visible.
2. In the space used for product totals, try grouping by destination with a separate row for each order. Keep a pickup area. Two groups sharing a table may have different orders and different amounts due. Never merge balances, change a destination or dispatch an entire table as a side effect of grouping.
3. Preserve individual taps to strike through prepared items. Distinguish “someone is making this”, “on the tray”, “sent” and “money received”. Use the fewest actions the rehearsal supports. An item tick alone must never send an order or record money.
4. **Try a reusable tray label before buying a printer.** A dry-erase card or clip stays with the tray. Write the table and order number as soon as assembly starts. Just before dispatch, copy or check the current balance, payment method and required change. For example, «B3 · #42 · Pagada» beside «B3 · #47 · 6 € en efectiu». Keep names and contact details off the label. If payment, contents or destination change, check the label again. Erase it on return.
5. The runner should be able to pick up the right tray without opening the sidebar or asking the coordinator to reconstruct the order. Rehearse a missing customer, an order altered after assembly and a split delivery. The app remains the source for the outstanding balance. Give one person responsibility for collection.

The [queue model](../../apps/member/src/features/bar/model.ts) already orders work by age. The [preparation card](../../apps/member/src/features/bar/TicketCard.tsx) and [shelf](../../apps/member/src/features/bar/Sidebar.tsx) contain parts of the answer. Test whether a runner can follow a tray when the order moves between those views. The dispatch implementation changed during the event. Reproduce the workflow on the installed build before assuming a missing control.

## The second tablet

| Trial | What the second tablet does | Failure to test |
| --- | --- | --- |
| **First choice** | Handles walk-ups through «Venda». One person continues to direct app orders. | The second member can record an immediate sale without displacing the coordinator, creating a duplicate preparation request or missing a table order. |
| If preparation is the bottleneck | Shows a specific station’s work. The coordinator sees the whole order and remaining items. | A drink and a sandwich finish separately. Neither station can accidentally dispatch unfinished work. |
| Only if two coordinators are needed | Both see the same orders. One claims an order with «Me n’encarrego». Show the owner on both tablets and allow a deliberate handoff. | Two simultaneous claims, a sleeping tablet and a reconnection must leave a single owner and no duplicate work. |

[Item strikes](../../apps/member/src/features/bar/strikes.ts) are local to the device. Two tablets looking at the same queue cannot use those ticks as shared ownership. Keep one coordinator until shared progress and conflicts are tested. Avoid splitting odd and even numbers or assigning by table without evidence of stable roles. Compare [Square’s preparation and expeditor screens](https://squareup.com/help/us/en/article/8171-complete-orders-with-square-kds) for how a preparation action can remain visible at assembly.

## Walk-ups without a second order

Start with the existing [«Venda» panel](../../apps/member/src/features/bar/SalePanel.tsx) and [«Ara» / «Després» split](../../apps/member/src/features/bar/sale-split.ts). A member taking a direct order should be able to prepare it, record the items and actual payment once, then hand it over. Test a mixed drink and a beer, paid in cash and again by physical terminal. An immediately served drink must never reappear in the queue. Route only the food that still needs preparation to the correct station.

Compare the walk-up time, missed sales and duplicates with direct service. If the panel slows people down, try a short list of frequent products, visible quantities and the payment action together. Avoid requiring a dedicated cashier or a phone for every member. A retrospective tally cannot tell the team which orders were already entered. Keep any later adjustment explicitly separate from new orders and check its effect on stock and cash.

## The shift lead and cash

- Pick a lead and a backup on the day. Under «Persones», an authorized manager can use «Fer responsable». Explain the wider powers, including refunds and closing. Use a named account and the appropriate PIN. Check who can correct a count versus who can create or relink an item. The [member correction](https://github.com/barrakudesbegur/comandes/pull/20) covers an existing numeric count at an open event. Verify the deployed version. See [permissions](../../packages/domain/src/permissions.ts).
- Use «Caixes» → «Posar el fons» for each physical starting float. A shared tablet uses the station box. A personal device may use a member box. Check that digital boxes match actual cash handling. [Current cash accounting](../spec/domain.md#cash-boxes) tracks float, cash payments, refunds and counts. Moving change between people is still a gap.
- Trial a reusable numbered change pouch per runner. Record amount out, pouch, holder, return and unresolved difference. Separate borrowed change from sales receipts. A transfer within the team must conserve the total. Count outstanding pouches before reconciling. Test a handoff, partial return and a payment changed to card. Consider [cash movements](https://squareup.com/help/us/en/article/8344-start-and-end-a-cash-drawer-session) if the paper-free trial works. Keep individual notes private.
- A [two-minute dispatch rule](../../apps/api/src/features/orders/dispatch.ts) can assume collection. It cannot verify receipt. Show exceptions and distinguish recorded assumptions from confirmed collection during reconciliation. Whether to require every runner to confirm remains open.

**Pass the rehearsal** when a relief coordinator can identify the oldest unfinished order, a runner can take the correct tray and amount without searching, and a member can record a walk-up concurrently. No duplicate preparation, duplicate collection or unexplained change pouch. Repeat with the tech operating the show elsewhere. See the [trainer’s script](../ops/bar-practice.md).
