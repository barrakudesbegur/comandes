import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { callRoom } from '../src/room/stub.ts';
import { creating, eventIdOf, lastLogEntries, managerCaller, person, sharedDevice } from './event-fixtures.ts';
import { call, type Call, createEvent, expectStatus, field, idempotencyKey, type Member, text } from './helpers.ts';
import {
  expectProblem,
  line,
  list,
  memberOrder,
  type Night,
  ON_THE_SPOT,
  openNight,
  orderAction,
  PICKUP,
  version,
} from './order-fixtures.ts';

/**
 * Collaborators (domain.md › Collaborator): the DJ, the band, the crew, the town hall, with an optional allowance of
 * free drinks. A give-away names one, and what each got is counted from the orders, never stored per give-away.
 */

interface Who {
  readonly auth: Record<string, string>;
}

function add(night: Night, who: Member, json: Record<string, unknown>): Promise<Call> {
  return call(`/events/${night.eventId}/collaborators`, { method: 'POST', headers: creating(who), json });
}

function patch(night: Night, who: Who, collaboratorId: string, json: Record<string, unknown>, ifMatch?: number) {
  return call(`/events/${night.eventId}/collaborators/${collaboratorId}`, {
    method: 'PATCH',
    headers: { ...who.auth, ...(ifMatch === undefined ? {} : { 'if-match': `"${String(ifMatch)}"` }) },
    json,
  });
}

async function collaborators(night: Night, who: Who): Promise<unknown[]> {
  const result = await call(`/events/${night.eventId}/collaborators`, { headers: who.auth });
  expectStatus(result, 200);
  return list(field(result.body, 'items'));
}

async function collaborator(night: Night, who: Who, id: string): Promise<unknown> {
  return (await collaborators(night, who)).find((item) => field(item, 'id') === id);
}

/** «DJ Pau», 3 free drinks, added by the event's owner. */
async function dj(night: Night): Promise<string> {
  const created = await add(night, night.owner, { name: 'DJ Pau', kind: 'dj', allowance: 3 });
  expectStatus(created, 201);
  return text(created.body, 'id');
}

const toCollaborator = (collaboratorId: string) => ({ giveAway: { reason: 'collaborator', collaboratorId } });

describe('collaborators: who may change them', () => {
  it('lets any member add one with a name and a kind, and keeps allowances, edits and removal to managers', async () => {
    const night = await openNight();
    const member = await person();
    const quick = await add(night, member, { name: 'Muntatge', kind: 'crew' });
    expectStatus(quick, 201);
    expect(quick.body).toMatchObject({ name: 'Muntatge', kind: 'crew', used: 0, version: 1 });
    expect(quick.body).not.toHaveProperty('allowance');
    const id = text(quick.body, 'id');

    const withAllowance = await add(night, member, { name: 'Els Catarres', kind: 'band', allowance: 10 });
    expectProblem(withAllowance, 403, 'approvalRequired');
    expect(field(withAllowance.body, 'action')).toBe('collaborator.edit');
    expectProblem(await patch(night, member, id, { allowance: 4 }), 403, 'approvalRequired');
    const removing = await call(`/events/${night.eventId}/collaborators/${id}`, {
      method: 'DELETE',
      headers: member.auth,
    });
    expectProblem(removing, 403, 'approvalRequired');

    const managed = await patch(night, night.owner, id, { allowance: 4, note: 'Escenari i llums' });
    expectStatus(managed, 200);
    expect(managed.body).toMatchObject({ allowance: 4, note: 'Escenari i llums', version: 2 });
    // The same values again change nothing.
    expect(await patch(night, night.owner, id, { allowance: 4 })).toMatchObject({ body: { version: 2 } });
    const cleared = await patch(night, night.owner, id, { allowance: null, note: null }, 2);
    expect(cleared.body).toMatchObject({ version: 3 });
    expect(cleared.body).not.toHaveProperty('allowance');
    expectProblem(await patch(night, night.owner, id, { allowance: 2 }, 2), 412, 'versionConflict');

    expect(await collaborators(night, member)).toMatchObject([{ id, name: 'Muntatge', used: 0 }]);
  });

  it('refuses a name already on the list, case and accents aside', async () => {
    const night = await openNight();
    await dj(night);
    expectProblem(await add(night, night.owner, { name: 'dj pau', kind: 'other' }), 409, 'conflict');
    const other = await add(night, night.owner, { name: 'Ajuntament', kind: 'townHall' });
    expectStatus(other, 201);
    expectProblem(await patch(night, night.owner, text(other.body, 'id'), { name: 'DJ PAU' }), 409, 'conflict');
    expect((await collaborators(night, night.owner)).map((item) => field(item, 'name'))).toEqual([
      'Ajuntament',
      'DJ Pau',
    ]);
  });

  it('asks a manager’s PIN on a shared device for an allowance, not for a quick add', async () => {
    const night = await openNight();
    const tablet = await sharedDevice(night.owner, night.eventId, night.stationId);
    const member = await person();
    const headers = { ...tablet, 'comandes-acting-member': member.id, 'idempotency-key': idempotencyKey() };
    const quick = await call(`/events/${night.eventId}/collaborators`, {
      method: 'POST',
      headers,
      json: { name: 'DJ Pau', kind: 'dj' },
    });
    expectStatus(quick, 201);
    expect(quick.body).toMatchObject({ name: 'DJ Pau', kind: 'dj', used: 0 });
    const managed = await call(`/events/${night.eventId}/collaborators`, {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': idempotencyKey() },
      json: { name: 'Ajuntament', kind: 'townHall', allowance: 20 },
    });
    expectProblem(managed, 403, 'approvalRequired');
  });
});

