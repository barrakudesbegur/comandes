import { env } from 'cloudflare:workers';
import { exportPKCS8, generateKeyPair, jwtVerify } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { Report } from '@comandes/contract';

import { archiveKeys } from '../src/integrations/reports/archive.ts';
import { ReportRows, reportCsv } from '../src/integrations/reports/rows.ts';
import { forgetGoogleTokens, GOOGLE_TOKEN_URL } from '../src/integrations/sheets/google.ts';
import { readSheetMeta, syncSheetNow } from '../src/integrations/sheets/sync.ts';
import { buildSheetTabs, SHEET_TABS } from '../src/integrations/sheets/tabs.ts';
import { REFRESH_MS, runSheetRefresh, sheetNextAt } from '../src/integrations/sheets/task.ts';
import { call, expectStatus, field, text, unique } from './helpers.ts';
import { type Captured, inRoom, stubFetch } from './integrations-host.ts';
import { line, memberOrder, openNight, pay, PICKUP } from './order-fixtures.ts';

/**
 * Google Sheets and the report's other outputs: the tabs built from a report, the per-line CSV, a sync against a
 * stubbed Google (service-account JWT, copying the template, adding missing tabs, overwriting the data), the
 * 5-minute refresh and the final report at close (R2 archive).
 */

afterEach(() => {
  vi.restoreAllMocks();
  forgetGoogleTokens();
});

const MEMBER = 'mem_01jfaaaaaaaaaaaaaaaaaaaaaa';

