import { FEATURE_COMMANDS, FEATURE_QUERIES } from '../../features/index.ts';
import { INTEGRATION_COMMANDS, INTEGRATION_QUERIES } from '../../integrations/index.ts';
import type { AnyCommand, AnyQuery } from '../framework.ts';
import * as customers from './customers.ts';
import * as event from './event.ts';
import * as menu from './menu.ts';
import * as platform from './platform.ts';
import * as template from './template.ts';

/**
 * Every room command and query, by name. The platform's are here; W2's event features (`src/features/`) and W3's
 * integrations (`src/integrations/`) add theirs through their own index files, so this file doesn't change.
 * Names are `<area>.<verb>`; the Worker calls them with `callRoom` / `queryRoom` (src/room/stub.ts).
 */
export const PLATFORM_COMMANDS = {
  'event.configure': event.configure,
  'event.setCustomerOrdering': event.setCustomerOrdering,
  'event.open': event.open,
  'event.close': event.close,
  'event.reopen': event.reopen,
  'template.import': template.importTemplate,
  'customers.create': customers.create,
  'customers.block': customers.block,
  'customers.unblock': customers.unblock,
  'live.announce': platform.announce,
} satisfies Record<string, AnyCommand>;

export const PLATFORM_QUERIES = {
  'event.get': event.get,
  'event.getPublic': event.getPublic,
  'menu.get': menu.get,
  'template.export': template.exportTemplate,
  'customers.list': customers.list,
  'customers.me': customers.me,
  'platform.station': platform.station,
  'log.activity': platform.activity,
  'log.audit': platform.audit,
} satisfies Record<string, AnyQuery>;

export const COMMANDS = { ...PLATFORM_COMMANDS, ...FEATURE_COMMANDS, ...INTEGRATION_COMMANDS };
export const QUERIES = { ...PLATFORM_QUERIES, ...FEATURE_QUERIES, ...INTEGRATION_QUERIES };

export type Commands = typeof COMMANDS;
export type Queries = typeof QUERIES;
export type CommandName = keyof Commands;
export type QueryName = keyof Queries;
