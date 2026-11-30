import { ValidationError } from '@orpc/contract';
import { ORPCError } from '@orpc/server';
import type { z } from 'zod';

import { isProblemCode, PROBLEMS, toProblemBody } from '@comandes/contract';
import type { DomainProblem, ProblemCode, ValidationIssue } from '@comandes/domain';

/**
 * Errors are problem+json (RFC 9457) with the contract's stable codes and types (packages/contract › problems).
 *
 * Everything in the Worker and the EventRoom throws an `ApiProblem` (an `ORPCError`, so oRPC procedures can throw it
 * as is). Anything else that escapes becomes `internal`, logged with the request id and never shown to the client.
 */
export class ApiProblem extends ORPCError<ProblemCode, Record<string, unknown>> {
  constructor(code: ProblemCode, data: Record<string, unknown> = {}, detail?: string) {
    const definition: { readonly status: number; readonly title: string } = PROBLEMS[code];
    super(code, {
      defined: true,
      status: definition.status,
      message: detail ?? definition.title,
      data,
    });
  }

  /** A plain copy for crossing the Durable Object RPC boundary (errors lose their class there). */
  toWire(): WireProblem {
    return { problem: true, code: this.code, data: this.data, detail: this.message };
  }
}

export interface WireProblem {
  readonly problem: true;
  readonly code: ProblemCode;
  readonly data: Record<string, unknown>;
  readonly detail: string;
}

export function isWireProblem(value: unknown): value is WireProblem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'problem' in value &&
    value.problem === true &&
    'code' in value &&
    typeof value.code === 'string' &&
    isProblemCode(value.code)
  );
}

export function fromWire(wire: WireProblem): ApiProblem {
  return new ApiProblem(wire.code, wire.data, wire.detail);
}

/** A domain rule's problem, as the API's problem with the same code and fields. */
export function fromDomainProblem(problem: DomainProblem): ApiProblem {
  const { code, ...data } = problem;
  return new ApiProblem(code, data);
}

export function validationProblem(issues: readonly ValidationIssue[]): ApiProblem {
  return new ApiProblem('validation', { issues: issues.length === 0 ? [{ path: [], message: 'Not valid' }] : issues });
}

export function zodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.map((part) => (typeof part === 'symbol' ? String(part) : part)),
    message: issue.message,
  }));
}

/** oRPC's own errors (`BAD_REQUEST` with a `ValidationError`, `NOT_FOUND`…) as our problems. */
export function toApiProblem(error: unknown): ApiProblem | undefined {
  if (error instanceof ApiProblem) return error;
  if (!(error instanceof ORPCError)) return undefined;
  const code: unknown = error.code;
  if (typeof code === 'string' && isProblemCode(code)) {
    const data: unknown = error.data;
    return new ApiProblem(code, typeof data === 'object' && data !== null ? { ...data } : {}, error.message);
  }
  if (error.code === 'BAD_REQUEST' && error.cause instanceof ValidationError) {
    // A required `Idempotency-Key` that wasn't sent is its own problem, not a validation one.
    const missingKey = error.cause.issues.some(
      (issue) =>
        issue.path?.length === 2 &&
        issue.path.map((part) => (typeof part === 'object' ? part.key : part)).join('.') ===
          'headers.idempotency-key' &&
        issue.message.includes('undefined'),
    );
    if (missingKey) return new ApiProblem('idempotencyKeyMissing');
    // So is a required `If-Match` that wasn't sent (428, the contract's promise for guarded writes).
    const missingIfMatch = error.cause.issues.some(
      (issue) =>
        issue.path?.length === 2 &&
        issue.path.map((part) => (typeof part === 'object' ? part.key : part)).join('.') === 'headers.if-match' &&
        issue.message.includes('undefined'),
    );
    if (missingIfMatch) return new ApiProblem('preconditionRequired');
    return validationProblem(
      error.cause.issues.map((issue) => ({
        path: (issue.path ?? []).map((part) => {
          const key = typeof part === 'object' ? part.key : part;
          return typeof key === 'number' ? key : String(key);
        }),
        message: issue.message,
      })),
    );
  }
  switch (error.code) {
    case 'BAD_REQUEST':
      return validationProblem([{ path: [], message: error.message }]);
    case 'UNAUTHORIZED':
      return new ApiProblem('unauthorized');
    case 'FORBIDDEN':
      return new ApiProblem('forbidden');
    case 'NOT_FOUND':
    case 'METHOD_NOT_SUPPORTED':
      return new ApiProblem('notFound');
    case 'TOO_MANY_REQUESTS':
      return new ApiProblem('rateLimited', { retryAfterSeconds: 60 });
    default:
      return undefined;
  }
}

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/** The problem+json response for a problem. */
export function problemResponse(
  problem: ApiProblem,
  context: { readonly instance?: string; readonly requestId?: string } = {},
  headers: HeadersInit = {},
): Response {
  const body = toProblemBody(
    { code: problem.code, status: problem.status, message: problem.message, data: problem.data },
    context,
  );
  const response = Response.json(body, { status: problem.status, headers });
  response.headers.set('content-type', PROBLEM_CONTENT_TYPE);
  if (problem.code === 'rateLimited') {
    const retry = problem.data['retryAfterSeconds'];
    response.headers.set('retry-after', String(typeof retry === 'number' ? retry : 60));
  }
  return response;
}

export function internalProblem(): ApiProblem {
  return new ApiProblem('internal');
}