const sampleReport = Report.parse({
  eventId: 'evt_01jfaaaaaaaaaaaaaaaaaaaaaa',
  generatedAt: '2026-12-27T21:05:00.000Z',
  final: false,
  unitsSold: 9,
  salesByEntry: [
    {
      menuEntryId: 'ent_01jfaaaaaaaaaaaaaaaaaaaaaa',
      name: 'Cervesa',
      quantity: 6,
      grossCents: 1800,
      giveAwayQuantity: 1,
    },
    { menuEntryId: 'ent_01jfbbbbbbbbbbbbbbbbbbbbbb', name: 'Aigua', quantity: 3, grossCents: 450, giveAwayQuantity: 0 },
  ],
  byMethod: [
    { method: 'cash', count: 2, paymentsCents: 1500, refundsCents: 300 },
    { method: 'tapToPay', count: 1, paymentsCents: 750, refundsCents: 0 },
  ],
  byMember: [{ memberId: MEMBER, name: 'Marta Puig', orders: 3, paymentsCents: 2250 }],
  byStation: [{ stationId: 'sta_01jfaaaaaaaaaaaaaaaaaaaaaa', name: 'Barra', orders: 3, units: 9, grossCents: 2250 }],
  byCashBox: [
    {
      cashBoxId: 'box_01jfaaaaaaaaaaaaaaaaaaaaaa',
      label: 'Barra',
      expectedCents: 6200,
      countedCents: 6150,
      differenceCents: -50,
    },
    { cashBoxId: 'box_01jfbbbbbbbbbbbbbbbbbbbbbb', label: 'Marta', expectedCents: 0 },
  ],
  giveAways: [{ reason: 'member', quantity: 1, valueCents: 300 }],
  refunds: [{ reason: 'idCheckFailed', count: 1, amountCents: 300 }],
  vat: [{ vatRate: 10, grossCents: 1950, baseCents: 1773, vatCents: 177 }],
  unpaidAutoClosed: [{ orderId: 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa', number: 7, balanceCents: 150 }],
});

const sampleRows = ReportRows.parse({
  lines: [
    {
      orderId: 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa',
      orderNumber: 7,
      channel: 'member',
      orderStatus: 'handedOver',
      placedAt: '2026-12-27T20:00:00.000Z',
      handedOverAt: '2026-12-27T20:10:00.000Z',
      autoClosed: false,
      lineId: 'lin_01jfaaaaaaaaaaaaaaaaaaaaaa',
      kind: 'menuEntry',
      name: 'Cervesa',
      variant: 'Canya',
      options: [],
      quantity: 1,
      unitPriceCents: 300,
      totalCents: 300,
      vatRate: 10,
      stationName: 'Barra',
      giveAway: { reason: 'member', memberId: MEMBER },
      refundedCents: 0,
      paymentMethods: ['cash', 'cash'],
    },
    {
      orderId: 'ord_01jfbbbbbbbbbbbbbbbbbbbbbb',
      channel: 'member',
      orderStatus: 'handedOver',
      placedAt: '2026-12-27T20:05:00.000Z',
      autoClosed: true,
      lineId: 'lin_01jfbbbbbbbbbbbbbbbbbbbbbb',
      kind: 'customAmount',
      name: '=HYPERLINK("x");"cosa"\nnova',
      options: ['Gel', 'Llimona'],
      quantity: 2,
      unitPriceCents: -50,
      totalCents: -100,
      vatRate: 21,
      refundedCents: 0,
      paymentMethods: [],
    },
  ],
  refunds: [
    {
      refundId: 'ref_01jfaaaaaaaaaaaaaaaaaaaaaa',
      orderId: 'ord_01jfaaaaaaaaaaaaaaaaaaaaaa',
      orderNumber: 7,
      paymentId: 'pay_01jfaaaaaaaaaaaaaaaaaaaaaa',
      method: 'cash',
      route: 'cashBox',
      amountCents: 300,
      status: 'succeeded',
      reason: 'idCheckFailed',
      memberId: MEMBER,
      createdAt: '2026-12-27T20:30:00.000Z',
    },
  ],
});

describe('the sheet’s tabs', () => {
  it('are the report, in euros, with Catalan headers and the people named', () => {
    const tabs = buildSheetTabs({
      eventName: 'Quina Musical 2026',
      report: sampleReport,
      rows: sampleRows,
      memberNames: new Map([[MEMBER, 'Marta Puig']]),
    });
    expect(tabs.map((tab) => tab.title)).toEqual(Object.values(SHEET_TABS));
    const byTitle = new Map(tabs.map((tab) => [tab.title, tab]));
    expect(byTitle.get('Resum')?.rows).toEqual([
      ['Esdeveniment', 'Quina Musical 2026'],
      ['Actualitzat', '2026-12-27 22:05'],
      ['Definitiu', 'No'],
      ['Unitats venudes', 9],
      ['Vendes (€)', 22.5],
      ['Cobrat (€)', 22.5],
      ['Retornat (€)', 3],
      ['Net (€)', 19.5],
      ['Invitacions (€)', 3],
      ['Diferència de caixa (€)', -0.5],
      ['Pendent de cobrar (€)', 1.5],
    ]);
    expect(byTitle.get('Per mètode')).toEqual({
      title: 'Per mètode',
      header: ['Mètode', 'Cobraments', 'Cobrat (€)', 'Retornat (€)', 'Net (€)'],
      rows: [
        ['Efectiu', 2, 15, 3, 12],
        ['Tap to Pay', 1, 7.5, 0, 7.5],
      ],
    });
    expect(byTitle.get('Per caixa')?.rows).toEqual([
      ['Barra', 62, 61.5, -0.5],
      ['Marta', 0, '', ''],
    ]);
    expect(byTitle.get('Unitats')?.rows).toEqual([
      ['Cervesa', 6, 1, 7],
      ['Aigua', 3, 0, 3],
    ]);
    expect(byTitle.get('Motius')?.rows).toEqual([
      ['Invitació', 'Membre', 1, 3],
      ['Devolució', 'Sense DNI', 1, 3],
    ]);
    expect(byTitle.get('Invitacions')?.rows).toEqual([
      ['7', 'Cervesa · Canya', 1, 3, 'Membre', '', 'Marta Puig', '2026-12-27 21:00', ''],
    ]);
    expect(byTitle.get('Devolucions')?.rows).toEqual([
      ['7', 'Efectiu', 3, 'Fet', 'Sense DNI', '', 'Marta Puig', '', '2026-12-27 21:30'],
    ]);
    expect(byTitle.get('Sense cobrar')?.rows).toEqual([['7', 1.5]]);
  });
});

describe('the per-line CSV', () => {
  it('opens right in a Catalan Excel, and never runs a formula', () => {
    const csv = reportCsv(sampleRows);
    expect(csv.startsWith('﻿Comanda;Número;Canal;')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines).toHaveLength(4);
    expect(lines[3]).toBe('');
    expect(lines[1]).toBe(
      'ord_01jfaaaaaaaaaaaaaaaaaaaaaa;7;Membre;Lliurada;2026-12-27T20:00:00.000Z;2026-12-27T20:10:00.000Z;No;' +
        // The last column is the price label (ADR 0013): this line had none.
        'lin_01jfaaaaaaaaaaaaaaaaaaaaaa;Producte;Cervesa;Canya;;1;3,00;3,00;10;Barra;Membre;;;;0,00;Efectiu;',
    );
    // A typed name that looks like a formula is text, quoted because of its separator, quote and line break; a
    // negative amount stays a number.
    expect(csv).toContain(`;Import lliure;"'=HYPERLINK(""x"");""cosa""\nnova";;Gel, Llimona;2;-0,50;-1,00;21;`);
  });
});

async function googleKey() {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const email = `${unique('sheets')}@comandes-reports.iam.gserviceaccount.com`;
  return {
    publicKey,
    email,
    json: JSON.stringify({
      type: 'service_account',
      client_email: email,
      private_key: await exportPKCS8(privateKey),
      private_key_id: 'key-1',
      token_uri: GOOGLE_TOKEN_URL,
    }),
  };
}

/** A fake Google: the token endpoint, Drive's copy and create, and the Sheets calls the sync makes. */
function fakeGoogle(existingTabs: readonly string[]) {
  return stubFetch('https://', (request: Captured) => {
    const url = new URL(request.url);
    if (request.url === GOOGLE_TOKEN_URL) {
      return Response.json({ access_token: 'ya29.test-token', expires_in: 3599, token_type: 'Bearer' });
    }
    if (url.host === 'www.googleapis.com') return Response.json({ id: 'sheet-copy-1' });
    if (url.host === 'sheets.googleapis.com' && request.method === 'GET') {
      return Response.json({ sheets: existingTabs.map((title) => ({ properties: { title } })) });
    }
    return Response.json({});
  });
}

describe('syncing the Google Sheet', () => {
  it('signs in as the service account, copies the template once, adds missing tabs and overwrites the data', async () => {
    const night = await openNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    expectStatus(placed, 201);
    expectStatus(
      await pay(night.owner, night.eventId, text(placed.body, 'order', 'id'), { method: 'cash', amountCents: 300 }),
      201,
    );
    const key = await googleKey();
    const captured = fakeGoogle(['Resum', 'Gràfics']);
    const google = { serviceAccountKey: key.json, sharedDriveId: 'drive-1', templateId: 'template-1' };

    const result = await inRoom(night.eventId, (host) => syncSheetNow(host, Date.now()), { google });
    expect(result.sheetUrl).toBe('https://docs.google.com/spreadsheets/d/sheet-copy-1/edit');

    const token = captured.find((request) => request.url === GOOGLE_TOKEN_URL);
    const form = new URLSearchParams(token?.body ?? '');
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const jwt = await jwtVerify(form.get('assertion') ?? '', key.publicKey, {
      audience: GOOGLE_TOKEN_URL,
      issuer: key.email,
    });
    expect(jwt.payload['scope']).toBe(
      'https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/spreadsheets',
    );
    expect(jwt.protectedHeader).toMatchObject({ alg: 'RS256', kid: 'key-1' });

    const calls = captured.filter((request) => request.url !== GOOGLE_TOKEN_URL);
    expect(calls.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      'POST /drive/v3/files/template-1/copy',
      'GET /v4/spreadsheets/sheet-copy-1',
      'POST /v4/spreadsheets/sheet-copy-1:batchUpdate',
      'POST /v4/spreadsheets/sheet-copy-1/values:batchClear',
      'POST /v4/spreadsheets/sheet-copy-1/values:batchUpdate',
    ]);
    expect(calls.every((request) => request.headers.get('authorization') === 'Bearer ya29.test-token')).toBe(true);
    expect(new URL(calls[0]?.url ?? '').searchParams.get('supportsAllDrives')).toBe('true');
    expect(JSON.parse(calls[0]?.body ?? '{}')).toEqual({ name: 'Comandes · Quina de prova', parents: ['drive-1'] });
    const added = z
      .object({ requests: z.array(z.object({ addSheet: z.object({ properties: z.object({ title: z.string() }) }) })) })
      .parse(JSON.parse(calls[2]?.body ?? '{}'));
    expect(added.requests.map((request) => request.addSheet.properties.title)).toEqual(
      Object.values(SHEET_TABS).filter((title) => title !== 'Resum'),
    );
    const cleared: unknown = JSON.parse(calls[3]?.body ?? '{}');
    expect(z.object({ ranges: z.array(z.string()) }).parse(cleared).ranges).toContain("'Per mètode'!A:E");
    const update = z
      .object({
        valueInputOption: z.literal('RAW'),
        data: z.array(z.object({ range: z.string(), values: z.array(z.array(z.union([z.string(), z.number()]))) })),
      })
      .parse(JSON.parse(calls[4]?.body ?? '{}'));
    const byMethod = update.data.find((tab) => tab.range === "'Per mètode'!A1");
    expect(byMethod?.values).toContainEqual(['Efectiu', 1, 3, 0, 3]);

    // The link is on the event: in D1, and in the room's copy of it.
    const row = await env.DB.prepare('SELECT sheet_url FROM events WHERE id = ?').bind(night.eventId).first();
    expect(row?.['sheet_url']).toBe(result.sheetUrl);
    expect(await inRoom(night.eventId, (host) => Promise.resolve(host.room.event.sheetUrl))).toBe(result.sheetUrl);

    // The next sync reuses the copy and the token: no new copy, no new sign-in.
    const before = captured.length;
    await inRoom(night.eventId, (host) => syncSheetNow(host, Date.now()), { google });
    const next = captured.slice(before);
    expect(next.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      'GET /v4/spreadsheets/sheet-copy-1',
      'POST /v4/spreadsheets/sheet-copy-1:batchUpdate',
      'POST /v4/spreadsheets/sheet-copy-1/values:batchClear',
      'POST /v4/spreadsheets/sheet-copy-1/values:batchUpdate',
    ]);
  });

  it('makes a blank spreadsheet in the shared drive while there is no template', async () => {
    const night = await openNight();
    const key = await googleKey();
    const captured = fakeGoogle([]);
    await inRoom(night.eventId, (host) => syncSheetNow(host, Date.now()), {
      google: { serviceAccountKey: key.json, sharedDriveId: 'drive-1' },
    });
    const create = captured.find((request) => new URL(request.url).pathname === '/drive/v3/files');
    expect(JSON.parse(create?.body ?? '{}')).toEqual({
      name: 'Comandes · Quina de prova',
      mimeType: 'application/vnd.google-apps.spreadsheet',
      parents: ['drive-1'],
    });
  });

  it('refreshes every 5 minutes while open and something changed', async () => {
    const night = await openNight();
    const key = await googleKey();
    fakeGoogle(Object.values(SHEET_TABS));
    const google = { serviceAccountKey: key.json, sharedDriveId: 'drive-1', templateId: 'template-1' };
    await inRoom(
      night.eventId,
      async (host) => {
        const now = Date.now();
        expect(sheetNextAt(host, now)).toBeLessThanOrEqual(now);
        await runSheetRefresh(host, now);
        const meta = readSheetMeta(host.room);
        expect(meta.lastSyncAt).toBe(now);
        expect(sheetNextAt(host, now)).toBeUndefined();
        host.sql.exec(
          'UPDATE meta SET value = ? WHERE key = ?',
          JSON.stringify({ ...meta, lastSyncSeq: 0 }),
          'integrations.sheet',
        );
        const fresh = await import('../src/integrations/sheets/task.ts');
        fresh.forgetSheet(host.room);
        expect(sheetNextAt(host, now)).toBe(now + REFRESH_MS);
      },
      { google },
    );
  });

  it('is featureDisabled without the Google secrets; the CSV still downloads', async () => {
    const night = await openNight();
    const sync = await call(`/events/${night.eventId}/sheet/sync`, { method: 'POST', headers: night.owner.auth });
    expect(sync.status).toBe(503);
    expect(field(sync.body, 'code')).toBe('featureDisabled');
    expect(field(sync.body, 'feature')).toBe('sheets');
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.aigua, 2)], handover: PICKUP });
    expectStatus(placed, 201);
    const csv = await call(`/events/${night.eventId}/report.csv`, { headers: night.owner.auth });
    expectStatus(csv, 200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(typeof csv.body === 'string' ? csv.body : '').toContain(';Producte;Aigua;;;2;1,50;3,00;10;Barra;');
  });
});

