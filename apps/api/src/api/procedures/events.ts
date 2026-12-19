import { z } from 'zod';

import { LegalTexts, MemberId as MemberIdSchema } from '@comandes/contract';
import {
  canWorkAt,
  defaultTableLinkTemplate,
  DEMO_EVENT_SLUG,
  type EventId,
  isReservedEventSlug,
  legalDocuments,
  type MemberId,
  RESERVED_EVENT_SLUGS,
} from '@comandes/domain';

import { newId } from '../../auth/crypto.ts';
import { audit } from '../../db/audit.ts';
import { expireSharedDevices } from '../../db/devices.ts';
import {
  defaultSettings,
  type EventRecord,
  type EventSettings,
  getEvent,
  getEventBySlug,
  insertEvent,
  listEvents,
  listUpcomingEvents,
  tableLinkTemplateOf,
  updateEvent,
} from '../../db/events.ts';
import {
  avatarColumn,
  endInvitation,
  getMembers,
  grantManager,
  invitationsOnlyFor,
  managerIds,
  memberAccess,
  revokeManager,
  stillInvited,
} from '../../db/members.ts';
import { getOrganization } from '../../db/organization.ts';
import { all, bool, nullableText } from '../../db/sql.ts';
import {
  paycometAvailable,
  redsysAvailable,
  stripeOnlineAvailable,
  warmRedsys,
} from '../../features/payments/gateway.ts';
import { ApiProblem } from '../../http/problem.ts';
import { accessList } from '../../integrations/access-sync.ts';
import { moveLocation } from '../../integrations/stripe/terminal.ts';
import type { Template } from '../../room/handlers/template.ts';
import { callRoom, queryRoom } from '../../room/stub.ts';
import {
  type ApiContext,
  auditActor,
  authorizeMember,
  nowIso,
  once,
  requireMember,
  roomCaller,
  runInRoom,
} from '../context.ts';
import { os } from '../orpc.ts';
import { eventDoc, eventFromRecord, organizationView } from '../views.ts';
import { disconnectEverywhere } from './auth.ts';

/**
 * Events: the registry in D1, and each event's room. The room owns the status and customer ordering; the Worker
 * keeps the registry document in step (`event.configure`) and mirrors the status back into D1 for listing.
 */

async function requireEvent(ctx: ApiContext, eventId: EventId): Promise<EventRecord> {
  const event = await getEvent(ctx.env.DB, eventId);
  if (event === undefined) throw new ApiProblem('notFound');
  return event;
}

/** Pushes the D1 registry document (and the organization) into the event's room. Returns the room's Event. */
export async function syncRoom(ctx: ApiContext, event: EventRecord) {
  const [managers, organization] = await Promise.all([managerIds(ctx.env.DB, event.id), getOrganization(ctx.env.DB)]);
  const result = await callRoom(
    ctx.env,
    event.id,
    'event.configure',
    {
      eventId: event.id,
      event: eventDoc(event, managers, ctx.config),
      ...(organization === undefined ? {} : { organization: organizationView(organization) }),
    },
    { caller: { kind: 'system' }, requestId: ctx.requestId },
  );
  return result.value;
}

/** Mirrors what the room owns back into D1, after a lifecycle or customer-ordering change. */
async function mirror(
  ctx: ApiContext,
  event: EventRecord,
  view: {
    status: EventRecord['status'];
    customerOrdering: EventSettings['customerOrdering'];
    openedAt?: string;
    closedAt?: string;
  },
) {
  await updateEvent(
    ctx.env.DB,
    event.id,
    {
      status: view.status,
      settings: { ...event.settings, customerOrdering: view.customerOrdering },
      ...(view.openedAt === undefined ? {} : { openedAt: view.openedAt }),
      closedAt: view.closedAt ?? null,
    },
    nowIso(ctx),
  );
}

/**
 * The VAPID key goes only to apps that use comandes' own Web Push: today only our customer app (the first-party
 * `customer-web` client, same origin). Third-party apps such as quina's push through their own cloud, and can't
 * subscribe here (`featureDisabled`), so the key would only mislead them.
 */
async function publicEvent(ctx: ApiContext, eventId: EventId) {
  const view = await queryRoom(ctx.env, eventId, 'event.getPublic', {}, await roomCaller(ctx, eventId));
  const { webPush: _webPush, ...rest } = view;
  const { webPush } = ctx.config;
  return ctx.caller.client?.usesComandesPush === true && webPush !== undefined
    ? { ...rest, webPush: { vapidPublicKey: webPush.publicKey } }
    : rest;
}

