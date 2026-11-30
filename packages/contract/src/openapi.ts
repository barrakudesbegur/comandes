import { type AnyContractProcedure, type AnyContractRouter, isContractProcedure, type OpenAPI } from '@orpc/contract';
import { OpenAPIGenerator } from '@orpc/openapi';
import { ZodToJsonSchemaConverter } from '@orpc/zod/zod4';
import { z } from 'zod';

import {
  ORDER_WEBHOOK_EVENT_TYPES,
  PROBLEM_CODES,
  type ProblemCode,
  WEBHOOK_EVENT_TYPES,
  WEBHOOK_HEADERS,
} from '@comandes/domain';

import { TAGS } from './base.ts';
import { contract } from './contract.ts';
import { type AuthKind, type RouteMeta, SECURITY_SCHEMES, securityFor } from './http.ts';
import { isProblemCode, Problem, PROBLEMS } from './problems.ts';
import { MemberPushData, MemberSocketMessage } from './realtime/live.ts';
import { EventWebhook, MenuEntryWebhook, OrderWebhook, TestWebhook, WebhookPayload } from './realtime/webhooks.ts';
import { components } from './registry.ts';

/**
 * Schemas that no operation uses but the document describes (webhooks, the WebSocket), named here so their modules
 * are always loaded: the components are whatever has been registered.
 */
export const DOCUMENTED_SCHEMAS = {
  WebhookPayload,
  OrderWebhook,
  MenuEntryWebhook,
  EventWebhook,
  TestWebhook,
  Problem,
  MemberSocketMessage,
  MemberPushData,
};

/**
 * The member WebSocket isn't in the contract's routes (the Worker upgrades it before oRPC sees the request), so the
 * document describes it by hand, marked `x-comandes-websocket`.
 */
export const LIVE_SOCKET_PATH = '/events/{eventId}/live';

interface SocketExtensions {
  'x-comandes-access'?: string;
  'x-comandes-websocket'?: unknown;
}

function liveSocket(): OpenAPI.PathItemObject<SocketExtensions> {
  const problem = (name: string) => ({
    'application/problem+json': { schema: { $ref: `#/components/schemas/${name}` } },
  });
  return {
    get: {
      operationId: 'openMemberLive',
      summary: 'Open the member WebSocket',
      description: [
        'Upgrades to a WebSocket. The server sends JSON text frames, each a `MemberSocketMessage`: first a `snapshot`, or',
        '`resumed` when `lastEventId` let it catch up, then one delta per change. Each delta’s `prevSeq` is the `seq` of the',
        'message before it on this socket; if it isn’t the last one you got, reconnect for a fresh snapshot. Keep-alive is',
        'plain text: send `ping`, get `pong`. Changes go through REST: the socket only carries them out.',
        '',
        '**Auth:** a stream ticket for `live` (`?ticket=`), a member session, or the member cookie.',
      ].join('\n'),
      tags: ['Streams'],
      security: securityFor(['ticket', 'member']),
      parameters: [
        { name: 'eventId', in: 'path', required: true, schema: { $ref: '#/components/schemas/EventId' } },
        {
          name: 'ticket',
          in: 'query',
          required: false,
          description: 'A `live` stream ticket, for browsers.',
          schema: { $ref: '#/components/schemas/StreamTicket' },
        },
        {
          name: 'lastEventId',
          in: 'query',
          required: false,
          description:
            'The last `seq` this client has. Without it, or when it’s too old, the socket opens with a snapshot.',
          schema: { type: 'string', pattern: '^\\d+$' },
        },
      ],
      responses: {
        '101': { description: 'Switching to the WebSocket protocol.' },
        '401': { description: '`unauthorized`', content: problem('UnauthorizedProblem') },
        '403': { description: '`forbidden`', content: problem('ForbiddenProblem') },
      },
      'x-comandes-access': 'everyday',
      'x-comandes-websocket': {
        serverMessages: { $ref: '#/components/schemas/MemberSocketMessage' },
        clientMessages: 'Plain text `ping`, answered with `pong`.',
      },
    },
  };
}

/**
 * Builds the API description from the contract:
 * - `openapi.json`: OpenAPI 3.1, the contract clients are generated from;
 * - `openapi-3.2.json`: the same in OpenAPI 3.2, where SSE responses describe each event with `itemSchema`.
 * Both are pure functions of the source, so the files are stable and a test compares them.
 */

