import { describe, expect, it } from 'vitest';

import {
  admin,
  call,
  createEvent,
  devLogin,
  expectStatus,
  field,
  idempotencyKey,
  type Member,
  unique,
} from './helpers.ts';

/** The member picker's list (`GET /events/{eventId}/known-members`) and adding someone comandes already knows. */

async function knownMembers(eventId: string, who: Member) {
  return call(`/events/${eventId}/known-members`, { headers: who.auth });
}

function entry(body: unknown, id: string): unknown {
  const members = field(body, 'members');
  return Array.isArray(members) ? members.find((member: unknown) => field(member, 'id') === id) : undefined;
}

async function invite(by: Member, email: string, eventId: string) {
  return call('/invitations', {
    method: 'POST',
    headers: { ...by.auth, 'idempotency-key': idempotencyKey() },
    json: { email, access: { kind: 'events', eventIds: [eventId] } },
  });
}

describe('the members comandes knows', () => {
  it('lists every active member for a manager, with whether each can work at the event', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const manager = await devLogin(`${unique('gestora')}@barrakudesbegur.org`, { name: 'Gestora Prova' });
    const member = await devLogin(`${unique('membre')}@barrakudesbegur.org`, { name: 'Membre Prova' });
    const externalEmail = `${unique('extern')}@example.org`;
    const external = await devLogin(externalEmail, { name: 'Extern Prova' });
    expectStatus(await call(`/events/${event.id}/managers/${manager.id}`, { method: 'PUT', headers: owner.auth }), 200);

    // Everyday members don't see it: it's for adding people.
    expectStatus(await knownMembers(event.id, member), 403);

    for (const who of [manager, owner]) {
      const result = await knownMembers(event.id, who);
      expectStatus(result, 200);
      expect(entry(result.body, manager.id)).toMatchObject({ kind: 'barrakudes', canWork: true, manager: true });
      expect(entry(result.body, member.id)).toMatchObject({ name: 'Membre Prova', canWork: true, manager: false });
      // An admin can work anywhere, but isn't a named manager.
      expect(entry(result.body, owner.id)).toMatchObject({ admin: true, canWork: true, manager: false });
      // Someone from an earlier event: known, but not invited to this one.
      expect(entry(result.body, external.id)).toMatchObject({
        email: externalEmail,
        kind: 'external',
        canWork: false,
        manager: false,
      });
      expect(field(entry(result.body, external.id), 'lastSeenAt')).toEqual(expect.any(String));
    }
  });

  it('leaves disabled members out', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const gone = await devLogin(`${unique('baixa')}@barrakudesbegur.org`);
    expect(entry((await knownMembers(event.id, owner)).body, gone.id)).toBeDefined();
    expectStatus(
      await call(`/members/${gone.id}`, { method: 'PATCH', headers: owner.auth, json: { status: 'disabled' } }),
      200,
    );
    expect(entry((await knownMembers(event.id, owner)).body, gone.id)).toBeUndefined();
  });
});

describe('inviting someone comandes already knows', () => {
  it('lets them work at the event at once, with no new sign-in', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const manager = await devLogin(`${unique('gestor')}@barrakudesbegur.org`);
    expectStatus(await call(`/events/${event.id}/managers/${manager.id}`, { method: 'PUT', headers: owner.auth }), 200);
    const email = `${unique('extern')}@example.org`;
    const external = await devLogin(email);
    expectStatus(await call(`/events/${event.id}/roster`, { headers: external.auth }), 403);

    // The picker sends the address it knows, in any case.
    const invited = await invite(manager, email.toUpperCase(), event.id);
    expectStatus(invited, 201);
    expect(field(invited.body, 'status')).toBe('accepted');
    expect(field(invited.body, 'memberId')).toBe(external.id);

    expect(entry((await knownMembers(event.id, manager)).body, external.id)).toMatchObject({ canWork: true });
    expectStatus(await call(`/events/${event.id}/roster`, { headers: external.auth }), 200);
    const me = await call('/me', { headers: external.auth });
    expect(field(me.body, 'events')).toEqual(expect.arrayContaining([expect.objectContaining({ id: event.id })]));

    // Now they can be made a manager of it.
    expectStatus(
      await call(`/events/${event.id}/managers/${external.id}`, { method: 'PUT', headers: manager.auth }),
      200,
    );
    expect(entry((await knownMembers(event.id, manager)).body, external.id)).toMatchObject({ manager: true });
  });

  it('keeps an invitation for someone new pending until they sign in', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const invited = await invite(owner, `${unique('nou')}@example.org`, event.id);
    expectStatus(invited, 201);
    expect(field(invited.body, 'status')).toBe('pending');
    expect(field(invited.body, 'memberId')).toBeUndefined();
  });

  it('keeps it pending for a disabled member', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const email = `${unique('extern')}@example.org`;
    const external = await devLogin(email);
    expectStatus(
      await call(`/members/${external.id}`, { method: 'PATCH', headers: owner.auth, json: { status: 'disabled' } }),
      200,
    );
    const invited = await invite(owner, email, event.id);
    expectStatus(invited, 201);
    expect(field(invited.body, 'status')).toBe('pending');
  });
});