export const get = os.events.get.handler(({ context: ctx, input }) => publicEvent(ctx, input.params.eventId));

export const getBySlug = os.events.getBySlug.handler(async ({ context: ctx, input }) => {
  const event = await getEventBySlug(ctx.env.DB, input.params.slug);
  if (event === undefined) throw new ApiProblem('notFound');
  return publicEvent(ctx, event.id);
});

/** The customer app's front page: where to order without a table QR. Read from D1, whose status mirrors the rooms'. */
export const listUpcoming = os.events.listUpcoming.handler(async ({ context: ctx }) => {
  const events = await listUpcomingEvents(ctx.env.DB, ctx.now);
  return {
    events: events.map((event) => ({
      id: event.id,
      slug: event.slug,
      name: event.name,
      status: event.status,
      ...(event.startsAt === undefined ? {} : { startsAt: event.startsAt }),
      ...(event.endsAt === undefined ? {} : { endsAt: event.endsAt }),
      customerOrdering: event.settings.customerOrdering,
    })),
  };
});

/** Every event's summary for a server's secret key (quina's Admin picks its game's event by name). The demo event never. */
export const listSummaries = os.events.listSummaries.handler(async ({ context: ctx }) => {
  const events = await listEvents(ctx.env.DB);
  return {
    events: events
      .filter((event) => event.slug !== DEMO_EVENT_SLUG)
      .map((event) => ({
        id: event.id,
        slug: event.slug,
        name: event.name,
        status: event.status,
        ...(event.startsAt === undefined ? {} : { startsAt: event.startsAt }),
        ...(event.endsAt === undefined ? {} : { endsAt: event.endsAt }),
        customerOrdering: event.settings.customerOrdering,
      })),
  };
});

/**
 * The legal texts quina and other apps show before paying, from the same source as the customer app's pages. The seller
 * and the notices are the public event's, so they follow every edit. Parsed into the contract's shape, whose arrays
 * aren't readonly like the domain's.
 */
export const getLegalTexts = os.events.getLegalTexts.handler(async ({ context: ctx, input }) => {
  const { name, seller, notices } = await publicEvent(ctx, input.params.eventId);
  return LegalTexts.parse({ documents: legalDocuments({ eventName: name, seller, notices }) });
});

export const list = os.events.list.handler(async ({ context: ctx, input }) => {
  const actor = await requireMember(ctx, { requireActing: false });
  const access = await memberAccess(ctx.env.DB, actor.member);
  const [events, organization] = await Promise.all([
    listEvents(ctx.env.DB, input.query.status === undefined ? {} : { status: input.query.status }),
    getOrganization(ctx.env.DB),
  ]);
  // A shared device lists only its own event, as `GET /me` does, whoever enrolled it.
  const visible = events.filter(
    (event) => (access.admin || canWorkAt(access, event.id)) && (!actor.shared || event.id === actor.device.eventId),
  );
  const start =
    input.query.cursor === undefined
      ? 0
      : Math.max(0, visible.findIndex((event) => event.id === input.query.cursor) + 1);
  const pageEvents = visible.slice(start, start + input.query.limit);
  // Each event lists Redsys only while it takes our key (ADR 0017).
  await warmRedsys(ctx.env, ctx.config);
  const items = await Promise.all(
    pageEvents.map(async (event) =>
      eventFromRecord(event, await managerIds(ctx.env.DB, event.id), organization, ctx.config),
    ),
  );
  const last = pageEvents.at(-1);
  return start + input.query.limit < visible.length && last !== undefined ? { items, nextCursor: last.id } : { items };
});

/** A site page's name, or a path the Worker runs itself, can't be an event's slug: `/<slug>` would never open it. */
function refuseReservedSlug(slug: string): void {
  if (!isReservedEventSlug(slug)) return;
  throw new ApiProblem(
    'validation',
    { issues: [{ path: ['slug'], message: 'That slug is taken by a page of the site.' }] },
    `\`${slug}\` is reserved: ${RESERVED_EVENT_SLUGS.join(', ')}.`,
  );
}

