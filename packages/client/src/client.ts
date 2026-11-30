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
import { z } from 'zod';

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
import {
  checkValue,
  type Lenient,
  type ValidationIssue,
  type ValidationMode,
  type ValidationSettings,
  validationSettings,
} from './validation.ts';

/**
 * `createComandesClient()`: every operation of the contract as a typed function, `client.orders.create(input,
 * options)`, built on oRPC's OpenAPILink (URLs, query and body encoding from the contract), plus what the contract
 * leaves to clients:
 * - an `Idempotency-Key` on every POST, PUT, PATCH and DELETE, the same on each retry of the call;
 * - retries with backoff on network errors, 429, 502, 503, 504 and `idempotencyKeyInUse`, honouring `Retry-After`;
 *   never on `featureDisabled` (a 503 that means the feature is switched off);
 * - for POST, PUT, PATCH and DELETE, a deadline for the whole call, retries included (see `CALL_DEFAULTS`);
 * - one session refresh and a retry after a 401, for members;
 * - `If-Match`, `Comandes-Acting-Member` and `Comandes-Approval` as call options, with `If-Match` checked where the
 *   contract requires it;
 * - problem+json errors as `ComandesError`, and every response checked against the contract's schema: leniently by
 *   default, so a newer API doesn't break the app (validation.ts).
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
  /** Per attempt. Overrides the client's (`timeoutMs` or `unsafeTimeoutMs`). */
  readonly timeoutMs?: number;
  /**
   * The whole call, retries included. Overrides the client's `deadlineMs`, which only POST, PUT, PATCH and DELETE
   * have; given here, it works for a GET too.
   */
  readonly deadlineMs?: number;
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
    ? ComandesProcedure<InferSchemaInput<I>, Lenient<O>>
    : ComandesProcedures<R[K]>;
};

export type ComandesClient = ComandesProcedures<Contract>;

/** Every operation's output as the client returns it (`Lenient`: enums and unions widened), by path. */
export type ComandesOutputsOf<R> = {
  readonly [K in keyof R]: R[K] extends ContractProcedure<infer _I, infer O, infer _E, infer _M>
    ? Lenient<O>
    : ComandesOutputsOf<R[K]>;
};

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
  /** How long one attempt of a GET may take before it counts as a network error. Default 20 s. */
  readonly timeoutMs?: number;
  /** The same for POST, PUT, PATCH and DELETE. Default 6 s: a fresh attempt beats a stuck connection. */
  readonly unsafeTimeoutMs?: number;
  /**
   * How long a POST, PUT, PATCH or DELETE may take in all, retries included: a person tapped, and is waiting for an
   * answer. Default 15 s. When it's over, the call throws its last error (a timeout is a `ComandesNetworkError` with
   * `timedOut`): the change may still have happened, so send it again later with the same `idempotencyKey`.
   */
  readonly deadlineMs?: number;
  /**
   * `lenient` (the default): a response that doesn't match the contract is returned anyway, parsed where it can be,
   * and reported to `onValidationIssue`. `strict`: it throws `ComandesResponseError`, for tests and CI.
   * Streams and the member socket follow it too (see `subscribeEvents`).
   */
  readonly validation?: ValidationMode;
  /** Something the API sent doesn't match this version's contract: the app is behind the API. Log it. */
  readonly onValidationIssue?: (issue: ValidationIssue) => void;
  /**
   * Also `console.warn` every validation issue. Default: in dev builds of React Native and Expo (`__DEV__`). A Vite app
   * passes `import.meta.env.DEV`.
   */
  readonly devWarnings?: boolean;
  /**
   * Shared devices: the member picked on the name picker, sent with every call that has none of its own. The API
   * needs it on reads too (a shared device's request must name who acts), except the roster, which a tablet reads
   * before anyone has picked a name.
   */
  readonly actingMember?: () => `mem_${string}` | undefined;
  /** Makes idempotency keys. Default: `crypto.randomUUID()`. */
  readonly newIdempotencyKey?: () => string;
}

