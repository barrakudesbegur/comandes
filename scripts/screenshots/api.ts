// A small client for the screenshot stack's local API: the dev login, the seed, and the calls that build the night.
// Only what the script reads is parsed (loose Zod schemas); the API validates everything it's sent.
import { randomUUID } from 'node:crypto';

import { z } from 'zod';

const Problem = z.looseObject({ code: z.string().optional(), detail: z.string().optional() });

/** An answer that wasn't 2xx, with the problem's code. Problem details carry no secrets. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(method: string, path: string, status: number, body: unknown) {
    const problem = Problem.safeParse(body);
    const code = problem.success ? problem.data.code : undefined;
    const detail = problem.success ? (problem.data.detail ?? '') : '';
    super(`${method} ${path} answered ${String(status)} ${code ?? ''} ${detail}`.trim());
    this.status = status;
    this.code = code;
  }
}

export interface CallOptions {
  readonly body?: unknown;
  /** The resource's version, sent as `If-Match`. */
  readonly ifMatch?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Who calls: a member's bearer token, a customer's token (from the customer app's origin), or nobody. */
export type Caller =
  | { readonly kind: 'member'; readonly token: string }
  | { readonly kind: 'customer'; readonly token: string | undefined }
  | { readonly kind: 'none' };

export class Api {
  readonly origin: string;

  constructor(origin: string) {
    this.origin = origin;
  }

  async call<T extends z.ZodType>(
    schema: T,
    caller: Caller,
    method: string,
    path: string,
    options: CallOptions = {},
  ): Promise<z.output<T>> {
    const headers = new Headers(options.headers);
    if (caller.kind === 'member') headers.set('authorization', `Bearer ${caller.token}`);
    if (caller.kind === 'customer') {
      // The customer app is the API's own origin: a same-origin request is how the API knows it.
      headers.set('origin', this.origin);
      if (caller.token !== undefined) headers.set('authorization', `Bearer ${caller.token}`);
    }
    if (method !== 'GET') headers.set('idempotency-key', randomUUID());
    if (options.ifMatch !== undefined) headers.set('if-match', `"${String(options.ifMatch)}"`);
    if (options.body !== undefined) headers.set('content-type', 'application/json');
    const response = await fetch(`${this.origin}/v1${path}`, {
      method,
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const json: unknown = response.status === 204 ? {} : await response.json().catch(() => undefined);
    if (!response.ok) throw new ApiError(method, path, response.status, json);
    return schema.parse(json);
  }

  async healthy(): Promise<boolean> {
    try {
      return (await fetch(`${this.origin}/v1/health`)).ok;
    } catch {
      return false;
    }
  }
}

export const Session = z.looseObject({
  accessToken: z.string(),
  member: z.looseObject({ id: z.string(), admin: z.boolean() }),
});

const Line = z.looseObject({ id: z.string() });

export const Order = z.looseObject({
  id: z.string(),
  number: z.number().optional(),
  status: z.string(),
  version: z.number(),
  lines: z.array(Line),
  money: z.looseObject({ balanceCents: z.number() }),
});
export type Order = z.output<typeof Order>;

export const OrderCreated = z.looseObject({
  order: Order,
  customer: z.looseObject({ token: z.string() }).optional(),
});