export const create = os.events.create.handler(async ({ context: ctx, input }) => {
  const who = await authorizeMember(ctx, 'event.create');
  const { body } = input;
  refuseReservedSlug(body.slug);
  return once(
    ctx,
    'createEvent',
    body,
    async () => {
      if ((await getEventBySlug(ctx.env.DB, body.slug)) !== undefined) {
        throw new ApiProblem('conflict', {}, 'Another event has that slug.');
      }
      const defaults = defaultSettings(ctx.config.publicOrigin);
      const event = await insertEvent(
        ctx.env.DB,
        {
          id: newId('event'),
          slug: body.slug,
          name: body.name,
          ...(body.startsAt === undefined ? {} : { startsAt: body.startsAt }),
          ...(body.endsAt === undefined ? {} : { endsAt: body.endsAt }),
          ...(body.venueAddress === undefined ? {} : { venueAddress: body.venueAddress }),
          ...(body.defaultVatRate === undefined ? {} : { defaultVatRate: body.defaultVatRate }),
          settings: {
            payFirst: body.payFirst ?? defaults.payFirst,
            askCashAmount: body.askCashAmount ?? defaults.askCashAmount,
            customerRateLimits: body.customerRateLimits ?? defaults.customerRateLimits,
            customerOrdering: defaults.customerOrdering,
            tableLinkTemplate: body.tableLinkTemplate ?? defaultTableLinkTemplate(ctx.config.publicOrigin),
            ...(body.notices === undefined ? {} : { notices: body.notices }),
          },
          createdBy: who.actor.member.id,
        },
        nowIso(ctx),
      );
      const view = await syncRoom(ctx, event);
      await audit(
        ctx.env.DB,
        {
          action: 'event.create',
          actor: auditActor(who),
          eventId: event.id,
          requestId: ctx.requestId,
          target: { kind: 'event', id: event.id },
          after: { slug: event.slug, name: event.name },
        },
        nowIso(ctx),
      );
      return view;
    },
    { required: true },
  );
});

export const getSettings = os.events.getSettings.handler(async ({ context: ctx, input }) => {
  return queryRoom(ctx.env, input.params.eventId, 'event.get', {}, await roomCaller(ctx, input.params.eventId));
});

export const update = os.events.update.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const who = await authorizeMember(ctx, 'event.editSettings', { eventId });
  const event = who.event ?? (await requireEvent(ctx, eventId));
  const { body } = input;
  return once(ctx, 'updateEvent', { eventId, body }, async () => {
    // A provider this environment hasn't set up can't be chosen (ADR 0015).
    const provider = body.onlinePaymentProvider;
    if (provider === 'paycomet' && !paycometAvailable(ctx.config)) {
      throw new ApiProblem('featureDisabled', { feature: 'paycomet' });
    }
    if (provider === 'redsys') await warmRedsys(ctx.env, ctx.config);
    if (provider === 'redsys' && !redsysAvailable(ctx.config)) {
      throw new ApiProblem('featureDisabled', { feature: 'redsys' });
    }
    if (provider === 'stripe' && !stripeOnlineAvailable(ctx.config)) {
      throw new ApiProblem('featureDisabled', { feature: 'stripe' });
    }
    if (body.slug !== undefined && body.slug !== event.slug) {
      refuseReservedSlug(body.slug);
      const other = await getEventBySlug(ctx.env.DB, body.slug);
      if (other !== undefined) throw new ApiProblem('conflict', {}, 'Another event has that slug.');
    }
    // Stripe first: an address it can't take is refused before anything is saved.
    await moveLocation(ctx.config, event, {
      ...(body.venueAddress === undefined ? {} : { venueAddress: body.venueAddress }),
      ...(body.name === undefined ? {} : { name: body.name }),
    });
    const settings: EventSettings = {
      ...event.settings,
      ...(body.payFirst === undefined ? {} : { payFirst: body.payFirst }),
      ...(body.askCashAmount === undefined ? {} : { askCashAmount: body.askCashAmount }),
      ...(body.customerRateLimits === undefined ? {} : { customerRateLimits: body.customerRateLimits }),
      ...(body.notices === undefined ? {} : { notices: body.notices }),
      // The next «Pagar ara» uses it: the room's `event.updated` tells the customer apps to read the event again.
      ...(provider === undefined ? {} : { onlinePaymentProvider: provider }),
      // `null` goes back to this environment's default, stored filled in like any other.
      ...(body.tableLinkTemplate === undefined
        ? {}
        : { tableLinkTemplate: body.tableLinkTemplate ?? defaultTableLinkTemplate(ctx.config.publicOrigin) }),
    };
    await updateEvent(
      ctx.env.DB,
      eventId,
      {
        ...(body.slug === undefined ? {} : { slug: body.slug }),
        ...(body.name === undefined ? {} : { name: body.name }),
        ...(body.startsAt === undefined ? {} : { startsAt: body.startsAt }),
        ...(body.endsAt === undefined ? {} : { endsAt: body.endsAt }),
        ...(body.venueAddress === undefined ? {} : { venueAddress: body.venueAddress }),
        ...(body.defaultVatRate === undefined ? {} : { defaultVatRate: body.defaultVatRate }),
        settings,
      },
      nowIso(ctx),
    );
    const updated = await requireEvent(ctx, eventId);
    const view = await syncRoom(ctx, updated);
    await audit(
      ctx.env.DB,
      {
        action: 'event.editSettings',
        actor: auditActor(who),
        eventId,
        requestId: ctx.requestId,
        target: { kind: 'event', id: eventId },
        after: body,
      },
      nowIso(ctx),
    );
    return view;
  });
});

