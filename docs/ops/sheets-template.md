# The Sheets template

What the event report's Google Sheet template must contain. The template's id goes in `GOOGLE_SHEETS_TEMPLATE_ID` (secrets.md). For each event, comandes copies it into the shared drive as «comandes · <event name>», and then overwrites its **data tabs**:
- every 5 minutes while the event is open, if something changed;
- once at close, and again a minute after any later change (cash counts, refunds, attached payments);
- whenever a manager presses «Actualitza el full» (`POST /v1/events/{id}/sheet/sync`).

The code is `apps/api/src/integrations/sheets/` (`tabs.ts` builds the rows).

## Rules for the template

- **Data tabs are written by comandes.** Each sync clears columns A to the tab's last column below, then writes row 1 (the header) and the data from row 2. Don't type in those columns; anything there is lost at the next sync.
- **Columns to the right of a data tab's own are kept.** So are other tabs. Put the charts, totals and formatted views on tabs of their own («Gràfics», «Informe»…), reading the data tabs with formulas such as `='Per mètode'!C2:C`, or whole columns.
- **The tab names must be exactly these.** comandes adds any data tab the template lacks, but a renamed tab is a new, empty one.
- **Values are written as RAW:**
  - money is in euros, as a number (`12.5` for 12,50 €), so give those columns a currency format (`#,##0.00 €`);
  - times are text in Europe/Madrid time, `2026-12-27 21:05`;
  - percentages are numbers (`10` for 10 %).
- **Rows vary in number.** Charts and formulas should use whole columns (`A2:A`), not fixed ranges.
- Keep the template in the shared drive, or share it with `comandes-sheets@comandes-reports.iam.gserviceaccount.com` (Viewer is enough to copy it).
- Without a template id, comandes makes a blank spreadsheet with the same data tabs.

## The data tabs

| Tab | Columns | One row per |
|---|---|---|
| `Resum` | Concepte · Valor | figure: Esdeveniment, Actualitzat, Definitiu (Sí/No), Unitats venudes, Vendes (€), Cobrat (€), Retornat (€), Net (€), Invitacions (€), Diferència de caixa (€), Pendent de cobrar (€) |
| `Per producte` | Producte · Unitats · Import (€) · Unitats invitades | menu entry |
| `Unitats` | Producte · Venudes · Invitades · Total | menu entry |
| `Per mètode` | Mètode · Cobraments · Cobrat (€) · Retornat (€) · Net (€) | payment method: Mòbil del client, Tap to Pay, Datàfon, Efectiu |
| `Per membre` | Membre · Comandes · Cobrat (€) | member who placed orders or took payments |
| `Per estació` | Estació · Comandes · Unitats · Import (€) | station |
| `Per caixa` | Caixa · Esperat (€) · Comptat (€) · Diferència (€) | cash box. Comptat and Diferència are empty until it's counted; a negative difference is missing cash |
| `Motius` | Tipus · Motiu · Quantitat · Import (€) | reason. Tipus is «Invitació» (Membre, Premi, Invitació, Altres) or «Devolució» (Sense DNI, Comanda cancel·lada, Línia treta, Invitació, Pagat de més, Error, Queixa, Altres) |
| `Invitacions` | Comanda · Producte · Unitats · Valor (€) · Motiu · Nota · Membre · Hora | give-away line |
| `Devolucions` | Comanda · Mètode · Import (€) · Estat · Motiu · Nota · Membre · Aprovat per · Hora | refund. Estat is Pendent, Fet or Fallat |
| `IVA` | IVA (%) · Brut (€) · Base (€) · IVA (€) | VAT rate, of what is due |
| `Sense cobrar` | Comanda · Pendent (€) | order the closing handed over that still owed money |

«Comanda» is the order number to call out, or the order id for orders without one.

## What the totals mean

- **Vendes**: what the menu entries sold, at their prices, without give-aways.
- **Cobrat**: succeeded payments by any method. **Retornat**: succeeded refunds. **Net** = Cobrat − Retornat.
- **Diferència de caixa**: the sum of the counted boxes' differences.
- The sheet isn't an invoice and isn't the accounts (ADR 0008). The per-line CSV (`GET /v1/events/{id}/report.csv`) and the archive in R2 (`exports/events/<id>/`, `archives/events/<id>/log.jsonl`) have every line.