describe('the internal sync, for checking staging', () => {
  const SEED_TOKEN = 'test-seed-token-0123456789abcdef0123'; // vitest.config.ts

  it('needs the seed token, and runs the manager’s sync as the Worker', async () => {
    const night = await openNight();
    const path = `/internal/events/${night.eventId}/sheet/sync`;
    expectStatus(await call(path, { method: 'POST' }), 404);
    expectStatus(await call(path, { method: 'POST', headers: { 'comandes-seed-token': 'wrong' } }), 404);
    // A member's session isn't the token.
    expectStatus(await call(path, { method: 'POST', headers: night.owner.auth }), 404);
    const unknown = await call('/internal/events/evt_01jfzzzzzzzzzzzzzzzzzzzzzz/sheet/sync', {
      method: 'POST',
      headers: { 'comandes-seed-token': SEED_TOKEN },
    });
    expectStatus(unknown, 404);
    // Google is off in the tests: the room ran the sync as the Worker (no member needed) and said so.
    const sync = await call(path, { method: 'POST', headers: { 'comandes-seed-token': SEED_TOKEN } });
    expect(sync.status).toBe(503);
    expect(field(sync.body, 'code')).toBe('featureDisabled');
    expect(field(sync.body, 'feature')).toBe('sheets');
  });
});

