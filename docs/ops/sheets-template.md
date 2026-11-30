# The Sheets template

What the event report's Google Sheet template must contain. The template's id goes in `GOOGLE_SHEETS_TEMPLATE_ID` (secrets.md). For each event, Comandes copies it into the shared drive as «Comandes · <event name>», and then overwrites its **data tabs**:
- every 5 minutes while the event is open, if something changed;
- once at close, and again a minute after any later change (cash counts, refunds, attached payments);
- whenever a manager presses «Actualitza el full» (`POST /v1/events/{id}/sheet/sync`).

The code is `apps/api/src/integrations/sheets/` (`tabs.ts` builds the rows).

## The template that exists

| What | Value |
|---|---|
| Name | «comandes · plantilla d'informe» |
| Id | `1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg` (`https://docs.google.com/spreadsheets/d/1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg/edit`) |
| Where | the root of the shared drive `0ALn5Zkat2uZEUk9PVA`, owned by the drive |
| Made | 30 Nov 2026, by the service account, with `apps/api/scripts/sheets-template.ts` |
| Used by | staging (`GOOGLE_SHEETS_TEMPLATE_ID`, set 30 Nov); production will use the same one |

The ids aren't secrets. Only members of the shared drive can open it; the personal Google account `gcloud` uses isn't one.

**Make it, or lay it out again**, as the service account (the key in `.secrets/google-sheets-key.json`, secrets.md):
```sh
npm run sheets:template -w @comandes/api -- create 0ALn5Zkat2uZEUk9PVA   # makes it, or reuses one of the same name there
npm run sheets:template -w @comandes/api -- update 1_EkaJD9___wSo-ZU3NaaKzSZdeK_CGiiG4TTmCVg9eg
```
The script takes the tab names and headers from `tabs.ts`, so they always match what the API writes. Run `update` after changing `tabs.ts`: it rewrites the headers and formats, and makes the charts, conditional formats and protections again. It changes only the template: events that already have their copy keep theirs.

**What's in it:**
- **Every data tab:** the header row frozen, grape with white bold text (the Pastel tokens); `#,##0.00 "€"` on the `(€)` columns, `#,##0` on counts, `0" %"` on `IVA (%)`; column widths; every other filled row in the lilac ground; and a warning-only protection on the columns Comandes writes («Ho escriu Comandes: es perd a la propera actualització.»). On `Per caixa`, a negative difference is red and a positive one green.
- **`Resum`**, the readable page, with no gridlines:
  - A:B, the figures, written by the API. Per row: the event's name bold, money in €, the cash difference red or green.
  - D:G, the cash differences table: `=ARRAYFORMULA('Per caixa'!A2:D)` under the same headers, with the same colours. Room for 15 boxes before the charts.
  - Four charts below, reading whole columns of the data tabs: «Vendes per producte» (`Per producte` A and C), «Cobrat per mètode» (a donut, `Per mètode` A and C), «Vendes per estació» (`Per estació` A and D) and «Unitats per producte» (stacked, `Unitats` A, B and C).
- **The spreadsheet:** locale `ca_ES`, time zone Europe/Madrid, and a theme with the Nunito font and the Pastel colours as its accents (the charts use them).
- Formulas are read in the sheet's locale, so in `ca_ES` arguments are separated by `;`. The script's formulas take one argument each, so the question never comes up.

## Checking it on staging

Staging has no dev login, so a member's «Actualitza el full» can't be pressed from a script. The seed token can do the same:
```sh
curl -sS -X POST -H "comandes-seed-token: $(cat .secrets/seed-staging-token)" \
  https://comandes-staging.barrakudesbegur.org/v1/internal/events/<event id>/sheet/sync
```
It runs the manager's sync as the Worker and answers `{ sheetUrl, syncedAt }`. Like the seed, it's a 404 without the token, and production never has one. On 30 Nov it made «comandes · Quina Musical (prova)» (`1ltlpbh5gVPpgmMbAlLOaNAWGHNJ3_rNaVeVCP9RH1Vs`) in the shared drive, with every tab written. That event had no orders yet, so its figures were zeros. A throwaway copy of the template filled with sample figures (then trashed) showed the four charts and the cash colours as intended.

## Rules for the template

- **Data tabs are written by comandes.** Each sync clears columns A to the tab's last column below, then writes row 1 (the header) and the data from row 2. Don't type in those columns; anything there is lost at the next sync.
- **Columns to the right of a data tab's own are kept.** So are other tabs, and charts, which float over the cells. Put the charts, totals and formatted views there (the template's are on `Resum`, right of and below A:B), reading the data tabs with formulas such as `='Per mètode'!C2:C`, or whole columns.
- **The tab names must be exactly these.** Comandes adds any data tab the template lacks, but a renamed tab is a new, empty one.
- **Values are written as RAW:**
  - money is in euros, as a number (`12.5` for 12,50 €), so give those columns a currency format (`#,##0.00 €`);
  - times are text in Europe/Madrid time, `2026-12-27 21:05`;
  - percentages are numbers (`10` for 10 %).
- **Rows vary in number.** Charts and formulas should use whole columns (`A2:A`), not fixed ranges.
- Keep the template in the shared drive, or share it with `comandes-sheets@comandes-reports.iam.gserviceaccount.com` (Viewer is enough to copy it).
- Without a template id, Comandes makes a blank spreadsheet with the same data tabs.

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
| `Motius` | Tipus · Motiu · Quantitat · Import (€) | reason. Tipus is «Invitació» (Col·laborador, Membre, Client, Altres, and the earlier Premi, Cortesia) or «Devolució» (Sense DNI, Comanda cancel·lada, Línia treta, Invitació, Pagat de més, Error, Queixa, Altres) |
| `Invitacions` | Comanda · Producte · Unitats · Valor (€) · Motiu · Nota · Membre · Hora · A qui | give-away line. «Membre» gave it; «A qui» is the collaborator, or the member whose drink it was |
| `Col·laboradors` | Col·laborador · Tipus · Unitats · Valor (€) · Previstes · Queden | collaborator (DJ, Grup, Muntatge, Ajuntament, Altres). «Previstes» is the allowance; «Queden» goes negative past it |
| `Devolucions` | Comanda · Mètode · Import (€) · Estat · Motiu · Nota · Membre · Aprovat per · Hora | refund. Estat is Pendent, Fet or Fallat |
| `IVA` | IVA (%) · Brut (€) · Base (€) · IVA (€) | VAT rate, of what is due |
| `Sense cobrar` | Comanda · Pendent (€) | order the closing handed over that still owed money |

«Comanda» is the order number to call out, or the order id for orders without one.

## What the totals mean

- **Vendes**: what the menu entries sold, at their prices, without give-aways.
- **Cobrat**: succeeded payments by any method. **Retornat**: succeeded refunds. **Net** = Cobrat − Retornat.
- **Diferència de caixa**: the sum of the counted boxes' differences.
- The sheet isn't an invoice and isn't the accounts (ADR 0008). The per-line CSV (`GET /v1/events/{id}/report.csv`) and the archive in R2 (`exports/events/<id>/`, `archives/events/<id>/log.jsonl`) have every line.
