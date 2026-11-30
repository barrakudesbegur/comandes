import { importPKCS8, SignJWT } from 'jose';
import { z } from 'zod';

/**
 * Google Drive and Sheets from the Worker, without the googleapis SDK: the service account (`comandes-sheets`,
 * GOOGLE_SERVICE_ACCOUNT_KEY) signs a JWT with WebCrypto (jose), trades it for an access token (cached per isolate
 * until a minute before it expires), and calls the REST APIs with fetch. A service account has no Drive storage of
 * its own, so every file it makes lives in the shared drive (`supportsAllDrives`).
 */

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const SHEETS_API = 'https://sheets.googleapis.com/v4';
const SCOPES = ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets'];
const TIMEOUT_MS = 20_000;

export const ServiceAccountKey = z.object({
  client_email: z.email(),
  private_key: z.string().includes('PRIVATE KEY'),
  private_key_id: z.string().optional(),
  token_uri: z.url().optional(),
});
export type ServiceAccountKey = z.output<typeof ServiceAccountKey>;

/** The service account's JSON key, or `undefined` (logged) if the secret isn't one. */
export function parseServiceAccountKey(json: string): ServiceAccountKey | undefined {
  try {
    const parsed = ServiceAccountKey.safeParse(JSON.parse(json));
    if (parsed.success) return parsed.data;
    console.error('GOOGLE_SERVICE_ACCOUNT_KEY is not a service account key', parsed.error.issues.slice(0, 3));
  } catch {
    console.error('GOOGLE_SERVICE_ACCOUNT_KEY is not JSON');
  }
  return undefined;
}

export class GoogleApiError extends Error {
  override readonly name = 'GoogleApiError';
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.int().min(1) });

const tokens = new Map<string, { readonly token: string; readonly expiresAt: number }>();

async function accessToken(key: ServiceAccountKey): Promise<string> {
  const cached = tokens.get(key.client_email);
  if (cached !== undefined && cached.expiresAt - 60_000 > Date.now()) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const audience = key.token_uri ?? GOOGLE_TOKEN_URL;
  const assertion = await new SignJWT({ scope: SCOPES.join(' ') })
    .setProtectedHeader({
      alg: 'RS256',
      typ: 'JWT',
      ...(key.private_key_id === undefined ? {} : { kid: key.private_key_id }),
    })
    .setIssuer(key.client_email)
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(await importPKCS8(key.private_key, 'RS256'));
  const response = await fetch(audience, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const parsed = TokenResponse.safeParse(await response.json().catch(() => undefined));
  if (!response.ok || !parsed.success) {
    throw new GoogleApiError(response.status, `Google refused the service account (${String(response.status)})`);
  }
  tokens.set(key.client_email, {
    token: parsed.data.access_token,
    expiresAt: Date.now() + parsed.data.expires_in * 1000,
  });
  return parsed.data.access_token;
}

export class GoogleClient {
  readonly #key: ServiceAccountKey;

  constructor(key: ServiceAccountKey) {
    this.#key = key;
  }

  async request<T>(schema: z.ZodType<T>, method: 'GET' | 'POST', url: string, body?: unknown): Promise<T> {
    const token = await accessToken(this.#key);
    const response = await fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message = z.object({ error: z.object({ message: z.string() }) }).safeParse(json);
      throw new GoogleApiError(
        response.status,
        `Google ${method} ${new URL(url).pathname} answered ${String(response.status)}: ${message.success ? message.data.error.message : ''}`,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new Error(`Google ${method} ${new URL(url).pathname} answered an unexpected shape`);
    return parsed.data;
  }
}

const FileId = z.object({ id: z.string().min(1) });

/** Copies the template spreadsheet into the shared drive. Returns the copy's id. */
export async function copyTemplate(
  client: GoogleClient,
  templateId: string,
  name: string,
  driveId: string,
): Promise<string> {
  const file = await client.request(
    FileId,
    'POST',
    `${DRIVE_API}/files/${encodeURIComponent(templateId)}/copy?supportsAllDrives=true&fields=id`,
    { name, parents: [driveId] },
  );
  return file.id;
}

/** A blank spreadsheet in the shared drive, for when no template is set yet. */
export async function createSpreadsheet(client: GoogleClient, name: string, driveId: string): Promise<string> {
  const file = await client.request(FileId, 'POST', `${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    name,
    mimeType: 'application/vnd.google-apps.spreadsheet',
    parents: [driveId],
  });
  return file.id;
}

const SheetTitles = z.object({
  sheets: z.array(z.object({ properties: z.object({ title: z.string() }) })).default([]),
});

/** Adds the tabs a spreadsheet lacks (a template that drifted, or a blank one). */
export async function ensureTabs(
  client: GoogleClient,
  spreadsheetId: string,
  titles: readonly string[],
): Promise<void> {
  const meta = await client.request(
    SheetTitles,
    'GET',
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
  );
  const existing = new Set(meta.sheets.map((sheet) => sheet.properties.title));
  const missing = titles.filter((title) => !existing.has(title));
  if (missing.length === 0) return;
  await client.request(
    z.unknown(),
    'POST',
    `${SHEETS_API}/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      requests: missing.map((title) => ({ addSheet: { properties: { title } } })),
    },
  );
}

/** A1 notation in a tab: `'Per producte'!A:D`, quotes doubled. */
export function tabRange(title: string, cells: string): string {
  return `'${title.replaceAll("'", "''")}'!${cells}`;
}

export interface SheetTab {
  readonly title: string;
  readonly header: readonly string[];
  readonly rows: readonly (readonly (string | number)[])[];
}

/** The letter of the n-th column (1 → A, 27 → AA). */
export function columnLetter(n: number): string {
  let rest = n;
  let letters = '';
  while (rest > 0) {
    const index = (rest - 1) % 26;
    letters = String.fromCharCode(65 + index) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

/**
 * Overwrites the data tabs: clears the columns each one fills (so a template's own columns to the right survive),
 * then writes its header and rows from A1, as RAW values (so a product called «=SUM(…)» is text, never a formula).
 * Two calls, whatever the number of tabs.
 */
export async function writeTabs(client: GoogleClient, spreadsheetId: string, tabs: readonly SheetTab[]): Promise<void> {
  const base = `${SHEETS_API}/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  await client.request(z.unknown(), 'POST', `${base}/values:batchClear`, {
    ranges: tabs.map((tab) => tabRange(tab.title, `A:${columnLetter(Math.max(1, tab.header.length))}`)),
  });
  await client.request(z.unknown(), 'POST', `${base}/values:batchUpdate`, {
    valueInputOption: 'RAW',
    data: tabs.map((tab) => ({
      range: tabRange(tab.title, 'A1'),
      majorDimension: 'ROWS',
      values: [tab.header, ...tab.rows],
    })),
  });
}

export function spreadsheetUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
}

/** The spreadsheet id in a sheet URL (`…/spreadsheets/d/<id>/…`). */
export function spreadsheetIdOf(url: string): string | undefined {
  return /\/spreadsheets\/d\/([A-Za-z0-9_-]+)/u.exec(url)?.[1];
}

/** Forgets cached access tokens (tests). */
export function forgetGoogleTokens(): void {
  tokens.clear();
}
