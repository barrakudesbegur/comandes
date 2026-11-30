import { z } from 'zod';

import { EventId, EventStatus, Organization } from '@comandes/contract';
import { type EventCommand, nextEventStatus } from '@comandes/domain';

import { ApiProblem, fromDomainProblem } from '../../http/problem.ts';
import { type CommandContext, defineCommand, defineQuery } from '../framework.ts';
import { EventDoc } from '../state.ts';
import { eventStateView, eventView, publicEventView } from '../views.ts';

/**
 * The event itself: its registry document (kept in step from D1 by the Worker), its status and customer ordering
 * (which the room owns), and its lifecycle.
 *
 * `event.setCustomerOrdering` is the framework's worked example of a command: input schema, the action that a
 * member needs (`customerOrdering.pause`, a manager's, so a shared device needs a PIN approval), a domain rule, the
 * writes, the log entries for each audience (members, the public stream, webhooks), and the output.
 */

/** Announces the event's new state to every audience. */
function emitEventChanged(
  ctx: CommandContext<unknown>,
  type:
    | 'event.opened'
    | 'event.closed'
    | 'event.reopened'
    | 'event.updated'
    | 'customer_ordering.paused'
    | 'customer_ordering.resumed',
  audit: { readonly action: string; readonly reason?: string },
): number {
  const state = eventStateView(ctx.room);
  return ctx.emit({
    type,
    members: { type: 'event.updated', event: eventView(ctx.room, ctx.config) },
    public: { type: 'event.updated', event: state },
    ...(type === 'event.updated'
      ? {}
      : { webhook: { type: 'event.updated', data: { event: { ...state, id: ctx.room.eventId } } } }),
    audit: { ...audit, target: { kind: 'event', id: ctx.room.eventId } },
  });
}

/** Sets the room up for an event, or brings its registry document up to date (system only: the Worker). */
export const configure = defineCommand({
  input: z.object({
    eventId: EventId,
    event: EventDoc,
    organization: Organization.exactOptional(),
    /** Only when the room is new: where it starts (a copied or seeded event may start open). */
    initialStatus: EventStatus.exactOptional(),
  }),
  access: { callers: [] },
  run(ctx, input) {
    const fresh = !ctx.room.configured;
    if (fresh) {
      ctx.room.setMeta('eventId', input.eventId);
      ctx.room.setMeta('status', input.initialStatus ?? 'draft');
      ctx.room.setMeta('customerOrdering', { paused: false });
    } else if (ctx.room.eventId !== input.eventId) {
      throw new ApiProblem('conflict', {}, 'This room belongs to another event.');
    }
    const changed = JSON.stringify(ctx.room.meta('event')) !== JSON.stringify(input.event);
    if (changed) ctx.room.setMeta('event', input.event);
    if (
      input.organization !== undefined &&
      JSON.stringify(ctx.room.meta('organization')) !== JSON.stringify(input.organization)
    ) {
      ctx.room.setMeta('organization', input.organization);
    }
    if (fresh || changed) {
      emitEventChanged(ctx, 'event.updated', { action: fresh ? 'event.create' : 'event.editSettings' });
    }
    return eventView(ctx.room, ctx.config);
  },
});

/** Pauses or resumes customer orders. Member orders still work while paused. */
export const setCustomerOrdering = defineCommand({
  input: z.object({ paused: z.boolean(), message: z.string().trim().min(1).max(120).exactOptional() }),
  access: { callers: ['member'], action: 'customerOrdering.pause' },
  run(ctx, input) {
    const current = ctx.room.customerOrdering;
    const next = input.paused
      ? { paused: true, ...(input.message === undefined ? {} : { message: input.message }) }
      : { paused: false };
    if (JSON.stringify(current) !== JSON.stringify(next)) {
      ctx.room.setMeta('customerOrdering', next);
      emitEventChanged(ctx, input.paused ? 'customer_ordering.paused' : 'customer_ordering.resumed', {
        action: 'customerOrdering.pause',
        ...(input.message === undefined ? {} : { reason: input.message }),
      });
    }
    return eventView(ctx.room, ctx.config);
  },
});

/**
 * What other modules run inside the lifecycle commands' transaction (W2: closing leftover orders, expiring orders
 * paid now; W3: the final sheet). Each may write and emit like any command.
 */
export const lifecycleHooks: {
  readonly beforeOpen: ((ctx: CommandContext<unknown>) => void)[];
  readonly beforeClose: ((ctx: CommandContext<unknown>) => void)[];
  readonly afterReopen: ((ctx: CommandContext<unknown>) => void)[];
} = { beforeOpen: [], beforeClose: [], afterReopen: [] };

const ENTRY_TYPES = { open: 'event.opened', close: 'event.closed', reopen: 'event.reopened' } as const;

function lifecycle(command: EventCommand) {
  return defineCommand({
    input: z.object({}),
    access: { callers: ['member'], action: `event.${command}` },
    run(ctx) {
      const next = nextEventStatus(ctx.room.status, command);
      if (!next.ok) throw fromDomainProblem(next.error);
      if (command === 'open') {
        if (ctx.room.meta('organization') === undefined) {
          throw new ApiProblem('conflict', {}, 'Fill in the organization (the seller) before opening an event.');
        }
        for (const hook of lifecycleHooks.beforeOpen) hook(ctx);
      }
      if (command === 'close') for (const hook of lifecycleHooks.beforeClose) hook(ctx);
      ctx.room.setMeta('status', next.value);
      const at = ctx.now;
      const event = ctx.room.event;
      ctx.room.setMeta('event', {
        ...event,
        ...(command === 'open' && event.openedAt === undefined ? { openedAt: at } : {}),
        ...(command === 'close' ? { closedAt: at } : {}),
        updatedAt: at,
      });
      if (command === 'reopen') for (const hook of lifecycleHooks.afterReopen) hook(ctx);
      emitEventChanged(ctx, ENTRY_TYPES[command], { action: `event.${command}` });
      return eventView(ctx.room, ctx.config);
    },
  });
}

export const open = lifecycle('open');
export const close = lifecycle('close');
export const reopen = lifecycle('reopen');

/** The event as members see it: anyone who can work at it. */
export const get = defineQuery({
  input: z.object({}),
  access: { callers: ['member'], action: 'roster.read' },
  run(ctx) {
    return eventView(ctx.room, ctx.config);
  },
});

export const getPublic = defineQuery({
  input: z.object({}),
  access: { callers: ['member', 'customer', 'client', 'secret', 'pay'] },
  run(ctx) {
    return publicEventView(ctx.room, ctx.config);
  },
});
