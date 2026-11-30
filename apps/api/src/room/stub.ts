import type { z } from 'zod';

import type { EventId, RequestId } from '@comandes/domain';

import { ApiProblem, fromWire } from '../http/problem.ts';
import type { EventRoom } from './event-room.ts';
import type { CommandName, Commands, QueryName, Queries } from './handlers/index.ts';
import type { RoomCaller, RoomReply } from './types.ts';

/**
 * Reaching an event's room from the Worker. Deployed rooms are created in the EU jurisdiction (ADR 0003): always
 * through `jurisdiction('eu')`, since the same name maps to a different object in another jurisdiction. Local
 * workerd (wrangler dev, the tests) doesn't implement jurisdictions, so there the plain namespace stands in.
 */
export function roomFor(env: Env, eventId: EventId): DurableObjectStub<EventRoom> {
  const namespace = env.ENVIRONMENT === 'local' ? env.EVENT_ROOM : env.EVENT_ROOM.jurisdiction('eu');
  return namespace.get(namespace.idFromName(eventId));
}

export type CommandInput<N extends CommandName> = z.input<Commands[N]['input']>;
export type CommandOutput<N extends CommandName> = ReturnType<Commands[N]['run']>;
export type QueryInput<N extends QueryName> = z.input<Queries[N]['input']>;
export type QueryOutput<N extends QueryName> = ReturnType<Queries[N]['run']>;

export interface RoomCallOptions {
  readonly caller: RoomCaller;
  readonly requestId?: RequestId;
  readonly idempotencyKey?: string;
}

export interface RoomResult<T> {
  readonly value: T;
  readonly seq: number;
  readonly rowsWritten: number;
  readonly approvalUsed: boolean;
  readonly replayed: boolean;
}

function unwrap<T>(reply: RoomReply): RoomResult<T> {
  if (!reply.ok) throw fromWire(reply.problem);
  const value: unknown = JSON.parse(reply.valueJson);
  return {
    value: value as T, // The room ran the command named by the caller's `N`, whose `run` returns a `T` (as JSON).
    seq: reply.seq,
    rowsWritten: reply.rowsWritten,
    approvalUsed: reply.approvalUsed,
    replayed: reply.replayed,
  };
}

/** Runs a room command. Throws the room's problem as an `ApiProblem`. */
export async function callRoom<N extends CommandName>(
  env: Env,
  eventId: EventId,
  command: N,
  input: CommandInput<N>,
  options: RoomCallOptions,
): Promise<RoomResult<CommandOutput<N>>> {
  let reply: RoomReply;
  try {
    reply = await roomFor(env, eventId).execute({
      command,
      input,
      caller: options.caller,
      eventId,
      ...(options.requestId === undefined ? {} : { requestId: options.requestId }),
      ...(options.idempotencyKey === undefined ? {} : { idempotencyKey: options.idempotencyKey }),
    });
  } catch (error) {
    console.error('EventRoom unreachable', error);
    throw new ApiProblem('internal');
  }
  return unwrap(reply);
}

export async function queryRoom<N extends QueryName>(
  env: Env,
  eventId: EventId,
  query: N,
  input: QueryInput<N>,
  caller: RoomCaller,
): Promise<QueryOutput<N>> {
  let reply: RoomReply;
  try {
    reply = await roomFor(env, eventId).query({ query, input, caller, eventId });
  } catch (error) {
    console.error('EventRoom unreachable', error);
    throw new ApiProblem('internal');
  }
  return unwrap<QueryOutput<N>>(reply).value;
}
