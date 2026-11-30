import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

import type { AccessConfig } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';

/**
 * Cloudflare Access as an OIDC provider, used only at sign-in (ADR 0005). The member app runs the authorization
 * request with PKCE and sends `{ code, codeVerifier, redirectUri }`; the Worker exchanges the code at Access's token
 * endpoint (which has no CORS, docs/ops/infra.md) and checks the ID token against Access's JWKS.
 *
 * - The token endpoint answers errors with a 302 to the redirect URL, so the exchange never follows redirects and
 *   anything but a 200 is a failed exchange.
 * - The JWKS is fetched by jose and cached per isolate (10 minutes, with a 30 s cooldown on unknown key ids).
 * - `picture` is the Google profile photo: the Google login method passes it to Access as an OIDC claim, and the app
 *   maps it into its ID token (`profile` scope; docs/ops/infra.md). An email-code sign-in has none.
 */

const TokenResponse = z.object({
  id_token: z.string().min(1),
  token_type: z.string().optional(),
});

const IdTokenClaims = z.object({
  email: z.email(),
  name: z.string().optional(),
  nonce: z.string().optional(),
  // Never fails the sign-in: anything but a string is ignored, and `googlePhotoUrl` vets the string.
  picture: z.unknown().optional(),
  sub: z.string(),
});

export interface AccessIdentity {
  readonly email: string;
  readonly name?: string;
  readonly subject: string;
  /** The Google profile photo, when it's an https URL on a Google photo host. */
  readonly avatarUrl?: string;
}

/** Where Google serves profile photos: `lh3.googleusercontent.com` and its siblings. */
const GOOGLE_PHOTO_HOST = /^(?:[a-z0-9-]+\.)*googleusercontent\.com$/u;
const MAX_PHOTO_URL = 2048;

/**
 * A profile photo URL we're willing to store and have every member's device load: https, on a Google photo host, no
 * credentials or port, at most 2 KB. Anything else is dropped (undefined), never an error.
 */
export function googlePhotoUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_PHOTO_URL || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  const plain = url.protocol === 'https:' && url.username === '' && url.password === '' && url.port === '';
  return plain && GOOGLE_PHOTO_HOST.test(url.hostname) ? url.href : undefined;
}

const keySets = new Map<string, JWTVerifyGetKey>();

function keySet(issuer: string): JWTVerifyGetKey {
  let keys = keySets.get(issuer);
  if (keys === undefined) {
    keys = createRemoteJWKSet(new URL(`${issuer}/jwks`), {
      cacheMaxAge: 10 * 60 * 1000,
      cooldownDuration: 30 * 1000,
      timeoutDuration: 5000,
    });
    keySets.set(issuer, keys);
  }
  return keys;
}

export interface CodeExchange {
  readonly code: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly nonce?: string;
}

/** Exchanges the code and returns who signed in. Any failure is `unauthorized`, with the cause logged. */
export async function exchangeAccessCode(config: AccessConfig, exchange: CodeExchange): Promise<AccessIdentity> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: exchange.code,
    code_verifier: exchange.codeVerifier,
    redirect_uri: exchange.redirectUri,
    client_id: config.clientId,
  });
  let response: Response;
  try {
    response = await fetch(`${config.issuer}/token`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      redirect: 'manual',
    });
  } catch (error) {
    console.warn('Access token endpoint unreachable', error);
    throw new ApiProblem('unauthorized', {}, 'Cloudflare Access can’t be reached. Try again.');
  }
  if (response.status !== 200) {
    // A 302 carries `?error=invalid_grant…` in its Location: a used, expired or mismatched code.
    console.warn('Access refused the code', { status: response.status, location: response.headers.get('location') });
    await response.body?.cancel();
    throw new ApiProblem('unauthorized', {}, 'The sign-in code was refused. Sign in again.');
  }
  const tokens = TokenResponse.safeParse(await response.json().catch(() => undefined));
  if (!tokens.success) {
    console.warn('Access answered without an ID token');
    throw new ApiProblem('unauthorized');
  }
  try {
    const { payload } = await jwtVerify(tokens.data.id_token, keySet(config.issuer), {
      issuer: config.issuer,
      audience: config.clientId,
      algorithms: ['RS256'],
      clockTolerance: 60,
    });
    const claims = IdTokenClaims.parse(payload);
    if (exchange.nonce !== undefined && claims.nonce !== exchange.nonce) {
      throw new ApiProblem('unauthorized', {}, 'The sign-in doesn’t match this request. Sign in again.');
    }
    const avatarUrl = googlePhotoUrl(claims.picture);
    return {
      email: claims.email,
      subject: claims.sub,
      ...(claims.name === undefined ? {} : { name: claims.name }),
      ...(avatarUrl === undefined ? {} : { avatarUrl }),
    };
  } catch (error) {
    if (error instanceof ApiProblem) throw error;
    const reason = error instanceof joseErrors.JOSEError ? error.code : String(error);
    console.warn('Access ID token rejected', reason);
    throw new ApiProblem('unauthorized');
  }
}
