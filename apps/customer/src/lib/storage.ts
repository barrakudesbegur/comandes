import { type CustomerToken, isTableId, isToken, type TableId } from '@comandes/domain';

/**
 * What the phone keeps, per event (by its slug, which is in every link). Every read is checked, because storage is
 * a boundary: another version of the app, or a person, may have left anything there. Storage can also be missing
 * (private mode, a full disk), so every access is guarded and the app keeps working without it.
 */

const PREFIX = 'comandes:';
const COOKIE = 'comandes_ct';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

export function readItem(key: string): string | undefined {
  try {
    return localStorage.getItem(PREFIX + key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeItem(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, value);
  } catch {
    // Storage is full or blocked: the app still works for this visit.
  }
}

export function readJson(key: string): unknown {
  const text = readItem(key);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function writeJson(key: string, value: unknown): void {
  writeItem(key, value === undefined ? undefined : JSON.stringify(value));
}

function readCookie(name: string): string | undefined {
  for (const part of document.cookie.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/**
 * The customer token (`ct_…`): the only way back to this phone's orders at the event. It's kept in localStorage,
 * with a cookie copy in case localStorage is cleared. The cookie's path is the event's own (`/quina-2026`), so it's
 * never sent to the API (`/v1`): the API reads the token from `Authorization` only.
 */
export const customerToken = {
  get(slug: string): CustomerToken | undefined {
    const stored = readItem(`ct:${slug}`);
    if (isToken('customer', stored)) return stored;
    const cookie = readCookie(COOKIE);
    if (isToken('customer', cookie)) {
      writeItem(`ct:${slug}`, cookie);
      return cookie;
    }
    return undefined;
  },
  set(slug: string, token: CustomerToken): void {
    writeItem(`ct:${slug}`, token);
    const secure = location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${COOKIE}=${encodeURIComponent(token)}; Path=/${encodeURIComponent(slug)}; Max-Age=${String(COOKIE_MAX_AGE)}; SameSite=Strict${secure}`;
  },
};

/** The table from the table QR, preselected when ordering, until "Canviar taula". */
export const savedTable = {
  get(slug: string): TableId | undefined {
    const stored = readItem(`table:${slug}`);
    return isTableId(stored) ? stored : undefined;
  },
  set(slug: string, tableId: TableId | undefined): void {
    writeItem(`table:${slug}`, tableId);
  },
};

/** The last event this phone opened, so the bare domain (and a Home Screen app) goes back to it. */
export const lastEvent = {
  get(): string | undefined {
    const stored = readItem('lastEvent');
    return stored !== undefined && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(stored) ? stored : undefined;
  },
  set(slug: string): void {
    writeItem('lastEvent', slug);
  },
};
