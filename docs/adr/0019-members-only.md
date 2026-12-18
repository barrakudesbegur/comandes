# Members only: a product, a variant or an option customers never see

The members who run the bar want to sell vermouth at the Quina Musical without customers ordering it from their phones: only the bar and the members serving tables may. The user asked for this to be general, so any product, and any option or choice, can be kept for members.

Products could already do it: `customerVisible` on the catalog product is the default for its new menu entries, and each entry keeps its own, which managers switch in «Menú». We extend the same flag down to **variants and options**, in the catalog only. A quick look at how POS systems model this: Toast gives every menu entity (menus, groups, items, modifier groups, modifier options) a set of channels it shows on (POS, kiosk, online ordering, partners); Square has `hidden_online` on a modifier, overridable per item, and an online visibility on items. comandes has two channels, members and customers, so one boolean per level is the same thing at our size. Option groups get none: a group with every option hidden is hidden in effect.

**Who owns it.** A product's flag stays the event's, as before (the entry's `customerVisible`). A variant's or an option's is the catalog's, set in the catalog editor, and it flows to every menu that isn't closed like its name and drawing do. One place to set it is enough for items inside a product; a per-event override can come if anyone needs it.

**On the wire.** `customerVisible?: boolean` on `MenuVariant`, `MenuOption`, `CatalogVariant`, `CatalogOption` and the product input's variants and options. Only `false` is ever stored or sent: absent means customers see it, so the change is additive.

**Enforced by the server**, in one domain rule, `customerMenuEntry` (`packages/domain/src/menu.ts`):
- Customer reads (the menu, the public stream) leave out members-only variants and options, and the combinations and suggestions that name one. An entry left unable to make a pick (no variant, or a group with fewer options than its minimum) is left out whole, and the public stream sends its removal.
- A customer order naming one is refused as if it didn't exist: `unknownVariant` or `unknownOption` (`priceOrder`). A members-only entry stays `unavailable`. No new problem code.
- Member reads and webhooks carry everything, with the marker, and the member app marks it: a «Només membres» pill, or a crossed-out eye on board tiles and choice chips.

## Consequences

- An order line's snapshot is the same whoever placed it: the full entry still names and draws the pick.
- quina's player reads the customer view, so it never sees members-only items and needs no change.
- Production's loader (`production-data.ts`) and the seed set it from `src/seed/quina.ts` (`customerVisible: false` on a product, variant or option). Like prices, a rerun puts back what that file says.

Decided on 18 Dec 2026, from the user's ask relaying the members who run the bar (vermouth for members only, ratafia for everyone).
