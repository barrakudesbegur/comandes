import { ComandesNetworkError, errorFromResponse } from './errors.ts';
import { isAbortError } from './util.ts';
import type { ValidationSettings } from './validation.ts';

/**
 * What every request of a client shares: the base URL, the credentials and the fetch. The typed procedures, the SSE
 * streams and the member WebSocket all go through it.
 */

/** The fetch this client calls. Any fetch works: the platform's, `expo/fetch`, undici's, a test double. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A credential, or a function that reads it when a request is made (so it can change without a new client). */
export type TokenSource<T extends string> = T | (() => T | undefined | Promise<T | undefined>);

/** A member session's tokens, from `POST /auth/session` or `POST /auth/refresh` with the `bearer` transport. */
export interface MemberTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
}

/**
 * Where the member app keeps its tokens (secure storage). The client reads them for each request, and on a 401 it
 * refreshes them itself, once for every request waiting on it (a refresh token used twice ends the session), and
 * calls `set` with the new ones, or with `undefined` when the session is over.
 */
export interface MemberTokenStore {
  readonly get: () => MemberTokens | undefined | Promise<MemberTokens | undefined>;
  readonly set: (tokens: MemberTokens | undefined) => void | Promise<void>;
}

/**
 * How requests authenticate (api.md › Authentication):
 * - `customer`: a customer's phone, with its token (`ct_…`). It may be absent until the first order creates it.
 * - `pay`: the pay page of a member's pay QR (`ptk_…`).
 * - `secret`: a server, such as quina's cloud (`csk_…`). Never in an app.
 * - `member`: the member app on a phone or a shared device, with a bearer session.
 * - `memberCookie`: the member app's web build: the session is an httpOnly cookie, so requests go with
 *   `credentials: 'include'` and `Comandes-CSRF: 1`.
 * - `none`: public calls only.
 */
export type ComandesAuth =
  | { readonly kind: 'none' }
  | { readonly kind: 'customer'; readonly token?: TokenSource<`ct_${string}`> }
  | { readonly kind: 'pay'; readonly token: TokenSource<`ptk_${string}`> }
  | { readonly kind: 'secret'; readonly secretKey: `csk_${string}` }
  | { readonly kind: 'member'; readonly tokens: MemberTokenStore }
  | { readonly kind: 'memberCookie' };

export interface Transport {
  readonly baseUrl: URL;
  readonly auth: ComandesAuth;
  /** How responses, stream events and socket messages are checked against the contract, and who hears about it. */
  readonly validation: ValidationSettings;
  /** `Authorization`, `Comandes-Client` and `Comandes-CSRF`, as they are now. Lowercase names. */
  readonly authHeaders: () => Promise<Record<string, string>>;
  /** fetch, with the credentials mode and network failures as `ComandesNetworkError`. Any status resolves. */
  readonly send: (url: string | URL, init: RequestInit) => Promise<Response>;
  /** fetch that throws a `ComandesError` for an error status. */
  readonly sendOk: (url: string | URL, init: RequestInit) => Promise<Response>;
  /** Goes up on every refresh. A request notes it when sent, so a late 401 doesn't refresh a session again. */
  readonly sessionGeneration: () => number;
  /**
   * Gets new session tokens after a 401: `true` if it did (or another request already did since `sentAt`, the
   * generation the request was sent with), so the request can be sent again. Shared by every request waiting on it.
   */
  readonly refreshSession: (sentAt?: number) => Promise<boolean>;
}

async function read<T extends string>(source: TokenSource<T> | undefined): Promise<T | undefined> {
  return typeof source === 'function' ? await source() : source;
}

export interface TransportOptions {
  readonly baseUrl: string | URL;
  readonly clientKey?: `cpk_${string}`;
  readonly auth: ComandesAuth;
  readonly fetch: FetchLike;
  readonly validation: ValidationSettings;
  /** Does the actual refresh (`POST /auth/refresh`); the transport makes it single-flight. */
  readonly refresh: (current: MemberTokens | undefined) => Promise<MemberTokens | 'cookie' | undefined>;
}

export function createTransport(options: TransportOptions): Transport {
  const baseUrl = new URL(options.baseUrl);
  if (!baseUrl.pathname.endsWith('/')) baseUrl.pathname += '/';
  const { auth } = options;
  const credentials: RequestCredentials | undefined = auth.kind === 'memberCookie' ? 'include' : undefined;

  const authHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    if (options.clientKey !== undefined) headers['comandes-client'] = options.clientKey;
    let bearer: string | undefined;
    switch (auth.kind) {
      case 'none':
        break;
      case 'customer':
      case 'pay':
        bearer = await read(auth.token);
        break;
      case 'secret':
        bearer = auth.secretKey;
        break;
      case 'member':
        bearer = (await auth.tokens.get())?.accessToken;
        break;
      case 'memberCookie':
        headers['comandes-csrf'] = '1';
        break;
    }
    if (bearer !== undefined) headers['authorization'] = `Bearer ${bearer}`;
    return headers;
  };

  const send = async (url: string | URL, init: RequestInit): Promise<Response> => {
    try {
      return await options.fetch(String(url), credentials === undefined ? init : { ...init, credentials });
    } catch (error) {
      if (isAbortError(error) || init.signal?.aborted === true) throw error;
      throw new ComandesNetworkError('The comandes API can’t be reached', { cause: error });
    }
  };

  const sendOk = async (url: string | URL, init: RequestInit): Promise<Response> => {
    const response = await send(url, init);
    if (response.status >= 400) throw await errorFromResponse(response, { validation: options.validation });
    return response;
  };

  let generation = 0;
  let refreshing: Promise<boolean> | undefined;
  const refreshSession = (sentAt?: number): Promise<boolean> => {
    if (auth.kind !== 'member' && auth.kind !== 'memberCookie') return Promise.resolve(false);
    if (sentAt !== undefined && sentAt !== generation && refreshing === undefined) return Promise.resolve(true);
    refreshing ??= (async () => {
      try {
        if (auth.kind === 'memberCookie') {
          const refreshed = (await options.refresh(undefined)) === 'cookie';
          if (refreshed) generation += 1;
          return refreshed;
        }
        const current = await auth.tokens.get();
        if (current === undefined) return false;
        const next = await options.refresh(current);
        if (next === undefined || next === 'cookie') {
          await auth.tokens.set(undefined);
          return false;
        }
        await auth.tokens.set(next);
        generation += 1;
        return true;
      } finally {
        refreshing = undefined;
      }
    })();
    return refreshing;
  };

  return {
    baseUrl,
    auth,
    validation: options.validation,
    authHeaders,
    send,
    sendOk,
    sessionGeneration: () => generation,
    refreshSession,
  };
}

const transports = new WeakMap<object, Transport>();

export function registerTransport(client: object, transport: Transport): void {
  transports.set(client, transport);
}

/** The transport of a client made by `createComandesClient`. */
export function transportOf(client: object): Transport {
  const transport = transports.get(client);
  if (transport === undefined) throw new TypeError('Not a client from createComandesClient');
  return transport;
}

/** `/events/{eventId}/stream` with its parameters filled in, under the base URL. */
export function resolvePath(baseUrl: URL, path: string, params: Readonly<Record<string, string>>): URL {
  const filled = path.replaceAll(/\{(\w+)\}/gu, (_match, name: string) => {
    const value = params[name];
    if (value === undefined) throw new TypeError(`Missing the path parameter ${name}`);
    return encodeURIComponent(value);
  });
  return new URL(filled.replace(/^\//u, ''), baseUrl);
}
