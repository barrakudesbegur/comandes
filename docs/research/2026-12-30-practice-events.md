# Finding the right event at the bar

**Proposal for the next implementation session.** Members should see the real event first, even while the stores need their review event open. Keep rehearsals available to learn from and to reconcile payments. This proposal changes no records or permissions.

## Why old rehearsals get in the way

- The [member picker](../../apps/member/src/features/session/EventPickerScreen.tsx) checks the number of open events before entering the only one. A second open event can prevent the shortcut. Managers also see events that are no longer open. The [admin list](../../apps/member/src/features/admin/EventsScreen.tsx) renders every event returned to it.
- «Demostració» supports [store review](../ops/app-review.md). Closing it ends the invitation. The [customer home page](../../packages/domain/src/event.ts) and [Quina event summaries](../../apps/api/src/api/procedures/events.ts) already exclude it. Keep the existing reviewer access and narrow [release guard exception](../../apps/api/src/db/events.ts).
- Closing, hiding and deleting have different consequences. The [report archive](../../apps/api/src/integrations/reports/archive.ts) stores an event's report and audit history. Rehearsals can include live payments, refunds and references to other records. A cluttered list is a reason to change what people see. Removing a database row could leave related records behind.

## Recommended behaviour

1. Let an admin explicitly mark a rehearsal «Prova» at creation or later. Store this alongside the event's existing draft, open or closed status. A copied event needs a deliberate choice. Do not infer the purpose from a name, date, payment amount or closure. Keep the special reviewer event separate.
2. In the member picker and Admin, show real events by default. Put rehearsals behind «Mostra les proves» with a count. Keep a visible «Prova» label when entering one. A crew rehearsing needs an obvious route to its event even when no real event is open. An admin can correct a mistake without reopening the event or losing history.
3. Filter the list **before** choosing the single open event. Ignore a hidden last-used test when returning to work. A deliberate switch must keep the picker open. If the member has access to two real events, offer both. A store reviewer still goes directly to «Demostració». An enrolled shared tablet remains bound to its station and event.
4. Keep test events out of public discovery and routine totals. Preserve an explicit way to select an authorized rehearsal for a Quina integration test. Keep detailed reports, exports, refunds and audit history available to authorized people. Check direct links and QR destinations independently. Hiding an entry cannot change who is allowed in.
5. The label alone cannot prevent a charge or make an open event safe to deploy over. Keep the production guard for ordinary open rehearsals. Use an isolated environment with payments disabled for training. Treat a live payment check as a separate exercise.

## Before changing any existing event

Privately review the exact event identifiers against the organizers' list, then preview how the list would look to a member, a manager, a reviewer and a shared tablet. Recheck current status and any ongoing activity first. Keep real event records, payment references, invitations and exports intact. Record who made a classification change. A mistaken classification should be reversible in place.

## Rehearsal cases

| Given | Expected result |
| --- | --- |
| One real event open, several closed rehearsals and the review event open | A member can go straight to the real event. Managers can still retrieve the rehearsals. The reviewer sees only the demo. |
| A real event closes | Its record stays in real event history. Sign-in never drops a member into the reviewer event. |
| A practice event reopens during a shift | A deliberate choice takes the member to the labelled practice event. A real open event is still the default. The release guard still counts the rehearsal. |
| One rehearsal is reclassified | Only its grouping changes. The same orders, report, customer links and authorized access remain. |
| No real events are open | Offer the practice route if permitted. A reviewer or shared device still reaches its designated event. |
| A tablet reconnects with pending changes | It retains its event identity. No queued order goes to another event. |
