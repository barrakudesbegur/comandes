import type { ClientContext } from '@orpc/client';
import {
  type AnyContractProcedure,
  type AnySchema,
  type ContractProcedure,
  getEventIteratorSchemaDetails,
  type InferSchemaInput,
  type InferSchemaOutput,
  isContractProcedure,
} from '@orpc/contract';
import { OpenAPILink } from '@orpc/openapi-client/fetch';

import { contract, type Contract } from '@comandes/contract';

import { ComandesError, ComandesNetworkError, ComandesResponseError } from './errors.ts';
import { idempotencyKeyHeader, ifMatch, newIdempotencyKey, type VersionLike } from './idempotency.ts';
import { abortReason, backoffDelay, DEFAULT_RETRY, linkedSignal, type RetryOptions, sleep } from './retry.ts';
import {
  type ComandesAuth,
  createTransport,
  type FetchLike,
  type MemberTokens,
  registerTransport,
  type Transport,
} from './transport.ts';
import { isAbortError, isRecord } from './util.ts';

/**
 * `createComandesClient()`: every operation of the contract as a typed function, `client.orders.create(input,
 * options)`, built on oRPC's OpenAPILink (URLs, query and body encoding from the contract), plus what the contract
 * leaves to clients:
 * - an `Idempotency-Key` on every POST, PUT, PATCH and DELETE, the same on each retry of the call;
 * - retries with backoff on network errors, 429, 502, 503, 504 and `idempotencyKeyInUse`, honouring `Retry-After`;
 * - one session refresh and a retry after a 401, for members;
 * - `If-Match`, `Comandes-Acting-Member` and `Comandes-Approval` as call options;
 * - problem+json errors as `ComandesError`, and every response checked against the contract's schema.
 * The SSE streams aren't procedures here: use `subscribeEvents()`.
 */

/** Headers the client sets itself, from the call options and the auth. */
type ManagedHeader =
  'idempotency-key' | 'if-match' | 'comandes-acting-member' | 'comandes-approval' | 'comandes-csrf' | 'last-event-id';

type Simplify<T> = { [K in keyof T]: T[K] };
type RequiredKeys<T> = { [K in keyof T]-?: Pick<T, K> extends Required<Pick<T, K>> ? K : never }[keyof T];
/** `z.object({})` infers `Record<string, never>`: an index signature and no keys of its own. */
type IsIndexed<T> = string extends keyof T ? true : false;
type HasKey<T, K extends string> = IsIndexed<T> extends true ? false : K extends keyof T ? true : false;
type AllOptional<T> = IsIndexed<T> extends true ? true : [RequiredKeys<T>] extends [never] ? true : false;
type HeadersOf<I> = NonNullable<I['headers' & keyof I]>;
/** `headers` without the managed ones: required, optional, or gone when nothing is left. */
type HeadersField<H> = [keyof H] extends [never]
  ? unknown
  : AllOptional<H> extends true
    ? { readonly headers?: H }
    : { readonly headers: H };

/** A procedure's input, without the headers the client manages. */
export type CallInput<I> =
  HasKey<I, 'headers'> extends true
    ? Simplify<Omit<I, 'headers'> & HeadersField<Omit<HeadersOf<I>, ManagedHeader>>>
    : I;

export interface CallOptions {
  readonly signal?: AbortSignal;
  /**
   * The key for this call, to reuse one stored with a queued mutation (ADR 0007). Without it, the client makes one
   * per call. Only for POST, PUT, PATCH and DELETE.
   */
  readonly idempotencyKey?: string;
  /** `If-Match`: the version being changed, or what has it (`{ ifMatch: order }`). */
  readonly ifMatch?: VersionLike;
  /** Shared devices: the member picked on the name picker (`Comandes-Acting-Member`). */
  readonly actingMember?: `mem_${string}`;
  /** A one-use manager approval from `client.approvals.create` (`Comandes-Approval`). */
  readonly approval?: `apr_${string}`;
  /** Overrides the client's retry options for this call. `false`: no retries. */
  readonly retry?: RetryOptions | false;
  /** Per attempt. Overrides the client's. */
  readonly timeoutMs?: number;
}

type NeedsIfMatch<I> =
  HasKey<I, 'headers'> extends true ? ('if-match' extends RequiredKeys<HeadersOf<I>> ? true : false) : false;

type ProcedureArgs<I> =
  NeedsIfMatch<I> extends true
    ? [input: CallInput<I>, options: CallOptions & { readonly ifMatch: VersionLike }]
    : AllOptional<CallInput<I>> extends true
      ? [input?: CallInput<I>, options?: CallOptions]
      : [input: CallInput<I>, options?: CallOptions];

export type ComandesProcedure<I, O> = (...args: ProcedureArgs<I>) => Promise<O>;

type IsStream<O> = O extends AsyncIteratorObject<unknown, unknown, void> ? true : false;