export const API_VERSION = '1.0.0';

export const SERVERS = [
  { url: 'https://comandes.barrakudesbegur.org/v1', description: 'Production' },
  { url: 'http://localhost:8787/v1', description: 'Local development (wrangler dev)' },
];

const DESCRIPTION = `Orders and payments for Barrakudes’ events.

- **Money** is in integer euro cents, VAT included (\`priceCents\`, \`amountCents\`).
- **Ids** are prefixed ULIDs (\`ord_…\`); treat them as opaque. Table ids are 5-character codes printed in QR links.
- **Times** are ISO 8601 in UTC. JSON fields are camelCase.
- **Absent, never null:** a field that has no value is left out of responses. In \`PATCH\` bodies, \`null\` clears an
  optional field.
- **Unions** carry a \`kind\` (or \`type\`, \`method\`, \`code\`) field saying which shape it is.
- **Errors** are problem+json (RFC 9457) with a stable \`code\`; \`type\` is \`https://comandes.barrakudesbegur.org/problems/<code>\`.
- **Idempotency:** every POST that creates something (orders, payments, refunds, approvals) needs an
  \`Idempotency-Key\`. Keys are kept 24 h.
- **Concurrency:** writes that depend on what you read carry \`If-Match\` with the resource’s \`version\`.
- **Lists** use cursor pagination: \`?cursor=…&limit=…\`.
- **Live updates:** SSE streams for customers and boards, a WebSocket for members, and webhooks (Standard
  Webhooks) for servers, all ordered by the event log’s \`seq\`.
- **Within /v1, changes only add things.**`;

function pascal(code: string): string {
  return code.charAt(0).toUpperCase() + code.slice(1);
}

function problemRef(code: ProblemCode): { $ref: string } {
  return { $ref: `#/components/schemas/${pascal(code)}Problem` };
}

/**
 * The schema converter, with two additions:
 * - a component described in place (`Order.meta({ description })`) is a clone sharing the component's definition, so
 *   it becomes `{ $ref, description }` instead of a copy of the component;
 * - discriminated unions become `oneOf` with a `discriminator`, so generators make tagged unions.
 */
const converter = new ZodToJsonSchemaConverter({
  maxStructureDepth: 40,
  interceptors: [
    (interceptor) => {
      const { schema, options } = interceptor;
      const match = options.components?.find(
        (candidate) =>
          candidate.schema !== schema &&
          candidate.schema instanceof z.ZodType &&
          candidate.schema.def === schema._zod.def &&
          candidate.allowedStrategies.includes(options.strategy),
      );
      if (match !== undefined) {
        const description = z.globalRegistry.get(schema)?.description;
        return [match.required, { $ref: match.ref, ...(description === undefined ? {} : { description }) }];
      }
      const [required, json] = interceptor.next();
      if (schema instanceof z.ZodDiscriminatedUnion && Array.isArray(json.anyOf)) {
        const { anyOf, ...rest } = json;
        return [required, { ...rest, oneOf: anyOf, discriminator: { propertyName: schema.def.discriminator } }];
      }
      return [required, json];
    },
  ],
});

