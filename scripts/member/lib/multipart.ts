/**
 * `multipart/mixed` (RFC 2046), as the update Worker answers `GET /manifest`: parts named `manifest`, `extensions`
 * and `directive`, each with its own headers (`expo-signature` on the signed one). Bytes in, bytes out: a part's body
 * is exactly what was signed.
 */
import { ReleaseError } from './config.ts';

export interface Part {
  /** Header names are lower case. */
  readonly headers: ReadonlyMap<string, string>;
  readonly body: Buffer;
}

/** The boundary from a `Content-Type: multipart/mixed; boundary=…` header. */
export function boundaryOf(contentType: string): string {
  const [type, ...parameters] = contentType.split(';');
  if (type?.trim().toLowerCase() !== 'multipart/mixed') throw new ReleaseError(`Not multipart/mixed: ${contentType}`);
  for (const parameter of parameters) {
    const match = /^\s*boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))\s*$/iu.exec(parameter);
    const boundary = match?.[1] ?? match?.[2];
    if (boundary !== undefined) return boundary;
  }
  throw new ReleaseError(`No boundary in ${contentType}`);
}

const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');

function parseHeaders(block: Buffer): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of block.toString('utf8').split('\r\n')) {
    if (line === '') continue;
    const colon = line.indexOf(':');
    if (colon <= 0) throw new ReleaseError(`A malformed part header: ${line}`);
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return headers;
}

function splitPart(part: Buffer): Part {
  // A part with no headers starts with its blank line.
  if (part.subarray(0, 2).equals(CRLF)) return { headers: new Map(), body: Buffer.from(part.subarray(2)) };
  const split = part.indexOf(HEADER_END);
  if (split === -1) throw new ReleaseError("A part's headers don't end.");
  return {
    headers: parseHeaders(part.subarray(0, split)),
    body: Buffer.from(part.subarray(split + HEADER_END.length)),
  };
}

/** Splits a multipart body into its parts. Throws on anything malformed, so a bad answer stops a publish. */
export function parseMultipart(body: Uint8Array, boundary: string): Part[] {
  const data = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  const delimiter = Buffer.from(`--${boundary}`);
  // The first delimiter may open the body or follow a preamble line.
  let position = data.indexOf(delimiter);
  if (position === -1 || (position > 0 && !data.subarray(position - 2, position).equals(CRLF))) {
    throw new ReleaseError('The multipart body has no opening boundary.');
  }
  const parts: Part[] = [];
  const next = Buffer.concat([CRLF, delimiter]);
  for (;;) {
    position += delimiter.length;
    if (data.subarray(position, position + 2).toString('latin1') === '--') return parts;
    // Transport padding (spaces, tabs) may follow a delimiter before its line break.
    while (data[position] === 0x20 || data[position] === 0x09) position += 1;
    if (!data.subarray(position, position + 2).equals(CRLF)) throw new ReleaseError('A boundary line runs on.');
    position += 2;
    const end = data.indexOf(next, position);
    if (end === -1) throw new ReleaseError('The multipart body has no closing boundary.');
    parts.push(splitPart(data.subarray(position, end)));
    position = end + CRLF.length;
  }
}

/** A part's name, from `Content-Disposition: form-data; name="manifest"` (or `inline; name=…`). */
export function partName(part: Part): string | undefined {
  const disposition = part.headers.get('content-disposition');
  if (disposition === undefined) return undefined;
  const match = /;\s*name\s*=\s*(?:"([^"]*)"|([^\s;]+))/iu.exec(disposition);
  return match?.[1] ?? match?.[2];
}

/** Builds a multipart body (tests, and the smoke test's fakes). */
export function buildMultipart(
  boundary: string,
  parts: readonly {
    readonly name: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body: string;
  }[],
): Buffer {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const headers = { 'content-disposition': `form-data; name="${part.name}"`, ...part.headers };
    const lines = Object.entries(headers).map(([key, value]) => `${key}: ${value}`);
    chunks.push(Buffer.from(`--${boundary}\r\n${lines.join('\r\n')}\r\n\r\n`), Buffer.from(part.body, 'utf8'), CRLF);
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return Buffer.concat(chunks);
}
