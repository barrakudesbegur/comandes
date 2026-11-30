// Makes the report template «comandes · plantilla d'informe» as the service account, or lays an existing one out
// again (docs/ops/sheets-template.md):
//   npm run sheets:template -w @comandes/api -- create <shared drive id>
//   npm run sheets:template -w @comandes/api -- update <spreadsheet id>
// The key is the service account's JSON key, .secrets/google-sheets-key.json (gitignored), or the file named in
// GOOGLE_KEY_FILE. The data tabs' names and headers come from src/integrations/sheets/tabs.ts, so they can't drift from
// what the API writes. Each data tab gets its formats; «Resum» also gets the cash table and the charts, which read the
// data tabs' whole columns, to the right of and below the columns the API overwrites. `create` reuses a template of
// the same name in that drive rather than making a second one. `update` clears the charts, conditional formats and
// protections it made, and makes them again.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { Report } from '@comandes/contract';

import {
  createSpreadsheet,
  DRIVE_API,
  GoogleClient,
  parseServiceAccountKey,
  SHEETS_API,
  type SheetTab,
  spreadsheetUrl,
  tabRange,
} from '../src/integrations/sheets/google.ts';
import { buildSheetTabs, SHEET_TABS } from '../src/integrations/sheets/tabs.ts';

export const TEMPLATE_NAME = "comandes · plantilla d'informe";

type GoogleRequest = Record<string, unknown>;

const root = join(import.meta.dirname, '..', '..', '..');

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

// The Pastel tokens (design/theme/tokens.css, light theme) ---------------------------------------------------------

const PASTEL = {
  bg: '#f4efff',
  surface: '#ffffff',
  line: '#e2daf5',
  text: '#2a2140',
  text2: '#5c566d',
  primary: '#5b3fd6',
  onPrimary: '#ffffff',
  count: '#c4306a',
  okStrong: '#1d7a4f',
  ageWarn: '#ffc531',
  warnText: '#a14a00',
  primaryDark: '#9b86ff',
  okBg: '#d6f5e6',
  okText: '#1d6b47',
  badBg: '#ffdcec',
  badText: '#b3261e',
} as const;
const FONT = 'Nunito';

function rgb(hex: string): { readonly red: number; readonly green: number; readonly blue: number } {
  const value = Number.parseInt(hex.slice(1), 16);
  return { red: ((value >> 16) & 255) / 255, green: ((value >> 8) & 255) / 255, blue: (value & 255) / 255 };
}

function colour(hex: string): { readonly rgbColor: ReturnType<typeof rgb> } {
  return { rgbColor: rgb(hex) };
}

// The tabs, as the API writes them -----------------------------------------------------------------------------------

/** The tabs with an empty report: the headers, and «Resum»'s labels with zeros. */
function emptyTabs(): readonly SheetTab[] {
  const report = Report.parse({
    eventId: 'evt_01jfaaaaaaaaaaaaaaaaaaaaaa',
    generatedAt: new Date().toISOString(),
    final: false,
    unitsSold: 0,
    salesByEntry: [],
    byMethod: [],
    byMember: [],
    byStation: [],
    byCashBox: [],
    giveAways: [],
    refunds: [],
    vat: [],
    unpaidAutoClosed: [],
  });
  return buildSheetTabs({ eventName: 'Plantilla', report });
}

type Kind = 'money' | 'count' | 'percent' | 'note' | 'centred' | 'text';

const COUNT_HEADERS = new Set([
  'Unitats',
  'Unitats invitades',
  'Venudes',
  'Invitades',
  'Total',
  'Cobraments',
  'Comandes',
  'Quantitat',
]);

function kindOf(header: string): Kind {
  if (header.endsWith('(€)')) return 'money';
  if (header.endsWith('(%)')) return 'percent';
  if (COUNT_HEADERS.has(header)) return 'count';
  if (header === 'Nota') return 'note';
  if (header === 'Comanda' || header === 'Hora' || header === 'Estat') return 'centred';
  return 'text';
}

const WIDTHS: Record<Kind, number> = { money: 120, count: 110, percent: 90, note: 280, centred: 130, text: 170 };

