import type { z } from 'zod';

import {
  type Action,
  authorize,
  type EventLogEntryType,
  type Identification,
  type MemberId,
  type RequestId,
} from '@comandes/domain';

import type { Config } from '../env.ts';
import { ApiProblem } from '../http/problem.ts';
import type { RoomSql } from './sql.ts';
import type { RoomState } from './state.ts';
import type { LogActor, NewLogEntry, RoomCaller, RoomCallerKind } from './types.ts';

/**
 * The EventRoom's typed command framework (ADR 0003): every change to an event goes
 *
 *   validated input → who may do it → the domain rule → transactional writes → log entries → fan-out
 *
 * A command is a `defineCommand({...})` registered in `handlers/index.ts`. Its `run` is synchronous and runs inside
 * `transactionSync`: it reads and writes through `ctx.sql` / `ctx.room`, appends log entries with `ctx.emit`, and
 * fails by throwing an `ApiProblem` (which rolls everything back). The room then commits, records the
 * Idempotency-Key, sends the entries to the member sockets and SSE streams, and reschedules its alarm.
 *
 * Work that must wait for the network (Stripe) goes in `prepare`, which runs before the transaction; `run` gets its
 * result as `ctx.prepared` and must re-check what it depends on, since other commands may run meanwhile.
 *
 * W2 adds features as handlers; W3 adds `prepare` steps and alarm tasks. Nothing here needs to change for that.
 */

export interface CommandContext<P = undefined> {
  readonly room: RoomState;
  readonly sql: RoomSql;
  readonly config: Config;
  readonly now: string;
  readonly nowMs: number;
  readonly caller: RoomCaller;
  /** Who it's recorded as: set by the access check (a member's identification, a customer once resolved). */
  readonly actor: LogActor;
  readonly requestId?: RequestId;
  readonly prepared: P;
  /** Appends an entry to the event log, and returns its seq. */
  emit: (entry: NewLogEntry) => number;
  /** The seq the next `emit` will get (for a resource that records the entry of its last change). */
  nextSeq: () => number;
  /** The `change` member messages carry (`LiveChange`), for this command's actor. */
  change: (type: EventLogEntryType) => {
    type: EventLogEntryType;
    memberId?: MemberId;
    identification?: Identification;
  };
  /** Replaces the actor (e.g. once a customer is resolved or created). */
  setActor: (actor: LogActor) => void;
}

export interface PrepareContext {
  readonly room: RoomState;
  readonly config: Config;
  readonly env: Env;
  readonly caller: RoomCaller;
  readonly now: string;
  /** The caller-scoped Idempotency-Key (as the room stores it), to derive Stripe's idempotency keys from. */
  readonly idempotencyKey?: string;
  readonly requestId?: RequestId;
}

/**
 * Who may run a command.
 * - `action`: a member needs the domain's `authorize()` to allow it, with the room's own event status. The action can
 *   depend on the input and the current state (cancelling a paid order needs a manager).
 * - `callers`: which kinds of caller may run it at all. The Worker itself (`system`) always may.
 * A command that lets customers, apps or secret keys in checks what it needs itself in `run` (scopes, ownership).
 */
export interface CommandAccess<I> {
  readonly callers: readonly Exclude<RoomCallerKind, 'system'>[];
  readonly action?: Action | ((input: I, room: RoomState) => Action);
  /** What the action is about (an order id, an entry id): an approval for another target doesn't count. */
  readonly target?: (input: I) => string | undefined;
}

export interface CommandSpec<I, O, P = undefined> {
  readonly input: z.ZodType<I>;
  readonly access: CommandAccess<I>;
  /** Requires an `Idempotency-Key`; a retry with it gets the first answer back. */
  readonly idempotent?: boolean;
  readonly prepare?: (ctx: PrepareContext, input: I) => Promise<P>;
  readonly run: (ctx: CommandContext<P>, input: I) => O;
  /**
   * What the idempotency record keeps instead of the output, when the output carries a secret shown once (a new
   * customer token, a pay link): the secret replaced by its sealed form (`sealForReplay`, made in `prepare`), which
   * a replay opens again. Left out, the output itself is kept.
   */
  readonly recordAs?: (output: NoInfer<O>, prepared: NoInfer<P>) => unknown;
}

export interface QueryContext {
  readonly room: RoomState;
  readonly sql: RoomSql;
  readonly config: Config;
  readonly caller: RoomCaller;
  readonly now: string;
}

export interface QuerySpec<I, O> {
  readonly input: z.ZodType<I>;
  readonly access: CommandAccess<I>;
  readonly run: (ctx: QueryContext, input: I) => O;
}

// `any` is unavoidable in a heterogeneous registry's element type; each entry keeps its own exact types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry of differently-typed commands
export type AnyCommand = CommandSpec<any, any, any>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- registry of differently-typed queries
export type AnyQuery = QuerySpec<any, any>;

export function defineCommand<I, O, P = undefined>(spec: CommandSpec<I, O, P>): CommandSpec<I, O, P> {
  return spec;
}

export function defineQuery<I, O>(spec: QuerySpec<I, O>): QuerySpec<I, O> {
  return spec;
}

export interface AccessResult {
  readonly actor: LogActor;
  readonly approvalUsed: boolean;
}

/**
 * The access check shared by commands and queries. Members go through the domain's `authorize()` with the room's
 * status; the result says how they were identified (`session`, `selected`, `pin`) and who approved.
 */
export function checkAccess<I>(access: CommandAccess<I>, caller: RoomCaller, input: I, room: RoomState): AccessResult {
  if (caller.kind === 'system') return { actor: { kind: 'system' }, approvalUsed: false };
  if (!access.callers.includes(caller.kind)) throw new ApiProblem('forbidden');
  if (caller.kind !== 'member') {
    switch (caller.kind) {
      case 'secret':
        return { actor: { kind: 'apiClient', apiClientId: caller.apiClientId }, approvalUsed: false };
      case 'client':
        return { actor: { kind: 'apiClient', apiClientId: caller.apiClientId }, approvalUsed: false };
      case 'customer':
      case 'pay':
        // The command resolves the customer and sets the actor.
        return { actor: { kind: 'system' }, approvalUsed: false };
    }
  }
  if (access.action === undefined) {
    return {
      actor: {
        kind: 'member',
        memberId: caller.member.id,
        identification: caller.device.kind === 'shared' ? 'selected' : 'session',
        deviceId: caller.device.id,
      },
      approvalUsed: false,
    };
  }
  const action = typeof access.action === 'function' ? access.action(input, room) : access.action;
  const target = access.target?.(input);
  const grant = caller.approval;
  const approval =
    grant?.action === action && (grant.targetId === undefined || grant.targetId === target)
      ? {
          approverId: grant.approverId,
          approverIsManager: grant.approverIsManager,
          approverIsAdmin: grant.approverIsAdmin,
        }
      : undefined;
  const result = authorize({
    action,
    member: caller.member,
    device: { kind: caller.device.kind },
    event: { id: room.eventId, status: room.status },
    isManager: caller.isManager,
    ...(approval === undefined ? {} : { approval }),
  });
  if (!result.ok) {
    const { code, ...data } = result.error;
    throw new ApiProblem(code, data);
  }
  const { memberId, identification, approverId } = result.value;
  return {
    actor: {
      kind: 'member',
      memberId,
      identification,
      deviceId: caller.device.id,
      ...(approverId === undefined ? {} : { approverId }),
    },
    approvalUsed: approverId !== undefined,
  };
}
