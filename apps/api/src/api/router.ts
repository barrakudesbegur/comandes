import type { AnyProcedure } from '@orpc/server';

import { countOpenEvents } from '../db/events.ts';
import { FEATURE_PROCEDURES } from '../features/procedures.ts';
import { INTEGRATION_PROCEDURES } from '../integrations/procedures.ts';
import { os } from './orpc.ts';
import * as auth from './procedures/auth.ts';
import * as customers from './procedures/customers.ts';
import * as events from './procedures/events.ts';
import * as platform from './procedures/platform.ts';

/**
 * The implemented procedures, grouped as in the contract. The platform's are here; W2's and W3's come from
 * `src/features/procedures.ts` and `src/integrations/procedures.ts`, merged group by group. An operation nobody has
 * implemented yet answers `notFound` (test/contract-coverage.test.ts lists them).
 */

const health = os.system.health.handler(async ({ context: ctx }) => ({
  status: 'ok' as const,
  version: '1.0.0',
  openEvents: await countOpenEvents(ctx.env.DB),
}));

export const PLATFORM_PROCEDURES = {
  system: { health },
  auth: {
    getConfig: auth.getConfig,
    createSession: auth.createSession,
    createReviewSession: auth.createReviewSession,
    refresh: auth.refresh,
    logout: auth.logout,
    createStreamTicket: auth.createStreamTicket,
  },
  events: {
    get: events.get,
    getBySlug: events.getBySlug,
    listUpcoming: events.listUpcoming,
    listSummaries: events.listSummaries,
    getLegalTexts: events.getLegalTexts,
    list: events.list,
    create: events.create,
    getSettings: events.getSettings,
    update: events.update,
    copyFrom: events.copyFrom,
    open: events.open,
    close: events.close,
    reopen: events.reopen,
    setCustomerOrdering: events.setCustomerOrdering,
    putManager: events.putManager,
    deleteManager: events.deleteManager,
    getRoster: events.getRoster,
    listKnownMembers: events.listKnownMembers,
  },
  menu: { get: customers.getMenu },
  customers: {
    create: customers.create,
    getMe: customers.getMe,
    list: customers.list,
    block: customers.block,
    unblock: customers.unblock,
  },
  ...platform.PROCEDURES,
};

type Group = Record<string, AnyProcedure>;

function merge(...routers: Record<string, Group>[]): Record<string, Group> {
  const merged: Record<string, Group> = {};
  for (const router of routers) {
    for (const [group, procedures] of Object.entries(router)) merged[group] = { ...merged[group], ...procedures };
  }
  return merged;
}

export const router = merge(PLATFORM_PROCEDURES, FEATURE_PROCEDURES, INTEGRATION_PROCEDURES);
