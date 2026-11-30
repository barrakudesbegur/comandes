import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { vi } from 'vitest';

import { ACCESS_CLIENT_ID, ACCESS_ISSUER } from './helpers.ts';

/**
 * A fake Cloudflare Access (OIDC with PKCE) for the sign-in tests, with keys made by jose. It stubs `fetch`, which the
 * Worker shares with the tests: `<issuer>/jwks` serves the public key, `<issuer>/token` exchanges codes made with
 * `authorize()`. Like the real one, a failed exchange answers a 302 to the redirect URL.
 */

export interface FakeAccess {
  /** What the authorization step would return to the app: a code bound to this identity and PKCE verifier. */
  authorize: (identity: { email: string; name?: string; nonce?: string; picture?: unknown }) => {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  };
  /** Signs an ID token as Access would, with `overrides` for the bad cases. */
  idToken: (
    claims: Record<string, unknown>,
    options?: { key?: Parameters<SignJWT['sign']>[0]; audience?: string; issuer?: string },
  ) => Promise<string>;
  /** Makes the next exchange answer with this ID token. */
  nextIdToken: (token: string) => void;
  restore: () => void;
}

// The native app's redirect, as registered in the Access app (docs/ops/infra.md).
export const REDIRECT_URI = 'comandes://auth';

export async function fakeAccess(): Promise<FakeAccess> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
  const codes = new Map<
    string,
    { email: string; name?: string; nonce?: string; picture?: unknown; codeVerifier: string }
  >();
  let forced: string | undefined;

  const idToken: FakeAccess['idToken'] = async (claims, options = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer(options.issuer ?? ACCESS_ISSUER)
      .setAudience(options.audience ?? ACCESS_CLIENT_ID)
      .setSubject(typeof claims['email'] === 'string' ? claims['email'] : 'someone')
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(options.key ?? privateKey);

  const original = globalThis.fetch.bind(globalThis);
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const request = new Request(input, init);
    if (request.url === `${ACCESS_ISSUER}/jwks`) return Response.json({ keys: [jwk] });
    if (request.url !== `${ACCESS_ISSUER}/token`) return original(request);
    const form = new URLSearchParams(await request.text());
    const grant = codes.get(form.get('code') ?? '');
    const valid =
      grant !== undefined &&
      form.get('grant_type') === 'authorization_code' &&
      form.get('client_id') === ACCESS_CLIENT_ID &&
      form.get('code_verifier') === grant.codeVerifier &&
      form.get('redirect_uri') === REDIRECT_URI &&
      request.redirect === 'manual';
    if (!valid) {
      return new Response(null, { status: 302, headers: { location: `${REDIRECT_URI}?error=invalid_grant` } });
    }
    codes.delete(form.get('code') ?? '');
    const token =
      forced ??
      (await idToken({
        email: grant.email,
        ...(grant.name === undefined ? {} : { name: grant.name }),
        ...(grant.nonce === undefined ? {} : { nonce: grant.nonce }),
        // The Google profile photo, as the Access app's `picture` claim mapping passes it (docs/ops/infra.md).
        ...(grant.picture === undefined ? {} : { picture: grant.picture }),
      }));
    forced = undefined;
    return Response.json({ id_token: token, access_token: 'unused', token_type: 'Bearer' });
  });

  return {
    authorize: (identity) => {
      const code = crypto.randomUUID();
      const codeVerifier = `${crypto.randomUUID()}${crypto.randomUUID()}`;
      codes.set(code, { ...identity, codeVerifier });
      return { code, codeVerifier, redirectUri: REDIRECT_URI };
    },
    idToken,
    nextIdToken: (token) => {
      forced = token;
    },
    restore: () => {
      spy.mockRestore();
    },
  };
}