export const COPY_PARTS_DEFAULT = ['menu', 'stations', 'venueMap', 'collaborators'] as const;

/** Copies another event's stations, menu, venue map and collaborators: new ids for all but tables. */
export const copyFrom = os.events.copyFrom.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { sourceEventId } = input.body;
  const parts = new Set(input.body.parts ?? COPY_PARTS_DEFAULT);
  const who = await authorizeMember(ctx, 'event.copyFrom', { eventId });
  if (sourceEventId === eventId) throw new ApiProblem('conflict', {}, 'An event can’t copy itself.');
  const sourceEvent = await requireEvent(ctx, sourceEventId);
  const source = await queryRoom(ctx.env, sourceEventId, 'template.export', {}, { kind: 'system' });
  const template = remapTemplate(source, parts, nowIso(ctx));
  await callRoom(ctx.env, eventId, 'template.import', template, {
    caller: { kind: 'system' },
    requestId: ctx.requestId,
  });
  if (parts.has('venueMap')) {
    // The printed QR codes name the table ids and follow the link template: both come along.
    const target = await requireEvent(ctx, eventId);
    const settings = {
      ...target.settings,
      tableLinkTemplate: tableLinkTemplateOf(sourceEvent.settings, ctx.config.publicOrigin),
    };
    await updateEvent(ctx.env.DB, eventId, { settings }, nowIso(ctx));
    await syncRoom(ctx, await requireEvent(ctx, eventId));
  }
  await audit(
    ctx.env.DB,
    {
      action: 'event.copyFrom',
      actor: auditActor(who),
      eventId,
      requestId: ctx.requestId,
      target: { kind: 'event', id: eventId },
      after: { sourceEventId, parts: [...parts] },
    },
    nowIso(ctx),
  );
  return queryRoom(ctx.env, eventId, 'event.get', {}, { kind: 'system' });
});

/** A copy of a template with new station and entry ids (and new cash box ids), keeping table, area and landmark ids. */
type StockLinkDoc = NonNullable<NonNullable<Template['entries']>[number]['variants'][number]['stockLink']>;

