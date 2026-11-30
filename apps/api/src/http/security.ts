import { isId, type RequestId } from '@comandes/domain';

import { newId } from '../auth/crypto.ts';

/** Request ids and security headers, for every response the Worker makes (assets are served by Cloudflare). */

export const REQUEST_ID_HEADER = 'comandes-request-id';

/** The caller's request id if it's one of ours (a retry carries it), otherwise a fresh one. */
export function requestIdFor(request: Request): RequestId {
  const given = request.headers.get(REQUEST_ID_HEADER);
  return given !== null && isId('request', given) ? given : newId('request');
}

/** The API answers JSON and SSE only: nothing on it may be framed, sniffed or run as a page. */
const API_HEADERS: Readonly<Record<string, string>> = {
  'strict-transport-security': 'max-age=63072000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-site',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};

/** The docs page loads Scalar from jsDelivr, pinned. */
/**
 * The API reference's script (Scalar), pinned to one file of one version with Subresource Integrity: a changed file
 * on the CDN doesn't run on this origin, where the customer tokens are. The hash is the npm file's (jsDelivr lists
 * the same sha256). To update: bump the version, then `curl -s <url> | openssl dgst -sha384 -binary | openssl base64`.
 */
export const DOCS_SCRIPT = {
  url: 'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.78.1/dist/browser/standalone.js',
  integrity: 'sha384-HVpqul+lojb2wwVK554SYr5rD2XqgJZqkYKGl4MyZarBSg+rHR9F0x1LVgzgj7JZ',
} as const;

export const DOCS_CSP =
  `default-src 'none'; script-src 'self' 'unsafe-inline' ${DOCS_SCRIPT.url}; style-src 'self' 'unsafe-inline' ` +
  'https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdn.jsdelivr.net; ' +
  "img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";

export function applySecurityHeaders(headers: Headers, requestId: RequestId): void {
  for (const [name, value] of Object.entries(API_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  headers.set(REQUEST_ID_HEADER, requestId);
  if (!headers.has('cache-control')) headers.set('cache-control', 'no-store');
}