function headerName(name: string): string {
  if (name === 'etag') return 'ETag';
  return name
    .split('-')
    .map((part) => (part === 'id' ? 'ID' : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('-');
}

interface ProcedureEntry {
  readonly path: readonly string[];
  readonly procedure: AnyContractProcedure;
}

export function listProcedures(router: AnyContractRouter, path: readonly string[] = []): readonly ProcedureEntry[] {
  if (isContractProcedure(router)) return [{ path, procedure: router }];
  return Object.entries(router).flatMap(([key, child]: [string, AnyContractRouter]) =>
    listProcedures(child, [...path, key]),
  );
}

function metaOf(procedure: AnyContractProcedure): RouteMeta {
  const meta: unknown = procedure['~orpc'].meta;
  if (typeof meta === 'object' && meta !== null && 'auth' in meta && Array.isArray(meta.auth)) {
    return meta as RouteMeta; // Checked above: route meta always comes from `operation()`.
  }
  return { auth: [] };
}

type Operation = OpenAPI.OperationObject & Record<string, unknown>;
const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'] as const;

function* operationsOf(document: OpenAPI.Document): Generator<Operation> {
  for (const [, op] of methodsOf(document)) yield op;
}

function* methodsOf(document: OpenAPI.Document): Generator<[(typeof METHODS)[number], Operation]> {
  for (const pathItem of Object.values(document.paths ?? {})) {
    if (pathItem === undefined) continue;
    for (const method of METHODS) {
      const op: OpenAPI.OperationObject | undefined = pathItem[method];
      if (op !== undefined) yield [method, op];
    }
  }
}

const UNSAFE_METHODS = new Set<string>(['post', 'put', 'patch', 'delete']);

const OPTIONAL_IDEMPOTENCY_KEY: OpenAPI.ParameterObject = {
  name: 'Idempotency-Key',
  in: 'header',
  required: false,
  description:
    'Optional here. Accepted on every POST, PUT, PATCH and DELETE: a retry with the same key gets the stored response ' +
    'replayed instead of doing it twice.',
  schema: { $ref: '#/components/schemas/IdempotencyKey' },
};

/** Problems sent with `Retry-After`. */
const RETRY_AFTER_CODES = new Set<ProblemCode>(['rateLimited', 'paymentProviderUnavailable', 'idempotencyKeyInUse']);

const RETRY_AFTER: OpenAPI.HeaderObject = {
  description: 'Seconds to wait before trying again.',
  schema: { type: 'integer', minimum: 1 },
};

function describeAuth(auth: readonly AuthKind[]): string {
  const words: Record<AuthKind, string> = {
    public: 'no credentials',
    client: 'a client key',
    customer: 'a client key and a customer token',
    pay: 'a pay token',
    member: 'a member session',
    secret: 'a secret key',
    ticket: 'a stream ticket (`?ticket=`)',
  };
  return `**Auth:** ${auth.map((kind) => words[kind]).join(', or ')}.`;
}

/** Everything the generator can't infer: security, problem+json, header spelling, webhooks, the WebSocket. */
function finish(document: OpenAPI.Document): OpenAPI.Document {
  const byOperationId = new Map(
    listProcedures(contract).map(({ procedure }) => [procedure['~orpc'].route.operationId, procedure]),
  );
  for (const [method, op] of methodsOf(document)) {
    const procedure = op.operationId === undefined ? undefined : byOperationId.get(op.operationId);
    if (procedure === undefined) continue;
    const meta = metaOf(procedure);
    op.security = securityFor(meta.auth);
    op.description = [op.description, describeAuth(meta.auth)].filter((part) => part !== undefined).join('\n\n');
    if (meta.access !== undefined) op['x-comandes-access'] = meta.access;
    if (meta.quina === true) op['x-comandes-quina'] = true;
    for (const parameter of op.parameters ?? []) {
      if ('$ref' in parameter) continue;
      tidyParameter(document, parameter);
    }
    const hasKey = (op.parameters ?? []).some(
      (parameter) => 'name' in parameter && parameter.name === 'Idempotency-Key',
    );
    if (UNSAFE_METHODS.has(method) && !hasKey) op.parameters = [...(op.parameters ?? []), OPTIONAL_IDEMPOTENCY_KEY];
    for (const [status, response] of Object.entries(op.responses ?? {})) {
      if ('$ref' in response) continue;
      if (response.headers !== undefined) {
        response.headers = Object.fromEntries(
          Object.entries(response.headers).map(([name, header]) => [headerName(name), header]),
        );
      }
      if (Number(status) < 400) continue;
      const media = response.content?.['application/json'];
      if (media !== undefined && response.content !== undefined) {
        response.content = { 'application/problem+json': media };
      }
      const codes = PROBLEM_CODES.filter((code) => PROBLEMS[code].status === Number(status) && mentions(media, code));
      response.description =
        codes.length === 0 ? status : codes.map((code) => `\`${code}\`: ${PROBLEMS[code].title}`).join('. ');
      if (codes.some((code) => RETRY_AFTER_CODES.has(code))) response.headers = { 'Retry-After': RETRY_AFTER };
    }
  }
  const finished = {
    ...document,
    paths: { ...document.paths, [LIVE_SOCKET_PATH]: liveSocket() },
    webhooks: webhooks(),
  };
  return { ...finished, components: { ...finished.components, schemas: reachableSchemas(finished) } };
}

/**
 * The components the document uses, sorted by name: those referenced from the paths and webhooks, the documented
 * ones, and everything they reference. So the file never depends on which modules happened to be loaded.
 */
function reachableSchemas(document: OpenAPI.Document & { webhooks: unknown }): Record<string, OpenAPI.SchemaObject> {
  const all = document.components?.schemas ?? {};
  const seen = new Set<string>(Object.keys(DOCUMENTED_SCHEMAS));
  const queue = [...refNames([document.paths, document.webhooks]), ...seen];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    seen.add(name);
    for (const inner of refNames(all[name])) if (!seen.has(inner)) queue.push(inner);
  }
  return Object.fromEntries(
    Object.entries(all)
      .filter(([name]) => seen.has(name))
      .sort(([a], [b]) => a.localeCompare(b, 'en')),
  );
}

function refNames(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) refNames(item, found);
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, inner] of Object.entries(value)) {
      if (key === '$ref' && typeof inner === 'string') found.push(inner.replace('#/components/schemas/', ''));
      else refNames(inner, found);
    }
  }
  return found;
}