export function remapTemplate(source: Template, parts: ReadonlySet<string>, now: string): Template {
  const stationIds = new Map((source.stations ?? []).map((station) => [station.id, newId('station')]));
  const stations = parts.has('stations')
    ? (source.stations ?? []).map((station) => ({
        ...station,
        id: stationIds.get(station.id) ?? newId('station'),
        cashBoxId: newId('cashBox'),
        createdAt: now,
      }))
    : undefined;
  // Stock items come with the menu, with new ids and their first count to start from (the night's count is redone).
  const stockItemIds = new Map((source.stockItems ?? []).map((item) => [item.id, newId('stockItem')]));
  const stockItems = parts.has('menu')
    ? (source.stockItems ?? []).flatMap((item) => {
        const id = stockItemIds.get(item.id);
        if (id === undefined) return [];
        const { remaining: _remaining, ...rest } = item;
        return [
          {
            ...rest,
            id,
            ...(item.initial === undefined ? {} : { remaining: item.initial }),
            version: 1,
            updatedAt: now,
          },
        ];
      })
    : undefined;
  const relink = <T extends { readonly stockLink?: StockLinkDoc }>(item: T) => {
    if (item.stockLink === undefined) return item;
    const { stockLink, ...rest } = item;
    const stockItemId = stockItemIds.get(stockLink.stockItemId);
    return stockItemId === undefined ? rest : { ...rest, stockLink: { ...stockLink, stockItemId } };
  };
  const entries = parts.has('menu')
    ? (source.entries ?? []).map((entry) => ({
        ...entry,
        id: newId('menuEntry'),
        stationId: stationIds.get(entry.stationId) ?? entry.stationId,
        variants: entry.variants.map(relink),
        optionGroups: entry.optionGroups.map((group) => ({ ...group, options: group.options.map(relink) })),
        updatedAt: now,
      }))
    : undefined;
  const venueMap = parts.has('venueMap') ? source.venueMap : undefined;
  // Collaborators come with their allowances, under new ids: what they were given is counted from this event's
  // orders, so it starts at nothing.
  const collaborators = parts.has('collaborators')
    ? (source.collaborators ?? []).map((collaborator) => ({
        ...collaborator,
        id: newId('collaborator'),
        version: 1,
        createdAt: now,
        updatedAt: now,
      }))
    : undefined;
  return {
    ...(stations === undefined ? {} : { stations }),
    ...(entries === undefined ? {} : { entries, categories: source.categories ?? [] }),
    ...(stockItems === undefined ? {} : { stockItems }),
    ...(venueMap === undefined ? {} : { venueMap }),
    ...(collaborators === undefined ? {} : { collaborators }),
  };
}

/**
 * What closing does outside the room (domain › Event lifecycle, steps 5 and 6): the event's shared devices expire,
 * and invitations for that event alone end (and their emails leave the Access list, when nothing else invites them).
 */
async function afterClose(ctx: ApiContext, eventId: EventId): Promise<void> {
  const now = nowIso(ctx);
  const devices = await expireSharedDevices(ctx.env.DB, eventId, now);
  for (const deviceId of devices) ctx.waitUntil(disconnectEverywhere(ctx.env, { deviceId }));
  for (const invitation of await invitationsOnlyFor(ctx.env.DB, eventId)) {
    await endInvitation(ctx.env.DB, invitation.id, 'expired', undefined, now);
    if (!(await stillInvited(ctx.env.DB, invitation.email))) {
      ctx.waitUntil(accessList(ctx.env).remove(invitation.email));
    }
  }
}

function lifecycle(command: 'open' | 'close' | 'reopen') {
  const procedure = { open: os.events.open, close: os.events.close, reopen: os.events.reopen }[command];
  return procedure.handler(async ({ context: ctx, input }) => {
    const { eventId } = input.params;
    const event = await requireEvent(ctx, eventId);
    const { value } = await runInRoom(ctx, eventId, `event.${command}`, {}, { approvalAction: `event.${command}` });
    await mirror(ctx, event, value);
    if (command === 'close') await afterClose(ctx, eventId);
    return value;
  });
}

export const open = lifecycle('open');
export const close = lifecycle('close');
export const reopen = lifecycle('reopen');

/** The framework's worked example, end to end: a procedure that runs one room command. */
export const setCustomerOrdering = os.events.setCustomerOrdering.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const event = await requireEvent(ctx, eventId);
  const { value } = await runInRoom(ctx, eventId, 'event.setCustomerOrdering', input.body, {
    approvalAction: 'customerOrdering.pause',
  });
  await mirror(ctx, event, value);
  return value;
});

async function changeManager(ctx: ApiContext, eventId: EventId, memberId: MemberId, grant: boolean) {
  const who = await authorizeMember(ctx, grant ? 'manager.grant' : 'manager.revoke', { eventId, targetId: memberId });
  const event = who.event ?? (await requireEvent(ctx, eventId));
  const [member] = await getMembers(ctx.env.DB, [memberId]);
  if (member === undefined) throw new ApiProblem('notFound');
  if (grant) await grantManager(ctx.env.DB, eventId, memberId, who.authorized.memberId, nowIso(ctx));
  else await revokeManager(ctx.env.DB, eventId, memberId);
  await audit(
    ctx.env.DB,
    {
      action: grant ? 'manager.grant' : 'manager.revoke',
      actor: auditActor(who),
      eventId,
      requestId: ctx.requestId,
      target: { kind: 'member', id: memberId },
    },
    nowIso(ctx),
  );
  return syncRoom(ctx, event);
}