type ProcedureKeys<R> = {
  [K in keyof R]: R[K] extends ContractProcedure<infer _I, infer O, infer _E, infer _M>
    ? IsStream<InferSchemaOutput<O>> extends true
      ? never
      : K
    : [keyof ComandesProcedures<R[K]>] extends [never]
      ? never
      : K;
}[keyof R];

/** The typed procedures of a contract router: the same tree, minus the SSE streams. */
export type ComandesProcedures<R> = {
  readonly [K in keyof R as K extends ProcedureKeys<R> ? K : never]: R[K] extends ContractProcedure<
    infer I,
    infer O,
    infer _E,
    infer _M
  >
    ? ComandesProcedure<InferSchemaInput<I>, InferSchemaOutput<O>>
    : ComandesProcedures<R[K]>;
};

export type ComandesClient = ComandesProcedures<Contract>;

export interface ComandesClientOptions {
  /** The API's base URL, with its version: `https://comandes.barrakudesbegur.org/v1`. */
  readonly baseUrl: string | URL;
  /**
   * The app's publishable key (`cpk_…`), sent as `Comandes-Client`. Customer-facing apps on another origin (quina's
   * player) need it; servers with a secret key and comandes' own apps don't.
   */
  readonly clientKey?: `cpk_${string}`;
  readonly auth?: ComandesAuth;
  /** Default: the global fetch. In React Native, pass `fetch` from `expo/fetch`, which can stream (for SSE). */
  readonly fetch?: FetchLike;
  readonly retry?: RetryOptions | false;
  /** How long one attempt may take before it counts as a network error. Default 20 s. */
  readonly timeoutMs?: number;
  /** Shared devices: the member picked on the name picker, sent with every unsafe call that has none of its own. */
  readonly actingMember?: () => `mem_${string}` | undefined;
  /** Makes idempotency keys. Default: `crypto.randomUUID()`. */
  readonly newIdempotencyKey?: () => string;
}

const DEFAULT_TIMEOUT_MS = 20_000;
const RETRY_STATUSES = new Set([429, 502, 503, 504]);

function stringHeaders(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
  );
}

/** Copies a `Request` into a URL and an init, which every fetch accepts (`expo/fetch` doesn't take a `Request`). */
async function requestInit(request: Request): Promise<RequestInit> {
  const init: RequestInit = { method: request.method, headers: request.headers, signal: request.signal };
  if (request.method === 'GET' || request.method === 'HEAD') return init;
  const type = request.headers.get('content-type') ?? '';
  const body = type.startsWith('multipart/') ? await request.blob() : await request.text();
  return typeof body === 'string' && body === '' ? init : { ...init, body };
}

/**
 * What a failed attempt becomes: our errors as they are, a timeout as a network error, and anything oRPC threw (a
 * success body that isn't JSON, say) as a `ComandesResponseError`.
 */
function classifyThrown(thrown: unknown, timedOut: boolean, timeoutMs: number, path: readonly string[]): unknown {
  if (thrown instanceof ComandesError || thrown instanceof ComandesResponseError) return thrown;
  if (thrown instanceof ComandesNetworkError) return thrown;
  if (timedOut || isAbortError(thrown)) {
    return new ComandesNetworkError(`No answer within ${String(timeoutMs)} ms`, { cause: thrown, timedOut: true });
  }
  return new ComandesResponseError(`The response of ${path.join('.')} can’t be read`, { cause: thrown });
}

type Delay = number | 'stop';

function retryDelay(error: unknown, retryIndex: number, retry: Required<RetryOptions>): Delay {
  if (retryIndex >= retry.retries) return 'stop';
  if (error instanceof ComandesNetworkError) return backoffDelay(retryIndex, retry);
  if (error instanceof ComandesError && (RETRY_STATUSES.has(error.status) || error.is('idempotencyKeyInUse'))) {
    const wait = error.retryAfterMs ?? backoffDelay(retryIndex, retry);
    return wait > retry.maxRetryAfterMs ? 'stop' : wait;
  }
  return 'stop';
}