const MONEY = { type: 'CURRENCY', pattern: '#,##0.00 "€"' };
const INTEGER = { type: 'NUMBER', pattern: '#,##0' };
const PERCENT = { type: 'NUMBER', pattern: '0" %"' };

function cellFormat(kind: Kind): GoogleRequest {
  switch (kind) {
    case 'money':
      return { numberFormat: MONEY, horizontalAlignment: 'RIGHT' };
    case 'count':
      return { numberFormat: INTEGER, horizontalAlignment: 'RIGHT' };
    case 'percent':
      return { numberFormat: PERCENT, horizontalAlignment: 'RIGHT' };
    case 'note':
      return { wrapStrategy: 'WRAP' };
    case 'centred':
      return { horizontalAlignment: 'CENTER' };
    case 'text':
      return {};
  }
}

function headerAlignment(kind: Kind): string {
  if (kind === 'money' || kind === 'count' || kind === 'percent') return 'RIGHT';
  return kind === 'centred' ? 'CENTER' : 'LEFT';
}

// Google ---------------------------------------------------------------------------------------------------------

const SpreadsheetMeta = z.object({
  sheets: z
    .array(
      z.object({
        properties: z.object({ sheetId: z.int(), title: z.string(), index: z.int() }),
        charts: z.array(z.object({ chartId: z.int() })).default([]),
        conditionalFormats: z.array(z.unknown()).default([]),
        protectedRanges: z.array(z.object({ protectedRangeId: z.int() })).default([]),
      }),
    )
    .default([]),
});
type SpreadsheetMeta = z.output<typeof SpreadsheetMeta>;