/**
 * The defaults, chosen for a crowded 5G cell on the night of the Quina: there, a request either answers within a
 * couple of seconds or is stuck on a connection that died (a handover between cells, a NAT that forgot it), and a
 * fresh attempt usually gets through. Retrying a change is safe, since it sends the same `Idempotency-Key`: the
 * server does it once and replays its answer.
 * - A GET: 20 s per attempt, and 3 retries with backoff (up to 0.4 s, 0.8 s and 1.6 s, with jitter). No deadline.
 * - A POST, PUT, PATCH or DELETE (what a person tapped): 6 s per attempt, the same retries, and 15 s for the whole
 *   call, so the tap gets an answer: typically two full attempts and a short third. No attempt starts with less than
 *   1 s left, and no `Retry-After` is waited for past the deadline.
 */
export const CALL_DEFAULTS = {
  timeoutMs: 20_000,
  unsafeTimeoutMs: 6000,
  deadlineMs: 15_000,
  minAttemptMs: 1000,
} as const;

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
function classifyThrown(thrown: unknown, timedOut: boolean, timeout: string, path: readonly string[]): unknown {
  if (thrown instanceof ComandesError || thrown instanceof ComandesResponseError) return thrown;
  if (thrown instanceof ComandesNetworkError) return thrown;
  if (timedOut || isAbortError(thrown)) {
    return new ComandesNetworkError(`No answer within ${timeout}`, { cause: thrown, timedOut: true });
  }
  return new ComandesResponseError(`The response of ${path.join('.')} can’t be read`, { cause: thrown });
}

type Delay = number | 'stop';