describe('giving away to a collaborator', () => {
  it('is everyday work, keeps who it went to on the line, and counts it against their allowance', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const member = await person();
    const placed = await memberOrder(member, night.eventId, {
      lines: [line(night.cervesa, 2, toCollaborator(djId)), line(night.aigua)],
      handover: ON_THE_SPOT,
    });
    expectStatus(placed, 201);
    expect(field(placed.body, 'order')).toMatchObject({
      money: { dueCents: 150, giveAwayCents: 600 },
      lines: [
        { giveAway: { reason: 'collaborator', collaboratorId: djId, collaboratorName: 'DJ Pau', memberId: member.id } },
        {},
      ],
    });
    expect(await collaborator(night, member, djId)).toMatchObject({ allowance: 3, used: 2 });
    // Members hear it in the order's own log row.
    const entries = await lastLogEntries(night.eventId);
    expect(entries.map((entry) => field(entry, 'type'))).toContain('collaborator.updated');
    expect(entries.find((entry) => field(entry, 'type') === 'collaborator.updated')).toMatchObject({
      members: { type: 'collaborator.updated', collaborator: { id: djId, used: 2 } },
    });

    // Past the allowance is a warning in the app, never a refusal here.
    const more = await memberOrder(member, night.eventId, {
      lines: [line(night.cervesa, 2, toCollaborator(djId))],
      handover: PICKUP,
    });
    expectStatus(more, 201);
    expect(await collaborator(night, member, djId)).toMatchObject({ used: 4 });

    // Cancelling the order gives it back.
    const cancelled = await orderAction(member, night.eventId, text(more.body, 'order', 'id'), 'cancel', {
      version: version(field(more.body, 'order')),
      json: {},
    });
    expectStatus(cancelled, 200);
    expect(await collaborator(night, member, djId)).toMatchObject({ used: 2 });
  });

  it('refuses a collaborator the event doesn’t have, and a reason without its collaborator', async () => {
    const night = await openNight();
    const elsewhere = await openNight();
    const theirs = await dj(elsewhere);
    const member = await person();
    const unknown = await memberOrder(member, night.eventId, {
      lines: [line(night.aigua, 1, toCollaborator(theirs))],
      handover: PICKUP,
    });
    expectProblem(unknown, 422, 'invalidSelection');
    expect(field(unknown.body, 'issue')).toBe('giveAwayCollaboratorUnknown');
    const missing = await memberOrder(member, night.eventId, {
      lines: [line(night.aigua, 1, { giveAway: { reason: 'collaborator' } })],
      handover: PICKUP,
    });
    expectProblem(missing, 400, 'validation');
  });

  it('gives a line away to a collaborator, or a member’s own drink, or a customer, as before', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const member = await person();
    const placed = await memberOrder(member, night.eventId, {
      lines: [line(night.aigua), line(night.cervesa), line(night.aigua, 2)],
      handover: PICKUP,
    });
    const orderId = text(placed.body, 'order', 'id');
    const [water, beer, waters] = [0, 1, 2].map((index) => text(placed.body, 'order', 'lines', index, 'id'));
    let current = field(placed.body, 'order');
    const giveAway = async (lineId: string | undefined, json: Record<string, unknown>) => {
      const result = await orderAction(member, night.eventId, orderId, `lines/${String(lineId)}/give-away`, {
        version: version(current),
        json,
      });
      if (result.status === 200) current = field(result.body, 'order');
      return result;
    };
    const unknown = await giveAway(water, { reason: 'collaborator', collaboratorId: text(placed.body, 'order', 'id') });
    expectStatus(unknown, 400);
    expectStatus(await giveAway(water, { reason: 'collaborator', collaboratorId: djId }), 200);
    expectStatus(await giveAway(beer, { reason: 'member', recipientMemberId: night.owner.id }), 200);
    expectStatus(await giveAway(waters, { reason: 'customer', note: 'Ha esperat molt' }), 200);
    expect(current).toMatchObject({
      paymentState: 'nothingDue',
      lines: [
        { giveAway: { reason: 'collaborator', collaboratorId: djId, collaboratorName: 'DJ Pau' } },
        { giveAway: { reason: 'member', recipientMemberId: night.owner.id, memberId: member.id } },
        { giveAway: { reason: 'customer', note: 'Ha esperat molt' } },
      ],
    });
    expect(await collaborator(night, member, djId)).toMatchObject({ used: 1 });
  });

  it('writes no row beyond the order’s own for a give-away to a collaborator', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const room = eventIdOf(night.eventId);
    const caller = managerCaller(await person());
    const order = (lines: unknown[]) =>
      callRoom(env, room, 'orders.create', { lines, handover: PICKUP }, { caller, idempotencyKey: idempotencyKey() });
    const plain = await order([line(night.aigua)]);
    const given = await order([line(night.aigua, 1, toCollaborator(djId))]);
    expect(given.rowsWritten).toBe(plain.rowsWritten);
  });

  it('keeps a collaborator who was given something, and removes one who wasn’t', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const crew = await add(night, night.owner, { name: 'Muntatge', kind: 'crew' });
    const member = await person();
    await memberOrder(member, night.eventId, {
      lines: [line(night.aigua, 1, toCollaborator(djId))],
      handover: ON_THE_SPOT,
    });
    const remove = (id: string) =>
      call(`/events/${night.eventId}/collaborators/${id}`, { method: 'DELETE', headers: night.owner.auth });
    expectProblem(await remove(djId), 409, 'conflict');
    expectStatus(await remove(text(crew.body, 'id')), 204);
    expect((await collaborators(night, member)).map((item) => field(item, 'name'))).toEqual(['DJ Pau']);
  });
});