export const putManager = os.events.putManager.handler(({ context: ctx, input }) =>
  changeManager(ctx, input.params.eventId, input.params.memberId, true),
);

export const deleteManager = os.events.deleteManager.handler(({ context: ctx, input }) =>
  changeManager(ctx, input.params.eventId, input.params.memberId, false),
);

const KnownMemberRow = z.object({
  id: MemberIdSchema,
  email: z.string(),
  name: z.string(),
  short_name: z.string(),
  kind: z.enum(['barrakudes', 'external']),
  admin: bool,
  permanent_access: bool,
  invited: bool,
  last_sign_in_at: nullableText,
  avatar_url: avatarColumn,
});

/**
 * Everyone comandes knows (every active member), for the picker a manager adds people with: as a manager, with an
 * invitation, or to tables. Each says whether they can already work here, by the same rule as the roster.
 */
export const listKnownMembers = os.events.listKnownMembers.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  await authorizeMember(ctx, 'members.read', { eventId });
  const [rows, managers] = await Promise.all([
    all(
      ctx.env.DB,
      KnownMemberRow,
      `SELECT m.id, m.email, m.name, m.short_name, m.kind, m.admin, m.permanent_access, m.last_sign_in_at, m.avatar_url,
         EXISTS (SELECT 1 FROM invitations i WHERE i.member_id = m.id AND i.status = 'accepted'
           AND (i.permanent = 1 OR EXISTS (SELECT 1 FROM invitation_events e WHERE e.invitation_id = i.id AND e.event_id = ?))) AS invited
       FROM members m WHERE m.status = 'active' ORDER BY m.short_name`,
      [eventId],
    ),
    managerIds(ctx.env.DB, eventId),
  ]);
  const named = new Set<string>(managers);
  return {
    members: rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      shortName: row.short_name,
      kind: row.kind,
      admin: row.admin,
      canWork: row.kind === 'barrakudes' || row.admin || row.permanent_access || row.invited,
      manager: named.has(row.id),
      ...(row.last_sign_in_at === undefined ? {} : { lastSeenAt: row.last_sign_in_at }),
      ...(row.avatar_url === undefined ? {} : { avatarUrl: row.avatar_url }),
    })),
  };
});

const RosterRow = z.object({
  id: MemberIdSchema,
  short_name: z.string(),
  name: z.string(),
  kind: z.enum(['barrakudes', 'external']),
  admin: bool,
  permanent_access: bool,
  has_pin: bool,
  invited: bool,
  avatar_url: avatarColumn,
});

/**
 * Everyone who can work at the event, for a shared device's name picker and its «Qui ho aprova?». A shared device
 * reads it before anyone has picked a name, so it needn't name one (it reads as its own account), but only for its
 * own event.
 */
export const getRoster = os.events.getRoster.handler(async ({ context: ctx, input }) => {
  const { eventId } = input.params;
  const { actor } = await authorizeMember(ctx, 'roster.read', { eventId }, { requireActing: false });
  if (actor.shared && actor.device.eventId !== eventId) {
    throw new ApiProblem('forbidden', {}, 'This shared device belongs to another event.');
  }
  const rows = await all(
    ctx.env.DB,
    RosterRow,
    `SELECT m.id, m.short_name, m.name, m.kind, m.admin, m.permanent_access, (m.pin_hash IS NOT NULL) AS has_pin, m.avatar_url,
       EXISTS (SELECT 1 FROM invitations i WHERE i.member_id = m.id AND i.status = 'accepted'
         AND (i.permanent = 1 OR EXISTS (SELECT 1 FROM invitation_events e WHERE e.invitation_id = i.id AND e.event_id = ?))) AS invited
     FROM members m WHERE m.status = 'active' ORDER BY m.short_name`,
    [eventId],
  );
  const managers = new Set<string>(await managerIds(ctx.env.DB, eventId));
  const members = rows
    .filter((row) => row.kind === 'barrakudes' || row.admin || row.permanent_access || row.invited)
    .map((row) => ({
      id: row.id,
      shortName: row.short_name,
      name: row.name,
      // Whether they can approve a manager's action here with their PIN: an admin can at every event.
      manager: row.admin || managers.has(row.id),
      hasPin: row.has_pin,
      ...(row.avatar_url === undefined ? {} : { avatarUrl: row.avatar_url }),
    }));
  return { members };
});
