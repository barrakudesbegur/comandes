/**
 * Small formatting helpers for admin, free of React Native: dates as people type and read them here
 * («27/12/2026 21:00», in the device's time zone), slugs and keys.
 */

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** «27/12 21:30». */
export function shortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${two(date.getDate())}/${two(date.getMonth() + 1)} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** «27/12/2026». */
export function longDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${two(date.getDate())}/${two(date.getMonth() + 1)}/${String(date.getFullYear())}`;
}

/** «27/12/2026 21:00», for an input. */
export function dateTimeInput(iso: string | undefined): string {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${longDate(iso)} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * Reads «27/12/2026 21:00» (or «27/12/2026», at 00:00) in the device's time zone. Returns an ISO timestamp, `null`
 * for an empty field, and `undefined` for something that isn't a date.
 */
export function parseDateTime(text: string): string | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/u.exec(trimmed);
  if (match === null) return undefined;
  const [, day = '', month = '', year = '', hours = '0', minutes = '0'] = match;
  const date = new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes));
  if (date.getDate() !== Number(day) || date.getMonth() !== Number(month) - 1 || Number(hours) > 23) return undefined;
  return date.toISOString();
}

/** «Quina Musical 2026» → `quina-musical-2026`. */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
    .slice(0, 48);
}

export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** An illustration key for an upload: `product-cervesa.svg`, `variant-refresc-nestea.png`… (IllustrationKey's pattern). */
export function illustrationKey(parts: readonly string[], fileName: string): string | undefined {
  const extension = /\.(svg|png|webp)$/iu.exec(fileName)?.[1]?.toLowerCase();
  if (extension === undefined) return undefined;
  const stem = parts
    .map(slugify)
    .filter((part) => part !== '')
    .join('-')
    .slice(0, 50);
  const stamp = Date.now().toString(36).slice(-5);
  return `${stem === '' ? 'dibuix' : stem}-${stamp}.${extension}`;
}

/** The key an illustration URL names: `…/illustrations/product-cervesa.svg` → `product-cervesa.svg`. */
export function keyOfUrl(url: string): string | undefined {
  const match = /([a-z0-9][a-z0-9-]{0,62}\.(?:svg|png|webp))(?:[?#].*)?$/u.exec(url);
  return match?.[1];
}

export const ORIGIN_PATTERN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/u;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
