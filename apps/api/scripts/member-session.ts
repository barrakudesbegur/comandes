// A member session for a script, the way production-data.ts signs in (docs/ops/production.md): through Access with
// PKCE on http://localhost:8081/auth (a redirect URL the Access app allows, for staging and production alike), or,
// on a local Worker only, through the dev login. The bearer token stays in memory; `signOut` ends the session.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { z } from 'zod';

const REDIRECT_PORT = 8081;
const REDIRECT_URI = `http://localhost:${String(REDIRECT_PORT)}/auth`;
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;

const AuthConfig = z.object({ issuer: z.url(), clientId: z.string() });
const BearerSession = z.looseObject({
  transport: z.literal('bearer'),
  accessToken: z.string(),
  member: z.looseObject({ id: z.string(), admin: z.boolean() }),
});
const Problem = z.looseObject({
  title: z.string().optional(),
  detail: z.string().optional(),
  code: z.string().optional(),
});

/** An answer that wasn't 2xx. Problem details carry no secrets; the request body is never echoed. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(method: string, path: string, status: number, problem: unknown) {
    const parsed = Problem.safeParse(problem);
    const why = parsed.success ? [parsed.data.title, parsed.data.detail].filter(Boolean).join(': ') : '';
    super(`${method} ${path} answered ${String(status)} ${why}`);
    this.status = status;
    this.code = parsed.success ? parsed.data.code : undefined;
  }
}

export interface RequestOptions {
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface MemberSession {
  readonly admin: boolean;
  /** Calls `<origin>/v1<path>` as the member, with a fresh Idempotency-Key on writes; parses the JSON answer. */
  readonly call: <T extends z.ZodType>(
    schema: T,
    method: string,
    path: string,
    options?: RequestOptions,
  ) => Promise<z.output<T>>;
  readonly signOut: () => Promise<void>;
}

async function send(
  origin: string,
  token: string | undefined,
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<unknown> {
  const headers = new Headers(options.headers);
  if (token !== undefined) headers.set('authorization', `Bearer ${token}`);
  if (method !== 'GET') headers.set('idempotency-key', randomUUID());
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  const response = await fetch(`${origin}/v1${path}`, {
    method,
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  const json: unknown = await response.json().catch(() => undefined);
  if (!response.ok) throw new ApiError(method, path, response.status, json);
  return json;
}

function listen(server: Server, host: string): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(REDIRECT_PORT, host, () => {
      resolve();
    });
  });
}

/** Waits for Access to send the browser back to http://localhost:8081/auth, and answers the authorization code. */
async function waitForCode(state: string): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const handler = (incoming: IncomingMessage, outgoing: ServerResponse) => {
    const url = new URL(incoming.url ?? '/', REDIRECT_URI);
    const received = url.searchParams.get('code');
    if (url.pathname !== '/auth' || url.searchParams.get('state') !== state || received === null) {
      outgoing.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('No és la resposta esperada.');
      if (url.pathname === '/auth' && url.searchParams.has('error')) reject(new Error('Access refused the sign-in.'));
      return;
    }
    outgoing
      .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      .end('<p>Fet. Ja pots tancar la pestanya.</p>');
    resolve(received);
  };
  const ipv4 = createServer(handler);
  const ipv6 = createServer(handler);
  await listen(ipv4, '127.0.0.1');
  // localhost may resolve to ::1 first; without IPv6 the IPv4 listener is enough.
  await listen(ipv6, '::1').catch(() => undefined);
  const timer = setTimeout(() => {
    reject(new Error('No sign-in within 10 minutes.'));
  }, SIGN_IN_TIMEOUT_MS);
  try {
    return await promise;
  } finally {
    clearTimeout(timer);
    for (const server of [ipv4, ipv6]) if (server.listening) server.close();
  }
}

async function accessSignIn(
  origin: string,
  deviceName: string,
  say: (line: string) => void,
): Promise<z.output<typeof BearerSession>> {
  const config = AuthConfig.parse(await send(origin, undefined, 'GET', '/auth/config'));
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('base64url');
  const authorize = new URL(`${config.issuer}/authorization`);
  for (const [name, value] of Object.entries({
    response_type: 'code',
    client_id: config.clientId,
    redirect_uri: REDIRECT_URI,
    scope: 'openid email profile',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })) {
    authorize.searchParams.set(name, value);
  }
  const waiting = waitForCode(state);
  say(`Sign in: ${authorize.href}`);
  const code = await waiting;
  return BearerSession.parse(
    await send(origin, undefined, 'POST', '/auth/session', {
      body: { code, codeVerifier: verifier, redirectUri: REDIRECT_URI, device: { platform: 'web', name: deviceName } },
    }),
  );
}

/**
 * Signs in to `origin`: with `devLogin` (an email; a local Worker only) through the dev login as an admin, otherwise
 * through Access in the browser.
 */
export async function signIn(options: {
  readonly origin: string;
  readonly devLogin?: string | undefined;
  readonly deviceName: string;
  readonly say: (line: string) => void;
}): Promise<MemberSession> {
  const { origin, devLogin } = options;
  const session =
    devLogin === undefined
      ? await accessSignIn(origin, options.deviceName, options.say)
      : BearerSession.parse(
          await send(origin, undefined, 'POST', '/auth/dev-session', { body: { email: devLogin, admin: true } }),
        );
  let token: string | undefined = session.accessToken;
  return {
    admin: session.member.admin,
    call: async (schema, method, path, requestOptions) =>
      schema.parse(await send(origin, token, method, path, requestOptions)),
    signOut: async () => {
      if (token === undefined) return;
      await send(origin, token, 'POST', '/auth/logout', { body: {} }).catch(() => undefined);
      token = undefined;
    },
  };
}