async function meta(client: GoogleClient, id: string): Promise<SpreadsheetMeta> {
  const fields =
    'sheets(properties(sheetId,title,index),charts(chartId),conditionalFormats,protectedRanges(protectedRangeId))';
  return client.request(
    SpreadsheetMeta,
    'GET',
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}?fields=${encodeURIComponent(fields)}`,
  );
}

async function batchUpdate(client: GoogleClient, id: string, requests: readonly GoogleRequest[]): Promise<void> {
  if (requests.length === 0) return;
  await client.request(z.unknown(), 'POST', `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}:batchUpdate`, {
    requests,
  });
}

const FileList = z.object({ files: z.array(z.object({ id: z.string(), name: z.string() })).default([]) });

async function findTemplate(client: GoogleClient, driveId: string): Promise<string | undefined> {
  const query = `name = '${TEMPLATE_NAME.replaceAll("'", "\\'")}' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false`;
  const params = new URLSearchParams({
    corpora: 'drive',
    driveId,
    includeItemsFromAllDrives: 'true',
    supportsAllDrives: 'true',
    q: query,
    fields: 'files(id,name)',
  });
  const list = await client.request(FileList, 'GET', `${DRIVE_API}/files?${params.toString()}`);
  return list.files[0]?.id;
}

// The structure: properties, the tabs in order, and what an earlier run made, cleared ------------------------------

const DEFAULT_FIRST_TABS = new Set(['Sheet1', 'Full 1', 'Hoja 1', 'Full1']);

function structure(current: SpreadsheetMeta, titles: readonly string[]): GoogleRequest[] {
  const requests: GoogleRequest[] = [
    {
      updateSpreadsheetProperties: {
        properties: {
          title: TEMPLATE_NAME,
          locale: 'ca_ES',
          timeZone: 'Europe/Madrid',
          spreadsheetTheme: {
            primaryFontFamily: FONT,
            themeColors: [
              { colorType: 'TEXT', color: colour(PASTEL.text) },
              { colorType: 'BACKGROUND', color: colour(PASTEL.surface) },
              { colorType: 'ACCENT1', color: colour(PASTEL.primary) },
              { colorType: 'ACCENT2', color: colour(PASTEL.count) },
              { colorType: 'ACCENT3', color: colour(PASTEL.okStrong) },
              { colorType: 'ACCENT4', color: colour(PASTEL.ageWarn) },
              { colorType: 'ACCENT5', color: colour(PASTEL.warnText) },
              { colorType: 'ACCENT6', color: colour(PASTEL.primaryDark) },
              { colorType: 'LINK', color: colour(PASTEL.primary) },
            ],
          },
        },
        fields: 'title,locale,timeZone,spreadsheetTheme',
      },
    },
  ];
  const existing = new Set(current.sheets.map((sheet) => sheet.properties.title));
  const first = current.sheets.find((sheet) => sheet.properties.index === 0);
  const firstTitle = titles[0];
  if (
    firstTitle !== undefined &&
    !existing.has(firstTitle) &&
    first !== undefined &&
    DEFAULT_FIRST_TABS.has(first.properties.title)
  ) {
    requests.push({
      updateSheetProperties: { properties: { sheetId: first.properties.sheetId, title: firstTitle }, fields: 'title' },
    });
    existing.add(firstTitle);
  }
  for (const title of titles) {
    if (!existing.has(title)) requests.push({ addSheet: { properties: { title } } });
  }
  for (const sheet of current.sheets) {
    const sheetId = sheet.properties.sheetId;
    for (const chart of sheet.charts) requests.push({ deleteEmbeddedObject: { objectId: chart.chartId } });
    for (let index = sheet.conditionalFormats.length - 1; index >= 0; index -= 1) {
      requests.push({ deleteConditionalFormatRule: { sheetId, index } });
    }
    for (const range of sheet.protectedRanges) {
      requests.push({ deleteProtectedRange: { protectedRangeId: range.protectedRangeId } });
    }
  }
  return requests;
}

function order(current: SpreadsheetMeta, titles: readonly string[]): GoogleRequest[] {
  return titles.flatMap((title, index) => {
    const sheet = current.sheets.find((candidate) => candidate.properties.title === title);
    return sheet === undefined
      ? []
      : [{ updateSheetProperties: { properties: { sheetId: sheet.properties.sheetId, index }, fields: 'index' } }];
  });
}

// The formats ----------------------------------------------------------------------------------------------------

interface Grid {
  readonly sheetId: number;
  readonly startRowIndex?: number;
  readonly endRowIndex?: number;
  readonly startColumnIndex?: number;
  readonly endColumnIndex?: number;
}

function repeat(range: Grid, format: GoogleRequest): GoogleRequest {
  const fields = Object.keys(format)
    .map((key) => `userEnteredFormat.${key}`)
    .join(',');
  return { repeatCell: { range, cell: { userEnteredFormat: format }, fields } };
}

function width(sheetId: number, column: number, pixels: number): GoogleRequest {
  return {
    updateDimensionProperties: {
      range: { sheetId, dimension: 'COLUMNS', startIndex: column, endIndex: column + 1 },
      properties: { pixelSize: pixels },
      fields: 'pixelSize',
    },
  };
}

function height(sheetId: number, from: number, to: number, pixels: number): GoogleRequest {
  return {
    updateDimensionProperties: {
      range: { sheetId, dimension: 'ROWS', startIndex: from, endIndex: to },
      properties: { pixelSize: pixels },
      fields: 'pixelSize',
    },
  };
}

const HEADER_HEIGHT = 36;

/** The header row: grape, white and bold, as the apps' primary buttons. */
function header(sheetId: number, headers: readonly string[], from = 0): GoogleRequest[] {
  return headers.map((title, index) =>
    repeat(
      { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: from + index, endColumnIndex: from + index + 1 },
      {
        backgroundColorStyle: colour(PASTEL.primary),
        textFormat: { bold: true, fontFamily: FONT, foregroundColorStyle: colour(PASTEL.onPrimary) },
        verticalAlignment: 'MIDDLE',
        horizontalAlignment: headerAlignment(kindOf(title)),
        wrapStrategy: 'WRAP',
        padding: { left: 6, right: 6 },
      },
    ),
  );
}

/** Every other filled row in the Pastel ground colour. */
function zebra(sheetId: number, from: number, to: number): GoogleRequest {
  const letter = String.fromCharCode(65 + from);
  return {
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [{ sheetId, startRowIndex: 1, startColumnIndex: from, endColumnIndex: to }],
        booleanRule: {
          condition: { type: 'CUSTOM_FORMULA', values: [{ userEnteredValue: `=ISEVEN(ROW())*($${letter}2<>"")` }] },
          format: { backgroundColorStyle: colour(PASTEL.bg) },
        },
      },
    },
  };
}

/** A negative difference (missing cash) in red, a positive one in green; added last, so they win over the zebra. */
function differences(range: Grid): GoogleRequest[] {
  return [
    { type: 'NUMBER_LESS', bg: PASTEL.badBg, text: PASTEL.badText },
    { type: 'NUMBER_GREATER', bg: PASTEL.okBg, text: PASTEL.okText },
  ].map((rule) => ({
    addConditionalFormatRule: {
      index: 0,
      rule: {
        ranges: [range],
        booleanRule: {
          condition: { type: rule.type, values: [{ userEnteredValue: '0' }] },
          format: {
            backgroundColorStyle: colour(rule.bg),
            textFormat: { bold: true, foregroundColorStyle: colour(rule.text) },
          },
        },
      },
    },
  }));
}

function protect(range: Grid, description: string): GoogleRequest {
  return { addProtectedRange: { protectedRange: { range, description, warningOnly: true } } };
}

const WRITTEN_BY_COMANDES = 'Ho escriu Comandes: es perd a la propera actualització.';

function dataTabFormats(sheetId: number, tab: SheetTab): GoogleRequest[] {
  const columns = tab.header.length;
  const requests: GoogleRequest[] = [
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: 'gridProperties.frozenRowCount',
      },
    },
    repeat({ sheetId }, { textFormat: { fontFamily: FONT, fontSize: 10 }, verticalAlignment: 'MIDDLE' }),
    ...header(sheetId, tab.header),
    height(sheetId, 0, 1, HEADER_HEIGHT),
    zebra(sheetId, 0, columns),
    protect({ sheetId, startColumnIndex: 0, endColumnIndex: columns }, WRITTEN_BY_COMANDES),
  ];
  tab.header.forEach((title, column) => {
    const kind = kindOf(title);
    requests.push(width(sheetId, column, column === 0 ? 240 : WIDTHS[kind]));
    const format = cellFormat(kind);
    if (Object.keys(format).length > 0) {
      requests.push(
        repeat({ sheetId, startRowIndex: 1, startColumnIndex: column, endColumnIndex: column + 1 }, format),
      );
    }
  });
  if (tab.title === SHEET_TABS.byCashBox) {
    requests.push(...differences({ sheetId, startRowIndex: 1, startColumnIndex: 3, endColumnIndex: 4 }));
  }
  return requests;
}

// «Resum»: the figures (written by the API in A:B), the cash table (D:G) and the charts below ------------------------

const RESUM_COLUMNS = [210, 210, 32, 170, 115, 115, 125];
const RESUM_TOP_ROWS = 17; // the header, the figures and room for 15 cash boxes before the charts
const RESUM_ROW = 26;
const DEFAULT_ROW = 21;
const DEFAULT_COLUMN = 100;
const CHART_GAP = 16;

/** The cell a point (in pixels from the sheet's top left) falls in, and the offset inside it. */
function anchorAt(
  sheetId: number,
  x: number,
  y: number,
): { anchorCell: GoogleRequest; offsetXPixels: number; offsetYPixels: number } {
  let column = 0;
  let left = x;
  while (left >= (RESUM_COLUMNS[column] ?? DEFAULT_COLUMN)) {
    left -= RESUM_COLUMNS[column] ?? DEFAULT_COLUMN;
    column += 1;
  }
  let row = 0;
  let top = y;
  const rowHeight = (index: number): number =>
    index === 0 ? HEADER_HEIGHT : index < RESUM_TOP_ROWS ? RESUM_ROW : DEFAULT_ROW;
  while (top >= rowHeight(row)) {
    top -= rowHeight(row);
    row += 1;
  }
  return { anchorCell: { sheetId, rowIndex: row, columnIndex: column }, offsetXPixels: left, offsetYPixels: top };
}

function column(sheetId: number, index: number, fromRow = 0): GoogleRequest {
  return {
    sourceRange: { sources: [{ sheetId, startRowIndex: fromRow, startColumnIndex: index, endColumnIndex: index + 1 }] },
  };
}

const TITLE_FORMAT = { fontFamily: FONT, fontSize: 13, bold: true, foregroundColorStyle: colour(PASTEL.text) };

function chart(
  resumId: number,
  title: string,
  spec: GoogleRequest,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): GoogleRequest {
  return {
    addChart: {
      chart: {
        spec: {
          title,
          titleTextFormat: TITLE_FORMAT,
          titleTextPosition: { horizontalAlignment: 'LEFT' },
          fontName: FONT,
          backgroundColorStyle: colour(PASTEL.surface),
          hiddenDimensionStrategy: 'SKIP_HIDDEN_ROWS_AND_COLUMNS',
          ...spec,
        },
        position: {
          overlayPosition: { ...anchorAt(resumId, box.x, box.y), widthPixels: box.width, heightPixels: box.height },
        },
        border: { colorStyle: colour(PASTEL.line) },
      },
    },
  };
}

function bars(
  type: 'BAR' | 'COLUMN',
  sheetId: number,
  domain: number,
  series: readonly { readonly column: number; readonly accent: `ACCENT${1 | 2 | 3 | 4 | 5 | 6}` }[],
  valueAxis: string,
): GoogleRequest {
  const stacked = series.length > 1;
  return {
    basicChart: {
      chartType: type,
      legendPosition: stacked ? 'BOTTOM_LEGEND' : 'NO_LEGEND',
      headerCount: 1,
      ...(stacked ? { stackedType: 'STACKED' } : {}),
      axis: [{ position: type === 'BAR' ? 'BOTTOM_AXIS' : 'LEFT_AXIS', title: valueAxis }],
      domains: [{ domain: column(sheetId, domain) }],
      series: series.map((item) => ({
        series: column(sheetId, item.column),
        targetAxis: type === 'BAR' ? 'BOTTOM_AXIS' : 'LEFT_AXIS',
        // The theme's accents are the Pastel colours (`structure`); Sheets draws series in them.
        colorStyle: { themeColor: item.accent },
        ...(stacked ? {} : { dataLabel: { type: 'DATA', placement: 'OUTSIDE_END' } }),
      })),
    },
  };
}

function resumLayout(
  ids: ReadonlyMap<string, number>,
  summary: SheetTab,
  cashHeader: readonly string[],
): GoogleRequest[] {
  const resum = ids.get(SHEET_TABS.summary);
  const byEntry = ids.get(SHEET_TABS.byEntry);
  const byMethod = ids.get(SHEET_TABS.byMethod);
  const byStation = ids.get(SHEET_TABS.byStation);
  const units = ids.get(SHEET_TABS.units);
  if (
    resum === undefined ||
    byEntry === undefined ||
    byMethod === undefined ||
    byStation === undefined ||
    units === undefined
  ) {
    throw new Error('A data tab is missing after the structure step');
  }
  const figures = summary.rows.length;
  const rowOf = (label: string): number => {
    const index = summary.rows.findIndex((row) => row[0] === label);
    if (index < 0) throw new Error(`«Resum» has no «${label}» row any more: update this script`);
    return index + 1;
  };
  const requests: GoogleRequest[] = [
    {
      updateSheetProperties: {
        properties: {
          sheetId: resum,
          gridProperties: { frozenRowCount: 1, hideGridlines: true },
          tabColorStyle: colour(PASTEL.primary),
        },
        fields: 'gridProperties.frozenRowCount,gridProperties.hideGridlines,tabColorStyle',
      },
    },
    repeat({ sheetId: resum }, { textFormat: { fontFamily: FONT, fontSize: 10 }, verticalAlignment: 'MIDDLE' }),
    ...RESUM_COLUMNS.map((pixels, index) => width(resum, index, pixels)),
    height(resum, 0, 1, HEADER_HEIGHT),
    height(resum, 1, RESUM_TOP_ROWS, RESUM_ROW),
    ...header(resum, summary.header),
    ...header(resum, cashHeader, 3),
    // The figures: labels in the secondary text colour, values bold and right-aligned, the event's name on the left.
    repeat(
      { sheetId: resum, startRowIndex: 1, endRowIndex: figures + 1, startColumnIndex: 0, endColumnIndex: 1 },
      { textFormat: { fontFamily: FONT, foregroundColorStyle: colour(PASTEL.text2) }, padding: { left: 6 } },
    ),
    repeat(
      { sheetId: resum, startRowIndex: 1, endRowIndex: figures + 1, startColumnIndex: 1, endColumnIndex: 2 },
      { textFormat: { fontFamily: FONT, bold: true }, horizontalAlignment: 'RIGHT', padding: { right: 6 } },
    ),
    repeat(
      { sheetId: resum, startRowIndex: 1, endRowIndex: 2, startColumnIndex: 1, endColumnIndex: 2 },
      { textFormat: { fontFamily: FONT, bold: true, fontSize: 12 }, horizontalAlignment: 'LEFT' },
    ),
    repeat(
      {
        sheetId: resum,
        startRowIndex: rowOf('Unitats venudes'),
        endRowIndex: rowOf('Unitats venudes') + 1,
        startColumnIndex: 1,
        endColumnIndex: 2,
      },
      { numberFormat: INTEGER },
    ),
    ...summary.rows.flatMap((row, index) =>
      typeof row[0] === 'string' && row[0].endsWith('(€)')
        ? [
            repeat(
              {
                sheetId: resum,
                startRowIndex: index + 1,
                endRowIndex: index + 2,
                startColumnIndex: 1,
                endColumnIndex: 2,
              },
              { numberFormat: MONEY },
            ),
          ]
        : [],
    ),
    // The cash table: the boxes from «Per caixa».
    repeat({ sheetId: resum, startRowIndex: 1, startColumnIndex: 3, endColumnIndex: 4 }, { padding: { left: 6 } }),
    repeat(
      { sheetId: resum, startRowIndex: 1, startColumnIndex: 4, endColumnIndex: 7 },
      { numberFormat: MONEY, horizontalAlignment: 'RIGHT', padding: { right: 6 } },
    ),
    zebra(resum, 0, 2),
    zebra(resum, 3, 7),
    ...differences({ sheetId: resum, startRowIndex: 1, startColumnIndex: 6, endColumnIndex: 7 }),
    ...differences({
      sheetId: resum,
      startRowIndex: rowOf('Diferència de caixa (€)'),
      endRowIndex: rowOf('Diferència de caixa (€)') + 1,
      startColumnIndex: 1,
      endColumnIndex: 2,
    }),
    protect({ sheetId: resum, startColumnIndex: 0, endColumnIndex: 2 }, WRITTEN_BY_COMANDES),
    protect(
      { sheetId: resum, startColumnIndex: 3, endColumnIndex: 7 },
      'La taula de caixes es calcula sola a partir de «Per caixa».',
    ),
  ];

  const top = HEADER_HEIGHT + (RESUM_TOP_ROWS - 1) * RESUM_ROW + CHART_GAP;
  const total = RESUM_COLUMNS.reduce((sum, pixels) => sum + pixels, 0);
  const half = Math.floor((total - CHART_GAP) / 2);
  const tall = 400;
  const short = 340;
  requests.push(
    chart(resum, 'Vendes per producte', bars('BAR', byEntry, 0, [{ column: 2, accent: 'ACCENT1' }], 'Import (€)'), {
      x: 0,
      y: top,
      width: half,
      height: tall,
    }),
    chart(
      resum,
      'Cobrat per mètode',
      {
        pieChart: {
          legendPosition: 'RIGHT_LEGEND',
          domain: column(byMethod, 0, 1),
          series: column(byMethod, 2, 1),
          pieHole: 0.55,
        },
      },
      { x: half + CHART_GAP, y: top, width: half, height: tall },
    ),
    chart(resum, 'Vendes per estació', bars('COLUMN', byStation, 0, [{ column: 3, accent: 'ACCENT2' }], 'Import (€)'), {
      x: 0,
      y: top + tall + CHART_GAP,
      width: half,
      height: short,
    }),
    chart(
      resum,
      'Unitats per producte',
      bars(
        'BAR',
        units,
        0,
        [
          { column: 1, accent: 'ACCENT1' },
          { column: 2, accent: 'ACCENT4' },
        ],
        'Unitats',
      ),
      { x: half + CHART_GAP, y: top + tall + CHART_GAP, width: half, height: short },
    ),
  );
  return requests;
}

// The run --------------------------------------------------------------------------------------------------------

async function layOut(client: GoogleClient, id: string): Promise<void> {
  const tabs = emptyTabs();
  const titles = tabs.map((tab) => tab.title);
  await batchUpdate(client, id, structure(await meta(client, id), titles));
  const current = await meta(client, id);
  await batchUpdate(client, id, order(current, titles));
  const ids = new Map(current.sheets.map((sheet) => [sheet.properties.title, sheet.properties.sheetId]));

  const summary = tabs.find((tab) => tab.title === SHEET_TABS.summary);
  const cash = tabs.find((tab) => tab.title === SHEET_TABS.byCashBox);
  if (summary === undefined || cash === undefined) throw new Error('tabs.ts has no «Resum» or «Per caixa»');
  const cashHeader = cash.header;
  const cashColumns = `'${SHEET_TABS.byCashBox.replaceAll("'", "''")}'`;

  // The values: what the API would write for an empty event, and the cash table's formula (USER_ENTERED, so it's one).
  // Formulas are parsed in the sheet's locale (ca_ES: `;` between arguments), so the ones here take a single argument.
  const base = `${SHEETS_API}/spreadsheets/${encodeURIComponent(id)}`;
  await client.request(z.unknown(), 'POST', `${base}/values:batchClear`, {
    ranges: [tabRange(SHEET_TABS.summary, 'D:G'), ...tabs.map((tab) => tabRange(tab.title, 'A:Z'))],
  });
  await client.request(z.unknown(), 'POST', `${base}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: tabs.map((tab) => ({
      range: tabRange(tab.title, 'A1'),
      majorDimension: 'ROWS',
      values: [tab.header, ...tab.rows],
    })),
  });
  await client.request(z.unknown(), 'POST', `${base}/values:batchUpdate`, {
    valueInputOption: 'USER_ENTERED',
    data: [
      {
        range: tabRange(SHEET_TABS.summary, 'D1'),
        majorDimension: 'ROWS',
        values: [cashHeader, [`=ARRAYFORMULA(${cashColumns}!A2:D)`]],
      },
    ],
  });

  const formats: GoogleRequest[] = [];
  for (const tab of tabs) {
    const sheetId = ids.get(tab.title);
    if (sheetId === undefined) throw new Error(`No tab «${tab.title}» after the structure step`);
    if (tab.title !== SHEET_TABS.summary) formats.push(...dataTabFormats(sheetId, tab));
  }
  formats.push(...resumLayout(ids, summary, cashHeader));
  await batchUpdate(client, id, formats);
}

async function main(): Promise<void> {
  const [mode, target] = process.argv.slice(2);
  if ((mode !== 'create' && mode !== 'update') || target === undefined) {
    process.stderr.write('Usage: node scripts/sheets-template.ts create <shared drive id> | update <spreadsheet id>\n');
    process.exit(2);
  }
  const keyFile = process.env['GOOGLE_KEY_FILE'] ?? join(root, '.secrets', 'google-sheets-key.json');
  const key = parseServiceAccountKey(readFileSync(keyFile, 'utf8'));
  if (key === undefined) throw new Error(`${keyFile} is not a service account key`);
  const client = new GoogleClient(key);

  let id = target;
  if (mode === 'create') {
    const found = await findTemplate(client, target);
    if (found === undefined) {
      id = await createSpreadsheet(client, TEMPLATE_NAME, target);
      say(`Made «${TEMPLATE_NAME}».`);
    } else {
      id = found;
      say(`«${TEMPLATE_NAME}» is already in the drive: laying it out again.`);
    }
  }
  await layOut(client, id);
  say(`Template id: ${id}`);
  say(spreadsheetUrl(id));
}

await main();