/**
 * Parameters read better with their description on the parameter, header names in their usual spelling, and
 * primitive query values in the default `form` style (oRPC marks every `$ref` as `deepObject`).
 */
function tidyParameter(document: OpenAPI.Document, parameter: OpenAPI.ParameterObject): void {
  if (parameter.in === 'header') parameter.name = headerName(parameter.name);
  const schema: unknown = parameter.schema;
  if (
    typeof schema === 'object' &&
    schema !== null &&
    'description' in schema &&
    typeof schema.description === 'string'
  ) {
    parameter.description = schema.description;
    const { description: _description, ...rest } = schema;
    parameter.schema = rest;
  }
  delete parameter.allowEmptyValue;
  if (parameter.in !== 'query') return;
  if (parameter.style === 'deepObject' && isPrimitiveOrArrayOfPrimitives(document, parameter.schema)) {
    delete parameter.style;
    delete parameter.explode;
  }
  if (parameter.allowReserved === true) delete parameter.allowReserved;
}

function resolve(document: OpenAPI.Document, schema: unknown): unknown {
  if (typeof schema === 'object' && schema !== null && '$ref' in schema && typeof schema.$ref === 'string') {
    const name = schema.$ref.replace('#/components/schemas/', '');
    return document.components?.schemas?.[name];
  }
  return schema;
}

function isPrimitiveOrArrayOfPrimitives(document: OpenAPI.Document, schema: unknown): boolean {
  const resolved = resolve(document, schema);
  if (typeof resolved !== 'object' || resolved === null) return false;
  if ('anyOf' in resolved && Array.isArray(resolved.anyOf)) {
    return resolved.anyOf.every((branch: unknown) => isPrimitiveOrArrayOfPrimitives(document, branch));
  }
  if ('type' in resolved && resolved.type === 'array') {
    return 'items' in resolved && isPrimitiveOrArrayOfPrimitives(document, resolved.items);
  }
  if ('enum' in resolved || 'const' in resolved) return true;
  return 'type' in resolved && ['string', 'number', 'integer', 'boolean'].includes(String(resolved.type));
}

function mentions(media: OpenAPI.MediaTypeObject | undefined, code: ProblemCode): boolean {
  return media !== undefined && JSON.stringify(media.schema).includes(`/${pascal(code)}Problem"`);
}

function webhooks(): Record<string, OpenAPI.PathItemObject> {
  const headers: OpenAPI.ParameterObject[] = [
    {
      name: WEBHOOK_HEADERS.id,
      in: 'header',
      required: true,
      schema: { $ref: '#/components/schemas/WebhookMessageId' },
      description: 'The same on every retry: drop duplicates by it.',
    },
    {
      name: WEBHOOK_HEADERS.timestamp,
      in: 'header',
      required: true,
      schema: { type: 'string', pattern: '^\\d{1,12}$' },
      description: 'Unix seconds. Refuse ones more than 5 minutes off.',
    },
    {
      name: WEBHOOK_HEADERS.signature,
      in: 'header',
      required: true,
      schema: { type: 'string' },
      description: 'Space-separated `v1,<base64>` HMAC-SHA256 signatures of `{webhook-id}.{webhook-timestamp}.{body}`.',
    },
  ];
  const schemaFor = (type: string): keyof typeof DOCUMENTED_SCHEMAS => {
    if ((ORDER_WEBHOOK_EVENT_TYPES as readonly string[]).includes(type)) return 'OrderWebhook';
    if (type === 'menu.entry_updated') return 'MenuEntryWebhook';
    if (type === 'event.updated') return 'EventWebhook';
    return 'TestWebhook';
  };
  return Object.fromEntries(
    WEBHOOK_EVENT_TYPES.map((type) => [
      type,
      {
        post: {
          operationId: `webhook${type.split(/[._]/u).map(pascal).join('')}`,
          summary: `\`${type}\``,
          tags: ['Webhooks'],
          parameters: headers,
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  allOf: [
                    { $ref: `#/components/schemas/${schemaFor(type)}` },
                    { type: 'object', properties: { type: { const: type } } },
                  ],
                },
              },
            },
          },
          responses: {
            '200': { description: 'Received. Any 2xx counts; anything else is retried with backoff for about 24 h.' },
          },
        },
      },
    ]),
  );
}

