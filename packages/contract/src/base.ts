import { oc } from '@orpc/contract';

import type { ProblemCode } from '@comandes/domain';

import type { AccessLevel, AuthKind, RouteMeta } from './http.ts';
import { problemErrors } from './problems.ts';

/** The problems any operation can return. Each operation adds its own. */
export const COMMON_PROBLEMS = [
  'validation',
  'unauthorized',
  'forbidden',
  'notFound',
  'rateLimited',
  'internal',
] as const;

export const TAGS = [
  { name: 'Events', description: 'Events: their public info, settings, lifecycle and managers.' },
  { name: 'Menu', description: 'The menu of an event: categories, entries, prices, availability.' },
  {
    name: 'Stock',
    description: 'Stock items: physical things counted for an event, shared by the entries linked to them.',
  },
  {
    name: 'Collaborators',
    description: 'Who helps make the event happen (the DJ, the band, the crew), and their free drinks.',
  },
  { name: 'Venue', description: 'Tables, the venue map and assigned tables.' },
  { name: 'Customers', description: 'Anonymous customers and their push subscriptions.' },
  { name: 'Orders', description: 'Placing orders and moving them to handover.' },
  { name: 'Payments', description: 'Payments by any method, refunds, Stripe Terminal.' },
  { name: 'Cash', description: 'Cash boxes: float, expected, counted.' },
  { name: 'Streams', description: 'Live updates: SSE streams and the member WebSocket.' },
  { name: 'Auth', description: 'Member sign-in through Cloudflare Access, sessions and stream tickets.' },
  { name: 'Me', description: 'The signed-in member.' },
  { name: 'Devices', description: 'Personal and shared devices.' },
  { name: 'Approvals', description: 'A manager’s PIN approval for one action.' },
  { name: 'Stations', description: 'Where orders are prepared.' },
  { name: 'Catalog', description: 'Every product the association sells, shared by all events.' },
  { name: 'Members', description: 'Members and invitations.' },
  { name: 'Reports', description: 'Live metrics and the event report.' },
  { name: 'API clients', description: 'Apps and servers that use the API, with their keys and webhook endpoints.' },
  { name: 'Audit', description: 'The audit log.' },
  { name: 'System', description: 'Health and the API description.' },
] as const;
export type Tag = (typeof TAGS)[number]['name'];

/** Every operation starts here: the route meta, and the common problems. */
export const base = oc.$meta<RouteMeta>({ auth: [] }).errors(problemErrors(COMMON_PROBLEMS));

export interface OperationOptions<C extends readonly ProblemCode[]> {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly path: `/${string}`;
  readonly operationId: string;
  readonly summary: string;
  readonly description?: string;
  readonly tag: Tag;
  readonly auth: readonly AuthKind[];
  readonly access?: AccessLevel;
  readonly quina?: boolean;
  readonly successStatus?: 200 | 201 | 202 | 204;
  readonly successDescription?: string;
  readonly problems: C;
  readonly deprecated?: boolean;
  /** `detailed` when the operation sets response headers (`ETag`): the output is `{ headers, body }`. */
  readonly outputStructure?: 'compact' | 'detailed';
}

const ACCESS_TEXT: Readonly<Record<AccessLevel, string>> = {
  everyday: 'Any member at the event (everyday work).',
  manager:
    'A manager of the event, or an admin. On a shared device, or for a member who isn’t a manager, it needs a ' +
    'manager’s approval (`Comandes-Approval`).',
  admin: 'Admins only.',
};

/**
 * One operation of the API: its route (with `inputStructure: 'detailed'`, so path params, query, headers and body
 * are separate), its auth, and the problems it may return.
 */
export function operation<const C extends readonly ProblemCode[]>(options: OperationOptions<C>) {
  const description = [
    options.description,
    options.access === undefined ? undefined : `**Who:** ${ACCESS_TEXT[options.access]}`,
  ]
    .filter((part) => part !== undefined)
    .join('\n\n');
  return base
    .meta({
      auth: options.auth,
      ...(options.access === undefined ? {} : { access: options.access }),
      ...(options.quina === true ? { quina: true } : {}),
    })
    .route({
      method: options.method,
      path: options.path,
      operationId: options.operationId,
      summary: options.summary,
      ...(description === '' ? {} : { description }),
      tags: [options.tag],
      inputStructure: 'detailed',
      outputStructure: options.outputStructure ?? 'compact',
      ...(options.successStatus === undefined ? {} : { successStatus: options.successStatus }),
      ...(options.successDescription === undefined ? {} : { successDescription: options.successDescription }),
      ...(options.deprecated === true ? { deprecated: true } : {}),
    })
    .errors(problemErrors(options.problems));
}
