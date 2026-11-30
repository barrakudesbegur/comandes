# Mockups

The approved screens, in the Pastel look (Bricolage Grotesque + Nunito), each in light and in dark (`…Dark.dc.html`). They're the visual reference for the apps; the spec (`docs/spec/screens.md`) says what each screen does.

| File | Screen |
|---|---|
| `Main` | Member app: Nova (menu, product sheet, cart, checkout) and the charge sheet |
| `MemberOrders` | Comandes: list, filters, order detail |
| `MemberDeliver` | Per portar and the handover |
| `BarView` | The bar view on a tablet: masonry queue, sidebar, Venda |
| `SharedDevice` | Acting member picker, manager PIN pad, enrolling a shared device |
| `ReadyBoard` | The ready board on a TV |
| `CustomerApp` | Customer app: order, pay, follow |
| `ManagerMenu` | Menu editor |
| `Metrics` | Live metrics |
| `CloseEvent` | Closing the event and counting cash |
| `MapBuilder` | Venue map builder and assigned tables |
| `LookPastelFontBricolage` | The chosen look on one screen |

Each file is a self-contained Design Component page (`<x-dc>` markup plus a `DCLogic` script) from the design canvas, and `canvas.json` is its layout. Images point to the canvas's uploaded assets (`/_blob/…`), so they render only inside the canvas; the same drawings are in `design/illustrations/` and `design/icons/`. People's names and figures in them are made up.
