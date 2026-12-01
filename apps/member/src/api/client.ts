/**
 * The one module that knows how the app talks to the API: the shared typed client, `@comandes/client`, built on
 * @comandes/contract. Everything else uses `api` (shaped like the contract: `api.orders.list({ params })`),
 * `toApiError`, and the session helpers here.
 *
 * - Native builds authenticate with the bearer session kept in the secure store; the client refreshes it on a 401,
 *   once for every request waiting, and hands back the new tokens (or `undefined`, which signs out).
 * - The web build uses the API's httpOnly cookie (`credentials: 'include'` plus `Comandes-CSRF: 1`).
 * - On a shared device, `Comandes-Acting-Member` goes with every change once someone picked their name.
 * - Retrying is TanStack Query's job (it also pauses offline), so the client itself doesn't retry.
 *
 * Idempotency-Key, If-Match, the acting member and approvals are call options, not headers:
 *
 *     api.orders.cancel({ params, body }, { idempotencyKey, ifMatch: order, approval })
 */
import { randomUUID } from 'expo-crypto';
import { Platform } from 'react-native';

import {
  ComandesError,
  ComandesNetworkError,
  ComandesResponseError,
  createComandesClient,
  type ComandesClient,
  type MemberTokenStore,
} from '@comandes/client';
import { Problem, Session as SessionSchema } from '@comandes/contract';
import type { MemberId } from '@comandes/domain';

import { setAuthStatus } from '@/auth/auth-store';
import { clearTokens, readTokens, saveSessionTokens, saveTokens } from '@/auth/tokens';

import { apiBase, transport } from './config.ts';
import { ApiError } from './errors.ts';
import { strictClient, type StrictClient } from './strict.ts';
import type { DeviceInput, Session } from './types.ts';

/** The client as the app uses it: every output parsed strictly with the contract's schema (strict.ts). */
export type Api = StrictClient;

// The session ------------------------------------------------------------------------------------------------------

/** Keeps a new session: its tokens on native, the signed-in hint on the web. */
export async function adoptSession(session: Session): Promise<void> {
  await saveSessionTokens(session);
  setAuthStatus('signedIn');
}

/** Forgets the session on this device, without telling the API (it already refused it, or it's unreachable). */
export async function signOutLocally(): Promise<void> {
  await clearTokens();
  setAuthStatus('signedOut');
}

const tokenStore: MemberTokenStore = {
  get: () => {
    const tokens = readTokens();
    return tokens === null ? undefined : { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  },
  set: async (tokens) => {
    if (tokens === undefined) await signOutLocally();
    else await saveTokens(tokens);
  },
};

/**
 * A 401 that reached the app means the session is over: the client already tried to refresh it. On native the token
 * store hears it first; on the web this is how the app learns its cookie expired.
 */
export function noticeSessionError(error: ApiError): void {
  if (error.status === 401 && transport === 'cookie') void signOutLocally();
}

// The client ---------------------------------------------------------------------------------------------------------

let actingMember: MemberId | undefined;

/** On a shared device: the member picked on the name picker, sent with every change until another is picked. */
export function setActingMember(memberId: MemberId | undefined): void {
  actingMember = memberId;
}

export function getActingMember(): MemberId | undefined {
  return actingMember;
}

/**
 * `@comandes/client` itself, which reads responses leniently. Only the live socket (live.ts) uses it directly, and
 * reads each message strictly itself; everything else goes through `api`.
 */
export const lenientClient: ComandesClient = createComandesClient({
  baseUrl: apiBase,
  auth: transport === 'cookie' ? { kind: 'memberCookie' } : { kind: 'member', tokens: tokenStore },
  retry: false,
  actingMember: () => actingMember,
  newIdempotencyKey: randomUUID,
});

export const api: Api = strictClient(lenientClient);

/** A refusal as the log shows it: «soldOut 409: Sold out». The API's English stays in the log (errors.ts). */
function forTheLog(error: ComandesError): string {
  const body = error.problem.code === 'unknown' ? error.problem.body : undefined;
  const code = typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : error.code;
  return `${code} ${String(error.status)}: ${error.detail ?? error.title}`;
}

/** Whatever a call threw, as an `ApiError`. */
export function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (error instanceof ComandesError) {
    const problem = Problem.safeParse(error.problem);
    return new ApiError('problem', forTheLog(error), {
      status: error.status,
      ...(problem.success ? { problem: problem.data } : {}),
      ...(error.requestId === undefined ? {} : { requestId: error.requestId }),
      cause: error,
    });
  }
  if (error instanceof ComandesNetworkError || error instanceof TypeError) {
    return new ApiError('network', error.message, { cause: error });
  }
  if (error instanceof ComandesResponseError) return new ApiError('unexpected', error.message, { cause: error });
  return new ApiError('unexpected', error instanceof Error ? error.message : String(error), { cause: error });
}

// Outside the contract's routes ------------------------------------------------------------------------------------

/** The device as the API registers it at sign-in. */
export function deviceInput(name?: string): DeviceInput {
  const platform = Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web';
  return name === undefined ? { platform } : { platform, name };
}

/**
 * Local development only: `POST /v1/auth/dev-session` signs in as any member by email, without Access. Only
 * `wrangler dev` serves it, so it's outside the contract.
 */
export async function devSignIn(email: string): Promise<Session> {
  let response: Response;
  try {
    response = await fetch(`${apiBase}/auth/dev-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: transport === 'cookie' ? 'include' : 'omit',
      body: JSON.stringify({ email, device: deviceInput(), transport }),
    });
  } catch (cause) {
    throw new ApiError('network', 'No connection', { cause });
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const problem = Problem.safeParse(body);
    throw problem.success
      ? new ApiError(
          'problem',
          `${problem.data.code} ${String(response.status)}: ${problem.data.detail ?? problem.data.title}`,
          {
            status: response.status,
            problem: problem.data,
          },
        )
      : new ApiError('unexpected', `Dev sign-in failed with ${String(response.status)}`, { status: response.status });
  }
  return SessionSchema.parse(body);
}
