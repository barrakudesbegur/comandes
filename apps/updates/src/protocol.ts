/**
 * Expo's update protocol v1 (https://docs.expo.dev/technical-specs/expo-updates-1/), as the installed client
 * (expo-updates 58, FileDownloader.swift and FileDownloader.kt) speaks it: the manifest request's headers, the
 * multipart response, and the manifest and directive bodies the Worker checks before storing them.
 */
import { z } from 'zod';

import { AssetHash, Platform, RuntimeVersion, UpdateId } from './records.ts';

/** Every manifest response carries these (the spec's required headers). */
export const PROTOCOL_HEADERS = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  // The spec warns that a longer cache serves stale updates.
  'cache-control': 'private, max-age=0',
} as const;

/** An id as a phone sends it: any 8-4-4-4-12 hex id, lower-cased (records' ids are lower case too). */
const LowerGuid = z
  .guid()
  .transform((id) => id.toLowerCase())
  .pipe(z.string());

/** `Expo-Current-Update-ID`, `Expo-Embedded-Update-ID`, the failed ids. */
export const RequestUpdateId = LowerGuid;

/** `EAS-Client-ID`: a random UUID per install (upper case from iOS, lower case from Android). */
export const ClientId = LowerGuid;

/**
 * An RFC 8941 list of strings, the only form the client writes (`"id1", "id2"`, StringList.serialize()):
 * `undefined` for anything else. Parameters and other item types aren't accepted.
 */
export function parseStringList(input: string): string[] | undefined {
  const items: string[] = [];
  let i = 0;
  const skipSpaces = (): void => {
    while (input[i] === ' ' || input[i] === '\t') i++;
  };
  skipSpaces();
  if (i === input.length) return items;
  for (;;) {
    if (input[i] !== '"') return undefined;
    i++;
    let value = '';
    for (;;) {
      const char = input[i];
      if (char === undefined) return undefined;
      i++;
      if (char === '"') break;
      if (char === '\\') {
        const escaped = input[i];
        if (escaped !== '"' && escaped !== '\\') return undefined;
        value += escaped;
        i++;
      } else if (char < ' ' || char > '~') {
        return undefined;
      } else {
        value += char;
      }
    }
    items.push(value);
    skipSpaces();
    if (i === input.length) return items;
    if (input[i] !== ',') return undefined;
    i++;
    skipSpaces();
    if (i === input.length) return undefined;
  }
}

const FailedUpdateIds = z
  .string()
  .max(4096)
  .transform((value, ctx) => {
    const list = parseStringList(value);
    if (list === undefined) {
      ctx.issues.push({ code: 'custom', message: 'Not an RFC 8941 list of strings.', input: value });
      return z.NEVER;
    }
    return list;
  })
  .pipe(z.array(RequestUpdateId).max(50));

/**
 * The manifest request's headers (lower-case names). The client always sends the first three; the rest depend on
 * what it runs and whether code signing is configured. Anything else (`expo-api-version`, `expo-updates-environment`,
 * `expo-json-error`, `expo-fatal-error`, `accept`) is ignored.
 */
export const ManifestRequestHeaders = z.object({
  'expo-protocol-version': z.literal('1'),
  'expo-platform': Platform,
  'expo-runtime-version': RuntimeVersion,
  'expo-current-update-id': RequestUpdateId.optional(),
  'expo-embedded-update-id': RequestUpdateId.optional(),
  'eas-client-id': ClientId.optional(),
  'expo-recent-failed-update-ids': FailedUpdateIds.optional(),
  'expo-expect-signature': z.string().max(1024).optional(),
});
export type ManifestRequestHeaders = z.infer<typeof ManifestRequestHeaders>;

export function manifestRequestHeaders(headers: Headers): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.keys(ManifestRequestHeaders.shape).map((name) => [name, headers.get(name) ?? undefined]),
  );
}

/** One asset in a manifest. Our assets are content-addressed, so `hash` is required (it's optional in the spec). */
const ManifestAsset = z.object({
  hash: AssetHash,
  key: z.string().min(1),
  contentType: z.string().min(1),
  fileExtension: z.string().optional(),
  url: z.url({ protocol: /^https?$/u }),
});

/**
 * The manifest body (the spec's `Manifest`). `extra.expoClient` is required: it's the app's public config, which the
 * app reads at run time (`Constants.expoConfig`), so a manifest without it would break the app.
 */
export const ExpoManifest = z.object({
  id: UpdateId,
  createdAt: z.iso.datetime({ offset: true }),
  runtimeVersion: RuntimeVersion,
  launchAsset: ManifestAsset,
  assets: z.array(ManifestAsset),
  metadata: z.record(z.string(), z.unknown()).optional(),
  extra: z.looseObject({ expoClient: z.record(z.string(), z.unknown()) }),
});
export type ExpoManifest = z.infer<typeof ExpoManifest>;

/** The only directive we send: back to the build's embedded update (parameters.commitTime orders it). */
export const RollBackToEmbeddedDirective = z.object({
  type: z.literal('rollBackToEmbedded'),
  parameters: z.object({ commitTime: z.iso.datetime({ offset: true }) }),
  extra: z.record(z.string(), z.unknown()).optional(),
});

export interface Part {
  readonly name: 'manifest' | 'directive' | 'extensions';
  readonly contentType: string;
  /** The part's `expo-signature` header. */
  readonly signature?: string;
  readonly body: string;
}

/** What every manifest response's `extensions` part says: no extra headers for asset requests. */
export const EXTENSIONS = '{"assetRequestHeaders":{}}';

/**
 * A `multipart/mixed` body the client's readers accept:
 * - each part starts with `--boundary` CRLF, and the body ends with CRLF `--boundary--` CRLF: iOS
 *   (UpdatesMultipartStreamReader) needs that final CRLF, or it reports a read error;
 * - part header names are lower case: iOS looks up `expo-signature` case-sensitively;
 * - `content-disposition: form-data; name="…"`, as the spec requires;
 * - each part's body is its string's UTF-8 bytes, untouched, so a signature over them still holds.
 */
export function multipart(parts: readonly Part[]): { readonly contentType: string; readonly body: string } {
  let boundary: string;
  do boundary = `comandes-${crypto.randomUUID().replaceAll('-', '')}`;
  while (parts.some((part) => part.body.includes(boundary)));
  let body = '';
  for (const part of parts) {
    body += `--${boundary}\r\n`;
    body += `content-type: ${part.contentType}\r\n`;
    body += `content-disposition: form-data; name="${part.name}"\r\n`;
    if (part.signature !== undefined) body += `expo-signature: ${part.signature}\r\n`;
    body += `\r\n${part.body}\r\n`;
  }
  body += `--${boundary}--\r\n`;
  return { contentType: `multipart/mixed; boundary=${boundary}`, body };
}