/** The OpenAPI 3.1 document. */
export async function buildOpenApi(): Promise<OpenAPI.Document> {
  const generator = new OpenAPIGenerator({ schemaConverters: [converter] });
  const document = await generator.generate(contract, {
    info: {
      title: 'comandes',
      version: API_VERSION,
      summary: 'Orders and payments for Barrakudes’ events',
      description: DESCRIPTION,
      license: { name: 'AGPL-3.0-or-later', identifier: 'AGPL-3.0-or-later' },
    },
    servers: SERVERS,
    tags: [...TAGS, { name: 'Webhooks', description: 'What comandes sends to API clients’ webhook endpoints.' }],
    components: { securitySchemes: SECURITY_SCHEMES },
    commonSchemas: Object.fromEntries(components().map(({ name, schema, strategy }) => [name, { schema, strategy }])),
    customErrorResponseBodySchema: (definedErrors) => {
      const refs = definedErrors
        .map(([code]) => code)
        .filter(isProblemCode)
        .map(problemRef);
      if (refs.length === 1) return refs[0];
      return { oneOf: refs, discriminator: { propertyName: 'code' } };
    },
  });
  // A JSON round trip drops the `undefined` values the generator leaves in (they aren't JSON, and validators trip on them).
  const json: unknown = JSON.parse(JSON.stringify(finish(document)));
  return json as OpenAPI.Document; // It was an OpenAPI.Document a line above.
}

/** The same document in OpenAPI 3.2, with each SSE response's events described by `itemSchema`. */
export function toOpenApi32(document: OpenAPI.Document): Record<string, unknown> {
  const copy: OpenAPI.Document = structuredClone(document);
  for (const op of operationsOf(copy)) {
    for (const response of Object.values(op.responses ?? {})) {
      if ('$ref' in response) continue;
      const stream = response.content?.['text/event-stream'];
      if (stream === undefined || response.content === undefined) continue;
      const dataSchema = findMessageData(stream.schema);
      // 3.2's `itemSchema` isn't in the 3.1 types, hence the wider type.
      const media: OpenAPI.MediaTypeObject & Record<string, unknown> = { itemSchema: sseItemSchema(dataSchema) };
      response.content['text/event-stream'] = media;
    }
  }
  return { ...copy, openapi: '3.2.0' };
}

function findMessageData(schema: unknown): unknown {
  const parsed = z
    .object({
      oneOf: z.array(z.object({ properties: z.object({ event: z.object({ const: z.string() }), data: z.unknown() }) })),
    })
    .safeParse(schema);
  if (!parsed.success) return {};
  return parsed.data.oneOf.find((branch) => branch.properties.event.const === 'message')?.properties.data ?? {};
}

function sseItemSchema(dataSchema: unknown): Record<string, unknown> {
  const id = { type: 'string', description: 'The event log’s `seq`. Send the last one as `Last-Event-ID` to resume.' };
  const retry = { type: 'integer', minimum: 0 };
  return {
    description: 'One server-sent event. Comments (`: ping`) keep the connection open every 20 s.',
    oneOf: [
      {
        type: 'object',
        required: ['event', 'data'],
        properties: {
          event: { const: 'message' },
          id,
          retry,
          data: { type: 'string', contentMediaType: 'application/json', contentSchema: dataSchema },
        },
      },
      {
        type: 'object',
        required: ['event'],
        description: 'The stream ends: reconnect later.',
        properties: { event: { const: 'done' }, id, retry, data: { type: 'string' } },
      },
      {
        type: 'object',
        required: ['event'],
        description: 'The stream failed. Reconnect, after a pause.',
        properties: {
          event: { const: 'error' },
          id,
          retry,
          data: { type: 'string', contentMediaType: 'application/json' },
        },
      },
    ],
  };
}