describe('the final report at close', () => {
  it('archives the report, the CSV and the audit log to R2, once per closing', async () => {
    const night = await openNight();
    const placed = await memberOrder(night.owner, night.eventId, { lines: [line(night.cervesa)], handover: PICKUP });
    expectStatus(placed, 201);
    expectStatus(await call(`/events/${night.eventId}/close`, { method: 'POST', headers: night.owner.auth }), 200);
    await inRoom(night.eventId, async (host) => {
      const now = Date.now();
      expect(sheetNextAt(host, now)).toBe(now);
      await runSheetRefresh(host, now);
      expect(readSheetMeta(host.room).finalFor).toBe(host.room.event.closedAt);
      expect(sheetNextAt(host, now)).toBeUndefined();
    });
    const keys = archiveKeys(night.eventId as Parameters<typeof archiveKeys>[0]); // An event id: openNight made it.
    const report = await env.FILES.get(keys.report);
    expect(Report.parse(await report?.json())).toMatchObject({ eventId: night.eventId, unitsSold: 1 });
    const csv = await env.FILES.get(keys.csv);
    expect(await csv?.text()).toContain(';Producte;Cervesa;;;1;3,00;3,00;10;Barra;');
    const log = await env.FILES.get(keys.log);
    const entries = (await log?.text())?.trim().split('\n') ?? [];
    expect(entries.map((entry) => z.object({ type: z.string() }).parse(JSON.parse(entry)).type)).toContain(
      'event.closed',
    );
  });
});