describe('give-aways in the figures', () => {
  it('shows give-aways by who and by collaborator, with their value only for managers', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const crew = await add(night, night.owner, { name: 'Muntatge', kind: 'crew' });
    const member = await person();
    await memberOrder(member, night.eventId, {
      lines: [
        line(night.cervesa, 2, toCollaborator(djId)),
        line(night.aigua, 1, { giveAway: { reason: 'customer' } }),
        line(night.aigua, 1, { giveAway: { reason: 'member', recipientMemberId: member.id } }),
      ],
      handover: ON_THE_SPOT,
    });

    const managerView = await call(`/events/${night.eventId}/metrics`, { headers: night.owner.auth });
    expectStatus(managerView, 200);
    expect(field(managerView.body, 'giveAways')).toEqual({
      byReason: [
        { reason: 'collaborator', quantity: 2, valueCents: 600 },
        { reason: 'member', quantity: 1, valueCents: 150 },
        { reason: 'customer', quantity: 1, valueCents: 150 },
      ],
      byCollaborator: [
        { collaboratorId: djId, name: 'DJ Pau', kind: 'dj', allowance: 3, quantity: 2, valueCents: 600 },
        { collaboratorId: text(crew.body, 'id'), name: 'Muntatge', kind: 'crew', quantity: 0, valueCents: 0 },
      ],
    });
    const memberView = await call(`/events/${night.eventId}/metrics`, { headers: member.auth });
    expect(field(memberView.body, 'giveAways', 'byReason', 0)).toEqual({ reason: 'collaborator', quantity: 2 });
    expect(field(memberView.body, 'giveAways', 'byCollaborator', 0)).not.toHaveProperty('valueCents');

    const report = await call(`/events/${night.eventId}/report`, { headers: night.owner.auth });
    expectStatus(report, 200);
    expect(report.body).toMatchObject({
      giveAways: [
        { reason: 'collaborator', quantity: 2, valueCents: 600 },
        { reason: 'member', quantity: 1, valueCents: 150 },
        { reason: 'customer', quantity: 1, valueCents: 150 },
      ],
      giveAwaysByCollaborator: [
        { name: 'DJ Pau', quantity: 2, valueCents: 600, allowance: 3 },
        { name: 'Muntatge', quantity: 0, valueCents: 0 },
      ],
    });

    const csv = await call(`/events/${night.eventId}/report.csv`, { headers: night.owner.auth });
    expectStatus(csv, 200);
    const body = typeof csv.body === 'string' ? csv.body : '';
    expect(body).toContain('Col·laborador');
    expect(body).toContain(';Col·laborador;DJ Pau;');
  });
});

describe('copying an event', () => {
  it('brings the collaborators with their allowances, and nothing given yet', async () => {
    const night = await openNight();
    const djId = await dj(night);
    const member = await person();
    await memberOrder(member, night.eventId, {
      lines: [line(night.aigua, 1, toCollaborator(djId))],
      handover: ON_THE_SPOT,
    });
    const next = await createEvent(night.owner, 'Assaig');
    const copied = await call(`/events/${next.id}/copy-from`, {
      method: 'POST',
      headers: night.owner.auth,
      json: { sourceEventId: night.eventId, parts: ['collaborators'] },
    });
    expectStatus(copied, 200);
    const result = await call(`/events/${next.id}/collaborators`, { headers: night.owner.auth });
    const items = list(field(result.body, 'items'));
    expect(items).toMatchObject([{ name: 'DJ Pau', kind: 'dj', allowance: 3, used: 0, version: 1 }]);
    expect(field(items[0], 'id')).not.toBe(djId);
  });
});