/** Creates the client. Nothing is sent until a procedure is called. */
export function createComandesClient(options: ComandesClientOptions): ComandesClient {
  const fetch: FetchLike = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const auth: ComandesAuth = options.auth ?? { kind: 'none' };
  const clientRetry = options.retry;
  const makeKey = options.newIdempotencyKey ?? newIdempotencyKey;

  const transport: Transport = createTransport({
    baseUrl: options.baseUrl,
    ...(options.clientKey === undefined ? {} : { clientKey: options.clientKey }),
    auth,
    fetch,
    refresh: async (current: MemberTokens | undefined) => {
      try {
        const session = await call(
          ['auth', 'refresh'],
          { body: current === undefined ? {} : { refreshToken: current.refreshToken } },
          { refreshing: true },
        );
        if (!isRecord(session)) return undefined;
        if (session['transport'] === 'cookie') return 'cookie';
        const { accessToken, refreshToken } = session;
        return typeof accessToken === 'string' && typeof refreshToken === 'string'
          ? { accessToken, refreshToken }
          : undefined;
      } catch (error) {
        if (error instanceof ComandesError && (error.status === 401 || error.status === 403)) return undefined;
        throw error;
      }
    },
  });

  const link = new OpenAPILink<ClientContext>(contract, {
    url: transport.baseUrl.href,
    headers: () => transport.authHeaders(),
    fetch: async (request) => transport.sendOk(request.url, await requestInit(request)),
  });

  async function call(path: readonly string[], input: unknown, callOptions: InternalCallOptions): Promise<unknown> {
    const procedure = procedureAt(path);
    const method = procedure['~orpc'].route.method ?? 'POST';
    const unsafe = method !== 'GET' && method !== 'HEAD';
    const base = isRecord(input) ? input : {};
    const headers = stringHeaders(base['headers']);
    if (unsafe) headers['idempotency-key'] = idempotencyKeyHeader(callOptions.idempotencyKey ?? makeKey());
    if (callOptions.ifMatch !== undefined) headers['if-match'] = ifMatch(callOptions.ifMatch);
    const actingMember = callOptions.actingMember ?? (unsafe ? options.actingMember?.() : undefined);
    if (actingMember !== undefined) headers['comandes-acting-member'] = actingMember;
    if (callOptions.approval !== undefined) headers['comandes-approval'] = callOptions.approval;
    const fullInput = { ...base, headers };

    const retryOption = callOptions.retry ?? clientRetry;
    const retry: Required<RetryOptions> =
      retryOption === false ? { ...DEFAULT_RETRY, retries: 0 } : { ...DEFAULT_RETRY, ...retryOption };
    const timeoutMs = callOptions.timeoutMs ?? options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let refreshed = callOptions.refreshing === true;

    for (let retryIndex = 0; ;) {
      const attempt = linkedSignal(callOptions.signal, timeoutMs);
      const sentAt = transport.sessionGeneration();
      try {
        const output = await link.call(path, fullInput, { context: {}, signal: attempt.signal });
        return await checkOutput(procedure, path, output);
      } catch (thrown) {
        if (callOptions.signal?.aborted === true) throw abortReason(callOptions.signal);
        const error = classifyThrown(thrown, attempt.timedOut(), timeoutMs, path);
        if (error instanceof ComandesError && error.status === 401 && !refreshed) {
          refreshed = true;
          if (await transport.refreshSession(sentAt)) continue;
        }
        const delay = retryDelay(error, retryIndex, retry);
        if (delay === 'stop') throw error;
        retryIndex += 1;
        await sleep(delay, callOptions.signal);
      } finally {
        attempt.dispose();
      }
    }
  }

  const client = buildRouter(contract, [], (path, input, callOptions) => call(path, input, callOptions ?? {}));
  registerTransport(client, transport);
  // Built from the contract just above, one function per procedure: exactly the shape ComandesProcedures describes.
  return client as ComandesClient;
}

interface InternalCallOptions extends CallOptions {
  /** This call is the session refresh itself: a 401 doesn't refresh again. */
  readonly refreshing?: boolean;
}

function procedureAt(path: readonly string[]): AnyContractProcedure {
  let node: unknown = contract;
  for (const key of path) node = isRecord(node) ? node[key] : undefined;
  if (!isContractProcedure(node)) throw new TypeError(`No procedure at ${path.join('.')}`);
  return node;
}

function isStreamProcedure(procedure: AnyContractProcedure): boolean {
  const schema: unknown = procedure['~orpc'].outputSchema;
  return isSchema(schema) && getEventIteratorSchemaDetails(schema) !== undefined;
}

type Caller = (path: readonly string[], input: unknown, options: CallOptions | undefined) => Promise<unknown>;

function buildRouter(router: Record<string, unknown>, path: readonly string[], caller: Caller): object {
  const entries: [string, unknown][] = [];
  for (const [key, child] of Object.entries(router)) {
    const childPath = [...path, key];
    if (isContractProcedure(child)) {
      if (isStreamProcedure(child)) continue;
      entries.push([key, (input?: unknown, options?: CallOptions) => caller(childPath, input, options)]);
    } else if (isRecord(child)) {
      const nested = buildRouter(child, childPath, caller);
      if (Object.keys(nested).length > 0) entries.push([key, nested]);
    }
  }
  return Object.freeze(Object.fromEntries(entries));
}

function isSchema(value: unknown): value is AnySchema {
  return isRecord(value) && '~standard' in value;
}

async function checkOutput(
  procedure: AnyContractProcedure,
  path: readonly string[],
  output: unknown,
): Promise<unknown> {
  const schema: unknown = procedure['~orpc'].outputSchema;
  if (!isSchema(schema)) return output;
  const result = await schema['~standard'].validate(output);
  if (result.issues === undefined) return result.value;
  throw new ComandesResponseError(`The response of ${path.join('.')} doesn’t match the contract`, {
    issues: result.issues.map((issue) => ({
      message: issue.message,
      ...(issue.path === undefined
        ? {}
        : { path: issue.path.map((segment) => (typeof segment === 'object' ? segment.key : segment)) }),
    })),
  });
}

export { transportOf } from './transport.ts';
