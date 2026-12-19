import { describe, expect, it } from 'vitest';

import { contract } from '@comandes/contract';

import { router } from '../src/api/router.ts';

/**
 * Which contract operations the Worker implements. The platform's (W1) must all be there; the rest come from W2's
 * `src/features/procedures.ts` and W3's `src/integrations/procedures.ts` and answer `notFound` until then.
 */
const PLATFORM: readonly string[] = [
  'system.health',
  ...['getConfig', 'createSession', 'createReviewSession', 'refresh', 'logout', 'createStreamTicket'].map(
    (name) => `auth.${name}`,
  ),
  'approvals.create',
  ...['list', 'revoke', 'enrollShared'].map((name) => `devices.${name}`),
  ...['get', 'update'].map((name) => `organization.${name}`),
  ...['get', 'setPin', 'setPushToken', 'sendTestPush', 'listActivity'].map((name) => `me.${name}`),
  ...[
    'get',
    'getBySlug',
    'listUpcoming',
    'listSummaries',
    'getLegalTexts',
    'list',
    'create',
    'getSettings',
    'update',
    'copyFrom',
    'open',
    'close',
    'reopen',
    'setCustomerOrdering',
    'putManager',
    'deleteManager',
    'getRoster',
    'listKnownMembers',
  ].map((name) => `events.${name}`),
  'menu.get',
  ...['create', 'list', 'block', 'unblock'].map((name) => `customers.${name}`),
  ...['list', 'create', 'get', 'update'].map((name) => `members.${name}`),
  ...['list', 'create', 'revoke'].map((name) => `invitations.${name}`),
  ...Object.keys(contract.catalog).map((name) => `catalog.${name}`),
  ...[
    'list',
    'create',
    'get',
    'update',
    'rotateKeys',
    'listWebhookEndpoints',
    'createWebhookEndpoint',
    'updateWebhookEndpoint',
    'deleteWebhookEndpoint',
    'rotateWebhookSecret',
  ].map((name) => `apiClients.${name}`),
  'audit.list',
];

function implemented(): Set<string> {
  return new Set(
    Object.entries(router).flatMap(([group, procedures]) => Object.keys(procedures).map((name) => `${group}.${name}`)),
  );
}

describe('the contract', () => {
  it('has every platform operation implemented', () => {
    const done = implemented();
    expect(PLATFORM.filter((name) => !done.has(name))).toEqual([]);
  });

  it('implements nothing the contract doesn’t have', () => {
    const known = new Set(
      Object.entries(contract).flatMap(([group, procedures]) =>
        Object.keys(procedures).map((name) => `${group}.${name}`),
      ),
    );
    expect([...implemented()].filter((name) => !known.has(name))).toEqual([]);
  });
});
