import type { AnyCommand, AnyQuery } from '../../room/framework.ts';
import * as commands from './commands.ts';

/** W2a's cash box commands and queries, by room name. Registered in src/features/index.ts. */
export const CASH_COMMANDS = {
  'cash.setFloat': commands.setFloat,
  'cash.count': commands.count,
} satisfies Record<string, AnyCommand>;

export const CASH_QUERIES = {
  'cash.listBoxes': commands.listBoxes,
} satisfies Record<string, AnyQuery>;
