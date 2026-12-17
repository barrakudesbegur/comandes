import { hashedIllustrationKey, ILLUSTRATION_KEY_PATTERN, illustrationFileName } from '@comandes/domain';

/**
 * Small formatting helpers for admin, free of React Native: dates as people type and read them here
 * («27/12/2026 18:00»), slugs and keys. Dates are in the events' time zone, not the device's: an event starts at 18:00
 * in Begur, wherever the admin types it.
 */
const TIME_ZONE = 'Europe/Madrid';

interface DateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
}

const zoned = new Intl.DateTimeFormat('en-GB', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});

/** A moment's date and time in the events' time zone. */
function partsAt(date: Date): DateParts {
  const found = new Map(zoned.formatToParts(date).map((part) => [part.type, Number(part.value)]));
  return {
    year: found.get('year') ?? 0,
    month: found.get('month') ?? 0,
    day: found.get('day') ?? 0,
    hour: found.get('hour') ?? 0,
    minute: found.get('minute') ?? 0,
  };
}

/** The same date and time read as if it were UTC, in milliseconds. */
function asUtc({ year, month, day, hour, minute }: DateParts): number {
  return Date.UTC(year, month - 1, day, hour, minute);
}

function two(n: number): string {
  return String(n).padStart(2, '0');
}

/** «27/12 21:30». */
export function shortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const { day, month, hour, minute } = partsAt(date);
  return `${two(day)}/${two(month)} ${two(hour)}:${two(minute)}`;
}

/** «27/12/2026». */
export function longDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const { day, month, year } = partsAt(date);
  return `${two(day)}/${two(month)}/${String(year)}`;
}

/** «27/12/2026 18:00», for an input. */
export function dateTimeInput(iso: string | undefined): string {
  if (iso === undefined) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const { hour, minute } = partsAt(date);
  return `${longDate(iso)} ${two(hour)}:${two(minute)}`;
}

/**
 * Reads «27/12/2026 18:00» (or «27/12/2026», at 00:00) in the events' time zone. Returns an ISO timestamp, `null` for
 * an empty field, and `undefined` for something that isn't a date, or an hour the clocks skip in March.
 */
export function parseDateTime(text: string): string | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/u.exec(trimmed);
  if (match === null) return undefined;
  const [, day = '', month = '', year = '', hours = '0', minutes = '0'] = match;
  const wanted = asUtc({
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hours),
    minute: Number(minutes),
  });
  // The zone's offset depends on the moment, so it's read twice: at the wanted time taken as UTC, then at the result.
  let at = wanted;
  for (let pass = 0; pass < 2; pass += 1) at = wanted - (asUtc(partsAt(new Date(at))) - at);
  const date = new Date(at);
  const read = partsAt(date);
  const same =
    read.year === Number(year) &&
    read.month === Number(month) &&
    read.day === Number(day) &&
    read.hour === Number(hours) &&
    read.minute === Number(minutes);
  return same ? date.toISOString() : undefined;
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

/**
 * An illustration key for an upload, hashed (@comandes/domain › illustration-key.ts): a name from `parts`, the first
 * 12 hex characters of the file's SHA-256 (`sha256`, its digest), and the file's extension:
 * `cervesa-canya.3f9a1c0b7d22.svg`. A new file is a new key, so phones never keep an old drawing under it.
 */
export function illustrationKey(
  parts: readonly string[],
  fileName: string,
  sha256: ArrayBuffer | Uint8Array,
): string | undefined {
  const extension = /\.(svg|png|webp)$/iu.exec(fileName)?.[1]?.toLowerCase();
  if (extension === undefined) return undefined;
  const stem = parts
    .map(slugify)
    .filter((part) => part !== '')
    .join('-')
    .slice(0, 50);
  return hashedIllustrationKey(`${stem === '' ? 'dibuix' : stem}.${extension}`, sha256);
}

/**
 * The key an illustration URL names: `…/illustrations/product-cervesa.3f9a1c0b7d22.svg` →
 * `product-cervesa.3f9a1c0b7d22.svg`, and a legacy `…/product-cervesa.svg` → `product-cervesa.svg`.
 */
export function keyOfUrl(url: string): string | undefined {
  const path = url.replace(/[?#].*$/u, '');
  const key = path.slice(path.lastIndexOf('/') + 1);
  return ILLUSTRATION_KEY_PATTERN.test(key) ? key : undefined;
}

/**
 * The key to save for a category's bundled icon (`icon-copa`): the category's own key when it's of that same file
 * (a hashed one stays hashed), else the icon's file name (a legacy key, kept current on the server).
 */
export function categoryIconKey(icon: string, current: string | undefined): string {
  const fileName = `${icon}.svg`;
  return current !== undefined && illustrationFileName(current) === fileName ? current : fileName;
}

/** The bundled icon a category's key is of: `icon-copa.3f9a1c0b7d22.svg` or `icon-copa.svg` → `icon-copa`. */
export function iconNameOf(key: string | undefined): string | undefined {
  const fileName = key === undefined ? undefined : illustrationFileName(key);
  return fileName?.endsWith('.svg') === true ? fileName.slice(0, -'.svg'.length) : undefined;
}

export const ORIGIN_PATTERN = /^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/u;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
