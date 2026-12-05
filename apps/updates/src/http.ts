/**
 * Small HTTP helpers: JSON errors, capped body reads, hashing and base64.
 *
 * Errors are `{ error, detail? }`: `error` is a stable code the release scripts can match on, `detail` is English for
 * a person reading the script's output. Nothing here reaches a member's screen: the app never shows this server's
 * errors (expo-updates logs them and keeps running what it has).
 */
import { z } from 'zod';

export function problem(status: number, error: string, detail?: string, init: HeadersInit = {}): Response {
  const headers = new Headers(init);
  headers.set('cache-control', 'no-store');
  return Response.json(detail === undefined ? { error } : { error, detail }, { status, headers });
}

/** A 400 from a failed zod parse, with zod's readable summary. */
export function invalid(error: string, failure: z.ZodError): Response {
  return problem(400, error, z.prettifyError(failure));
}

/**
 * Reads a request body up to `max` bytes, without buffering more than that: `undefined` when it's larger (declared
 * or actual), so the caller answers 413.
 */
export async function readCapped(request: Request, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > max) return undefined;
  if (request.body === null) return new Uint8Array(0);
  const reader: ReadableStreamDefaultReader<unknown> = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!(value instanceof Uint8Array)) throw new TypeError('A request body chunk that isn’t bytes.');
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Reads a JSON body up to `max` bytes: the parsed value, or a 400/413 response. */
export async function readJsonBody(
  request: Request,
  max: number,
): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const bytes = await readCapped(request, max);
  if (bytes === undefined) return { ok: false, response: problem(413, 'tooLarge', `At most ${String(max)} bytes.`) };
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes));
    return { ok: true, value };
  } catch {
    return { ok: false, response: problem(400, 'badJson', 'The body is not UTF-8 JSON.') };
  }
}

export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Base64url without padding: how Expo's protocol writes an asset's SHA-256 (`hash`). */
export function base64url(bytes: Uint8Array): string {
  return base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

/** Standard base64 (with or without padding) to bytes; `undefined` if it isn't base64. */
export function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return undefined;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A file's SHA-256 as Expo names assets: base64url, no padding. */
export async function sha256Base64url(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
}
