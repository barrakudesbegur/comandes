# A menu entry's price can carry a label, kept on the lines sold at it

At the Quina Musical a normal bingo card plays every Quina still to come, so its price falls through the night: 15 € before the first Quina, 1,50 € before the last. quina's cloud already reprices the card's menu entry and takes it off sale while a Quina plays. The user wants it to be clear why the price is different, and asked comandes to decide between one entry repriced and one entry per round switched on and off.

We kept one entry, repriced, and gave its price a **price label**: a short text set together with the price, such as «Des de la Quina 3». It's shown next to the price and kept on each line sold at it. Restaurant POS systems do the same for time-based prices: one item with a named price level or rule («Happy Hour») that overrides its price, with the name kept on the sale for reports. An entry per round is how ticket tiers work, and it suits things that really are different products. Here it would swap the card in every cart at each round, show members ten look-alike rows, and make quina map rounds to entry ids for every game.

The line name (ADR 0011) stays what the thing is («Cartró normal»), and the price label says why it costs this now. comandes knows nothing about bingo (ADR 0004): the label is plain text, set by whoever may set the price.

## Consequences

- **Set with the price, in one write.** `MenuEntryPatch.priceLabel` (null clears it) is allowed to whoever may change `prices`, so no new key scope is needed. A PATCH with prices, availability and the label is one command in the event's Durable Object, sent out as one `menu.entry_updated`. Nobody sees a new price with an old label.
- **A snapshot.** Each menu-entry line keeps `priceLabel` from placing, so receipts, refunds and reports keep it, and figures group by product and label.
- **Checked at placing like the price.** A client may send the label each line showed. A different current label refuses the order with `priceChanged` and the current values, because for the special card the label can change while the price stays 5 €.
- **Carts carry on.** A line in a cart takes the new price and label in place, highlighted for a moment, instead of being swapped or greyed out (the user's call).

Decided on 3 Dec 2026, from the user's question through quina's session.