function retryDelay(error: unknown, retryIndex: number, retry: Required<RetryOptions>): Delay {
  if (retryIndex >= retry.retries) return 'stop';
  if (error instanceof ComandesNetworkError) return backoffDelay(retryIndex, retry);
  // A 503, but the feature is switched off (payments, pay links, the sheet, Terminal, push): waiting won't help.
  if (error instanceof ComandesError && error.is('featureDisabled')) return 'stop';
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
  const validation: ValidationSettings = validationSettings({
    ...(options.validation === undefined ? {} : { mode: options.validation }),
    ...(options.onValidationIssue === undefined ? {} : { onIssue: options.onValidationIssue }),
    ...(options.devWarnings === undefined ? {} : { warn: options.devWarnings }),
  });

  const transport: Transport = createTransport({
    baseUrl: options.baseUrl,
    ...(options.clientKey === undefined ? {} : { clientKey: options.clientKey }),
    auth,
    fetch,
    validation,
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
    if (callOptions.ifMatch === undefined && headers['if-match'] === undefined && requiresIfMatch(procedure)) {
      throw new TypeError(
        `${path.join('.')} needs \`ifMatch\`: the version you’re changing, as in \`{ ifMatch: order }\`. It’s sent ` +
          'as If-Match, so a change made meanwhile by someone else is refused (versionConflict) instead of overwritten.',
      );
    }
    if (unsafe) headers['idempotency-key'] = idempotencyKeyHeader(callOptions.idempotencyKey ?? makeKey());
    if (callOptions.ifMatch !== undefined) headers['if-match'] = ifMatch(callOptions.ifMatch);
    const actingMember = callOptions.actingMember ?? options.actingMember?.();
    if (actingMember !== undefined) headers['comandes-acting-member'] = actingMember;
    if (callOptions.approval !== undefined) headers['comandes-approval'] = callOptions.approval;
    const fullInput = { ...base, headers };

    const retryOption = callOptions.retry ?? clientRetry;
    const retry: Required<RetryOptions> =
      retryOption === false ? { ...DEFAULT_RETRY, retries: 0 } : { ...DEFAULT_RETRY, ...retryOption };
    const timeoutMs =
      callOptions.timeoutMs ??
      (unsafe
        ? (options.unsafeTimeoutMs ?? CALL_DEFAULTS.unsafeTimeoutMs)
        : (options.timeoutMs ?? CALL_DEFAULTS.timeoutMs));
    const deadlineMs =
      callOptions.deadlineMs ?? (unsafe ? (options.deadlineMs ?? CALL_DEFAULTS.deadlineMs) : undefined);
    const deadlineAt = deadlineMs === undefined ? undefined : Date.now() + deadlineMs;
    const timeLeft = (): number => (deadlineAt === undefined ? Number.POSITIVE_INFINITY : deadlineAt - Date.now());
    const minAttemptMs = Math.min(CALL_DEFAULTS.minAttemptMs, timeoutMs);
    let refreshed = callOptions.refreshing === true;
    let lastError: unknown;

    for (let retryIndex = 0; ;) {
      const left = timeLeft();
      // Only after a session refresh: the deadline passed while it ran.
      if (left <= 0) throw lastError instanceof Error ? lastError : deadlineError(deadlineMs);
      const attemptMs = Math.min(timeoutMs, left);
      const attempt = linkedSignal(callOptions.signal, attemptMs);
      const sentAt = transport.sessionGeneration();
      try {
        const output = await link.call(path, fullInput, { context: {}, signal: attempt.signal });
        return checkOutput(procedure, path, output, validation);
      } catch (thrown) {
        if (callOptions.signal?.aborted === true) throw abortReason(callOptions.signal);
        const timeout =
          attemptMs < timeoutMs ? `the call’s ${String(deadlineMs)} ms deadline` : `${String(attemptMs)} ms`;
        const error = classifyThrown(thrown, attempt.timedOut(), timeout, path);
        lastError = error;
        if (error instanceof ComandesError && error.status === 401 && !refreshed) {
          refreshed = true;
          if (await transport.refreshSession(sentAt)) continue;
        }
        const delay = retryDelay(error, retryIndex, retry);
        if (delay === 'stop' || delay + minAttemptMs > timeLeft()) throw error;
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

function deadlineError(deadlineMs: number | undefined): ComandesNetworkError {
  return new ComandesNetworkError(`No answer within the call’s ${String(deadlineMs)} ms deadline`, { timedOut: true });
}

/** Lenient: returns what it could parse, and reports the rest. Strict: throws. */
function checkOutput(
  procedure: AnyContractProcedure,
  path: readonly string[],
  output: unknown,
  validation: ValidationSettings,
): unknown {
  const schema: unknown = procedure['~orpc'].outputSchema;
  // Every output schema of the contract is a Zod schema; a procedure without one returns what it got.
  if (!(schema instanceof z.core.$ZodType)) return output;
  const { value, issues } = checkValue(schema, output);
  if (issues.length === 0) return value;
  const source = path.join('.');
  validation.report({ source, issues, received: output });
  if (validation.mode === 'strict') {
    throw new ComandesResponseError(`The response of ${source} doesn’t match the contract`, { issues });
  }
  return value;
}

const ifMatchRequired = new WeakMap<AnyContractProcedure, boolean>();

/** Whether the contract requires an `If-Match` header for this procedure (its input's `headers['if-match']`). */
function requiresIfMatch(procedure: AnyContractProcedure): boolean {
  const known = ifMatchRequired.get(procedure);
  if (known !== undefined) return known;
  let required = false;
  const input: unknown = procedure['~orpc'].inputSchema;
  if (input instanceof z.core.$ZodObject) {
    let headers: unknown = input._zod.def.shape['headers'];
    while (headers instanceof z.core.$ZodOptional) headers = headers._zod.def.innerType;
    if (headers instanceof z.core.$ZodObject) {
      const field = headers._zod.def.shape['if-match'];
      required = field !== undefined && field._zod.optin !== 'optional';
    }
  }
  ifMatchRequired.set(procedure, required);
  return required;
}

export { transportOf } from './transport.ts';
