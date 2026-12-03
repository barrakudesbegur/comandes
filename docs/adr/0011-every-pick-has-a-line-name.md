# Every pick has a line name, with its plural, resolved like illustrations

An order line used to read as its parts: «Birra · Estrella», «Refresc · Coca-Cola», «Bikini · Pernil». The user wants each line to read in one go, with its plural: «2 Estrelles», «Coca-Cola», «Bikini de pernil», «Gintònic». Then every screen that lists what was ordered (the cart, the order, the bar's ticket, quina's corner pill and pushes, «Falten 2 Estrelles») takes one line.

So a **line name** is what one of a pick is called on orders, as `{ one, other }`, the CLDR plural categories (Catalan counts of 1 to 99 use only these two). Managers set one on the product, and optionally on a variant, an option or a combination. The most specific one that matches what was picked wins, in the same order as illustrations: a named combination, then a named option, then the variant, then the product. A pick with nothing named is called by the product's name. Name and illustration are resolved separately, because a drawing often lives at a different level than the name: a Combinat of rum and orange Fanta shows the rum bottle and is called «Combinat de rom». In the editor they sit side by side.

What the name doesn't say stays visible. The rule also returns the **other picks**, meaning the variant and the options the name doesn't cover. So «Combinat de rom» still says «Fanta Taronja», and the bar still knows what to pour.

## Consequences

- **One rule, in `packages/domain/src/line-name.ts`.** `resolveLineName(entry, pick)` gives the name and the other picks. The cart and the product sheet use it before ordering. The API uses it at placing, and quina mirrors it, so a cart line and its order line always agree. `orderLineName(line)` reads a line, including lines placed before line names. `countedLineName` writes «2 Estrelles», or «2 × Patates xips» when a name has no plural of its own (`other` equal to `one`).
- **A snapshot, like every other part of a line.** Each menu-entry line keeps `lineName` and `otherPicks` from placing, so renaming later changes no order. Orders stored before then get both on read, from their product, variant and option names.
- **The combination's `name` becomes its line name.** The suggestion chip's label is the line name's singular.
- **No guessed plurals in data.** A product or combination stored with no name has a "plural" equal to its singular, which reads «2 × …». The editor suggests a plural (`suggestPlural`, the regular Catalan rules), but only as a prefill the manager sees and can change. Brands and irregular words («Vins», «Red Bulls») defeat any rule. The real Quina menu is seeded with written names.
- **Not on the public stream.** The ready board shows numbers only. Line names reach the member socket, the customer's own order, the pay page and API clients that read orders.

Decided on 3 Dec 2026, from the user's request through quina's session.
