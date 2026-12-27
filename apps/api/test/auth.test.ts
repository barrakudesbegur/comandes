import { env } from 'cloudflare:workers';
import { generateKeyPair } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type FakeAccess, fakeAccess } from './access.ts';
import {
  admin,
  call,
  createEvent,
  devLogin,
  expectStatus,
  field,
  fillOrganization,
  idempotencyKey,
  MEMBER_WEB_ORIGIN,
  text,
  unique,
} from './helpers.ts';

let access: FakeAccess;

beforeAll(async () => {
  access = await fakeAccess();
});

afterAll(() => {
  access.restore();
});

const device = { platform: 'ios', name: 'iPhone de prova' };

async function signIn(
  identity: { email: string; name?: string; nonce?: string },
  headers: Record<string, string> = {},
) {
  const grant = access.authorize(identity);
  return call('/auth/session', {
    method: 'POST',
    headers,
    json: { ...grant, device, ...(identity.nonce === undefined ? {} : { nonce: identity.nonce }) },
  });
}

describe('signing in through Cloudflare Access', () => {
  it('exchanges the code, checks the ID token and makes a @barrakudesbegur.org member', async () => {
    const email = `${unique('laia')}@barrakudesbegur.org`;
    const result = await signIn({ email, name: 'Laia Prova' });
    expectStatus(result, 201);
    expect(field(result.body, 'transport')).toBe('bearer');
    expect(text(result.body, 'accessToken')).toMatch(/^mat_/u);
    expect(text(result.body, 'refreshToken')).toMatch(/^rtk_/u);
    expect(field(result.body, 'member')).toMatchObject({
      email,
      name: 'Laia Prova',
      shortName: 'Laia',
      kind: 'barrakudes',
    });

    const me = await call('/me', { headers: { authorization: `Bearer ${text(result.body, 'accessToken')}` } });
    expectStatus(me, 200);
    expect(field(me.body, 'member', 'email')).toBe(email);
    expect(field(me.body, 'device', 'kind')).toBe('personal');
  });

  it('refuses an external email without an invitation, and accepts one with', async () => {
    const email = `${unique('extern')}@example.org`;
    const refused = await signIn({ email });
    expectStatus(refused, 403);

    const owner = await admin();
    const event = await createEvent(owner);
    const invited = await call('/invitations', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { email, name: 'Pau Extern', access: { kind: 'events', eventIds: [event.id] } },
    });
    expectStatus(invited, 201);
    expect(field(invited.body, 'status')).toBe('pending');

    const accepted = await signIn({ email });
    expectStatus(accepted, 201);
    expect(field(accepted.body, 'member')).toMatchObject({ kind: 'external', name: 'Pau Extern' });
    const invitation = await call(`/invitations?eventId=${event.id}`, { headers: owner.auth });
    expect(field(invitation.body, 'items', 0, 'status')).toBe('accepted');
  });

  it('treats a 302 from the token endpoint as a failed exchange', async () => {
    const grant = access.authorize({ email: `${unique('x')}@barrakudesbegur.org` });
    const result = await call('/auth/session', {
      method: 'POST',
      json: { ...grant, codeVerifier: `${grant.codeVerifier}-wrong`, device },
    });
    expectStatus(result, 401);
    expect(field(result.body, 'code')).toBe('unauthorized');
  });

  it('refuses ID tokens with another key, another audience, or a nonce that doesn’t match', async () => {
    const email = `${unique('y')}@barrakudesbegur.org`;
    const other = await generateKeyPair('RS256');
    access.nextIdToken(await access.idToken({ email }, { key: other.privateKey }));
    expectStatus(await signIn({ email }), 401);
    access.nextIdToken(await access.idToken({ email }, { audience: 'someone-else' }));
    expectStatus(await signIn({ email }), 401);
    access.nextIdToken(await access.idToken({ email, nonce: 'another' }));
    expectStatus(await signIn({ email, nonce: 'mine' }), 401);
    expect((await signIn({ email, nonce: 'mine' })).status).toBe(201);
  });
});

describe('sessions', () => {
  it('rotate the refresh token, and the old one stops working', async () => {
    const member = await devLogin(`${unique('r')}@barrakudesbegur.org`);
    const refreshed = await call('/auth/refresh', { method: 'POST', json: { refreshToken: member.refreshToken } });
    expectStatus(refreshed, 200);
    const newAccess = text(refreshed.body, 'accessToken');
    expect(newAccess).not.toBe(member.token);
    // The old access token is gone with the rotation; the new one works.
    expectStatus(await call('/me', { headers: member.auth }), 401);
    expectStatus(await call('/me', { headers: { authorization: `Bearer ${newAccess}` } }), 200);
    // Within the grace period the old refresh token is a retry after a lost response: it rotates again, and the
    // tokens of the lost response stop working.
    const retried = await call('/auth/refresh', { method: 'POST', json: { refreshToken: member.refreshToken } });
    expectStatus(retried, 200);
    expectStatus(await call('/me', { headers: { authorization: `Bearer ${text(retried.body, 'accessToken')}` } }), 200);
    expectStatus(await call('/me', { headers: { authorization: `Bearer ${newAccess}` } }), 401);
  });

  it('refresh while the app still sends the expired access token, as it does on every call', async () => {
    const member = await devLogin(`${unique('x')}@barrakudesbegur.org`);
    await env.DB.prepare(`UPDATE sessions SET access_expires_at = '2026-01-01T00:00:00.000Z' WHERE device_id = ?`)
      .bind(member.deviceId)
      .run();
    expectStatus(await call('/me', { headers: member.auth }), 401);
    const refreshed = await call('/auth/refresh', {
      method: 'POST',
      headers: member.auth,
      json: { refreshToken: member.refreshToken },
    });
    expectStatus(refreshed, 200);
    const renewed = text(refreshed.body, 'accessToken');
    expect(renewed).not.toBe(member.token);
    expectStatus(await call('/me', { headers: { authorization: `Bearer ${renewed}` } }), 200);
    // The sign-in settings don't refuse the old token either.
    expectStatus(await call('/auth/config', { headers: member.auth }), 200);
  });

  it('end at once when a refresh token is reused after the grace period (it was copied)', async () => {
    const member = await devLogin(`${unique('s')}@barrakudesbegur.org`);
    const refreshed = await call('/auth/refresh', { method: 'POST', json: { refreshToken: member.refreshToken } });
    const newAccess = text(refreshed.body, 'accessToken');
    await env.DB.prepare(`UPDATE sessions SET rotated_at = '2026-01-01T00:00:00.000Z' WHERE device_id = ?`)
      .bind(member.deviceId)
      .run();
    expectStatus(await call('/auth/refresh', { method: 'POST', json: { refreshToken: member.refreshToken } }), 401);
    expect((await call('/me', { headers: { authorization: `Bearer ${newAccess}` } })).status).toBe(401);
  });

  it('survive a refresh retried with the same Idempotency-Key, even after the grace period', async () => {
    const member = await devLogin(`${unique('k')}@barrakudesbegur.org`);
    const key = idempotencyKey();
    const refresh = (headers: Record<string, string>) =>
      call('/auth/refresh', { method: 'POST', headers, json: { refreshToken: member.refreshToken } });
    const first = await refresh({ 'idempotency-key': key });
    expect(first.status).toBe(200);
    // Its response was lost, and the client's retries (four attempts of up to 20 s) outlasted the 60 s grace.
    await env.DB.prepare(`UPDATE sessions SET rotated_at = '2026-01-01T00:00:00.000Z' WHERE device_id = ?`)
      .bind(member.deviceId)
      .run();
    const retried = await refresh({ 'idempotency-key': key });
    expectStatus(retried, 200);
    const retriedAccess = { authorization: `Bearer ${text(retried.body, 'accessToken')}` };
    expectStatus(await call('/me', { headers: retriedAccess }), 200);
    // And again: still the same request.
    const again = await refresh({ 'idempotency-key': key });
    expectStatus(again, 200);
    const access = { authorization: `Bearer ${text(again.body, 'accessToken')}` };
    expectStatus(await call('/me', { headers: access }), 200);
    // The same old token with another key, or none, isn't a retry: it was copied, and that ends the session.
    expectStatus(await refresh({ 'idempotency-key': idempotencyKey() }), 401);
    expectStatus(await call('/me', { headers: access }), 401);
  });

  it('survive two refreshes racing with one token', async () => {
    const member = await devLogin(`${unique('q')}@barrakudesbegur.org`);
    const refresh = () =>
      call('/auth/refresh', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey() },
        json: { refreshToken: member.refreshToken },
      });
    const [first, second] = await Promise.all([refresh(), refresh()]);
    expectStatus(first, 200);
    expectStatus(second, 200);
    const works = await Promise.all(
      [first, second].map(
        async (result) =>
          (await call('/me', { headers: { authorization: `Bearer ${text(result.body, 'accessToken')}` } })).status,
      ),
    );
    expect(works).toContain(200);
  });

  it('end at logout, and when an admin disables the member', async () => {
    const member = await devLogin(`${unique('t')}@barrakudesbegur.org`);
    expectStatus(await call('/auth/logout', { method: 'POST', headers: member.auth }), 204);
    expectStatus(await call('/me', { headers: member.auth }), 401);

    const other = await devLogin(`${unique('u')}@barrakudesbegur.org`);
    const owner = await admin();
    const disabled = await call(`/members/${other.id}`, {
      method: 'PATCH',
      headers: owner.auth,
      json: { status: 'disabled' },
    });
    expectStatus(disabled, 200);
    expect((await call('/me', { headers: other.auth })).status).toBe(401);
  });

  it('use httpOnly cookies on the member web build, with the CSRF header on changes', async () => {
    const email = `${unique('web')}@barrakudesbegur.org`;
    const result = await call('/auth/dev-session', {
      method: 'POST',
      headers: { origin: MEMBER_WEB_ORIGIN },
      json: { email, device: { platform: 'web' } },
    });
    expectStatus(result, 201);
    expect(field(result.body, 'transport')).toBe('cookie');
    expect(result.body).not.toHaveProperty('accessToken');
    const cookies = result.headers.getSetCookie();
    expect(
      cookies.some(
        (cookie) =>
          cookie.startsWith('__Secure-comandes-session=mat_') &&
          cookie.includes('HttpOnly') &&
          cookie.includes('SameSite=Strict') &&
          cookie.includes('Secure'),
      ),
    ).toBe(true);
    const session = cookies.find((cookie) => cookie.startsWith('__Secure-comandes-session='))?.split(';')[0] ?? '';
    const refresh = cookies.find((cookie) => cookie.startsWith('__Secure-comandes-refresh='))?.split(';')[0] ?? '';

    const me = await call('/me', { headers: { cookie: session, origin: MEMBER_WEB_ORIGIN } });
    expectStatus(me, 200);
    expect(me.headers.get('access-control-allow-origin')).toBe(MEMBER_WEB_ORIGIN);
    expect(me.headers.get('access-control-allow-credentials')).toBe('true');
    // The cookie means nothing from another origin.
    expectStatus(await call('/me', { headers: { cookie: session, origin: 'https://evil.example' } }), 401);
    // A change needs the CSRF header.
    const pin = { method: 'PUT', json: { pin: '4826' } } as const;
    expectStatus(await call('/me/pin', { ...pin, headers: { cookie: session, origin: MEMBER_WEB_ORIGIN } }), 403);
    expectStatus(
      await call('/me/pin', { ...pin, headers: { cookie: session, origin: MEMBER_WEB_ORIGIN, 'comandes-csrf': '1' } }),
      204,
    );
    // Refreshing from the cookie sets new cookies. The browser sends both cookies (the access one's path covers
    // /v1/auth), and by then the access token inside has expired: that doesn't refuse the refresh.
    await env.DB.prepare(`UPDATE sessions SET access_expires_at = '2026-01-01T00:00:00.000Z' WHERE device_id = ?`)
      .bind(text(result.body, 'device', 'id'))
      .run();
    const both = `${session}; ${refresh}`;
    expectStatus(await call('/me', { headers: { cookie: both, origin: MEMBER_WEB_ORIGIN } }), 401);
    // The refresh cookie needs the CSRF header too.
    expectStatus(
      await call('/auth/refresh', { method: 'POST', headers: { cookie: both, origin: MEMBER_WEB_ORIGIN } }),
      403,
    );
    const refreshed = await call('/auth/refresh', {
      method: 'POST',
      headers: { cookie: both, origin: MEMBER_WEB_ORIGIN, 'comandes-csrf': '1' },
    });
    expectStatus(refreshed, 200);
    expect(refreshed.headers.getSetCookie()).toHaveLength(2);
    // Signing in again with a stale cookie still in the browser works too.
    const again = await call('/auth/dev-session', {
      method: 'POST',
      headers: { cookie: both, origin: MEMBER_WEB_ORIGIN },
      json: { email, device: { platform: 'web' } },
    });
    expectStatus(again, 201);
  });
});

describe('PINs, shared devices and approvals', () => {
  it('enrolls a shared device, names the acting member, and approves a manager action with a PIN', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const event = await createEvent(owner);
    // The seed's way: a station, through the room's template import.
    const { callRoom } = await import('../src/room/stub.ts');
    const { parseId } = await import('@comandes/domain');
    const eventId = parseId('event', event.id);
    if (eventId === undefined) throw new Error('bad id');
    const stationId = `sta_${'0'.repeat(22)}barr`;
    await callRoom(
      env,
      eventId,
      'template.import',
      {
        stations: [
          {
            id: stationId,
            name: 'Barra',
            sortOrder: 0,
            cashBoxId: `box_${'0'.repeat(22)}barr`,
            createdAt: new Date().toISOString(),
          },
        ],
      },
      { caller: { kind: 'system' } },
    );

    const manager = await devLogin(`${unique('manager')}@barrakudesbegur.org`);
    expectStatus(await call(`/events/${event.id}/managers/${manager.id}`, { method: 'PUT', headers: owner.auth }), 200);
    expectStatus(await call('/me/pin', { method: 'PUT', headers: manager.auth, json: { pin: '1234' } }), 400);
    expectStatus(await call('/me/pin', { method: 'PUT', headers: manager.auth, json: { pin: '4826' } }), 204);

    const tablet = await devLogin(`${unique('tablet')}@barrakudesbegur.org`);
    // Any member can enroll a device they signed in on, once: a shared one can't be enrolled again, whoever is acting.
    const memberTablet = await devLogin(`${unique('mt')}@barrakudesbegur.org`);
    const byMember = await call(`/events/${event.id}/shared-devices`, {
      method: 'POST',
      headers: memberTablet.auth,
      json: { stationId, name: 'Tauleta' },
    });
    expectStatus(byMember, 201);
    expect(field(byMember.body, 'device')).toMatchObject({ kind: 'shared', eventId: event.id, stationId });
    expectStatus(
      await call(`/events/${event.id}/shared-devices`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${text(byMember.body, 'session', 'accessToken')}`,
          'comandes-acting-member': memberTablet.id,
        },
        json: { stationId, name: 'Una altra' },
      }),
      403,
    );
    const enrolled = await call(`/events/${event.id}/shared-devices`, {
      method: 'POST',
      headers: manager.auth,
      json: { stationId, name: 'Tauleta barra' },
    });
    expectStatus(enrolled, 201);
    expect(field(enrolled.body, 'device')).toMatchObject({ kind: 'shared', eventId: event.id, stationId });
    const shared = { authorization: `Bearer ${text(enrolled.body, 'session', 'accessToken')}` };
    // The manager's own session on that device ended.
    expectStatus(await call('/me', { headers: manager.auth }), 401);

    // A shared device reads the roster before anyone has picked a name: it's what the name picker shows.
    const roster = await call(`/events/${event.id}/roster`, { headers: shared });
    expectStatus(roster, 200);
    // Only its own event's.
    const otherEvent = await createEvent(owner, 'Una altra');
    expectStatus(await call(`/events/${otherEvent.id}/roster`, { headers: shared }), 403);
    // Reading isn't acting: with nobody picked, the bar view still reads its event (as the device, never with a
    // manager's views: the enrolling manager's tools stay shut). A change must name who acts.
    expectStatus(await call(`/events/${event.id}/stations`, { headers: shared }), 200);
    expectStatus(await call(`/events/${event.id}/orders`, { headers: shared }), 200);
    expectStatus(await call(`/events/${otherEvent.id}/stations`, { headers: shared }), 403);
    const unnamedBoxes = await call(`/events/${event.id}/cash-boxes`, { headers: shared });
    expectStatus(unnamedBoxes, 200);
    expect(field(unnamedBoxes.body, 'items')).toEqual([
      expect.objectContaining({ id: `box_${'0'.repeat(22)}barr`, kind: 'station' }),
    ]);
    const unnamedChange = await call(`/events/${event.id}/stations`, {
      method: 'POST',
      headers: { ...shared, 'idempotency-key': idempotencyKey() },
      json: { name: 'Cuina' },
    });
    expectStatus(unnamedChange, 403);
    expect(field(roster.body, 'members')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: manager.id, manager: true, hasPin: true }),
        // An admin isn't named a manager of the event, but can approve there all the same.
        expect.objectContaining({ id: owner.id, manager: true }),
        expect.objectContaining({ id: tablet.id, manager: false }),
      ]),
    );

    expectStatus(await call(`/events/${event.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    // Pausing customer orders is a manager's action: on a shared device it needs a PIN approval, even for a manager.
    const asManager = { ...shared, 'comandes-acting-member': manager.id };
    const needsApproval = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: asManager,
      json: { paused: true },
    });
    expectStatus(needsApproval, 403);
    expect(field(needsApproval.body, 'code')).toBe('approvalRequired');

    const approve = (pin: string) =>
      call('/approvals', {
        method: 'POST',
        headers: { ...shared, 'comandes-acting-member': tablet.id, 'idempotency-key': idempotencyKey() },
        json: { memberId: manager.id, pin, action: 'customerOrdering.pause', eventId: event.id },
      });
    const wrong = await approve('1111');
    expectStatus(wrong, 403);
    expect(field(wrong.body, 'code')).toBe('pinIncorrect');
    expect(field(wrong.body, 'attemptsLeft')).toBe(4);
    // A wrong PIN makes the next try wait a second, the right one too.
    expectStatus(await approve('4826'), 429);
    await env.DB.prepare('UPDATE members SET pin_retry_at = NULL WHERE id = ?').bind(manager.id).run();
    const granted = await approve('4826');
    expectStatus(granted, 201);
    const approval = text(granted.body, 'approval');
    expect(approval).toMatch(/^apr_/u);

    const withApproval = { ...shared, 'comandes-acting-member': tablet.id, 'comandes-approval': approval };
    const paused = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: withApproval,
      json: { paused: true },
    });
    expectStatus(paused, 200);
    expect(field(paused.body, 'customerOrdering', 'paused')).toBe(true);
    // One use: the same approval doesn't work twice.
    const again = await call(`/events/${event.id}/customer-ordering`, {
      method: 'PUT',
      headers: withApproval,
      json: { paused: false },
    });
    expect(field(again.body, 'code')).toBe('approvalRequired');
    // The event log records who acted (selected, not verified) and who approved.
    const audit = await call(`/audit?eventId=${event.id}`, { headers: owner.auth });
    expectStatus(audit, 200);
    expect(field(audit.body, 'items')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'customerOrdering.pause',
          actor: { kind: 'member', memberId: tablet.id, identification: 'selected' },
          approverId: manager.id,
        }),
      ]),
    );
  });

  it('locks a PIN after five wrong tries, with a wait between tries, until the member signs in again', async () => {
    const manager = await devLogin(`${unique('lock')}@barrakudesbegur.org`);
    expectStatus(await call('/me/pin', { method: 'PUT', headers: manager.auth, json: { pin: '4826' } }), 204);
    const other = await devLogin(`${unique('o')}@barrakudesbegur.org`);
    const approve = (pin: string) =>
      call('/approvals', {
        method: 'POST',
        headers: { ...other.auth, 'idempotency-key': idempotencyKey() },
        json: { memberId: manager.id, pin, action: 'menu.edit' },
      });
    const clearWait = () =>
      env.DB.prepare('UPDATE members SET pin_retry_at = NULL WHERE id = ?').bind(manager.id).run();
    expect(field((await approve('0001')).body, 'attemptsLeft')).toBe(4);
    // Every attempt starts a wait before the next (1 s after the first), so none can race another.
    expectStatus(await approve('0002'), 429);
    await clearWait();
    expect(field((await approve('0002')).body, 'attemptsLeft')).toBe(3);
    const tooSoon = await approve('0003');
    expectStatus(tooSoon, 429);
    expect(tooSoon.headers.get('retry-after')).not.toBeNull();
    for (const [pin, left] of [
      ['0003', 2],
      ['0004', 1],
    ] as const) {
      await clearWait();
      expect(field((await approve(pin)).body, 'attemptsLeft')).toBe(left);
    }
    await clearWait();
    expect(field((await approve('0005')).body, 'code')).toBe('pinLocked');
    expect(field((await approve('4826')).body, 'code')).toBe('pinLocked');
    // Signing in again on their own phone unlocks it.
    const { email } = { email: text((await call('/me', { headers: manager.auth })).body, 'member', 'email') };
    await devLogin(email);
    const approved = await approve('4826');
    // menu.edit has no event here, so it's refused for not being a manager, but the PIN was accepted.
    expect(field(approved.body, 'code')).toBe('forbidden');
  });

  it('lets a shared device end its own tablet mode with a manager’s PIN, done by that manager', async () => {
    const owner = await admin();
    const event = await createEvent(owner);
    const { callRoom } = await import('../src/room/stub.ts');
    const { parseId } = await import('@comandes/domain');
    const eventId = parseId('event', event.id);
    if (eventId === undefined) throw new Error('bad id');
    const stationId = `sta_${'0'.repeat(22)}dddd`;
    await callRoom(
      env,
      eventId,
      'template.import',
      {
        stations: [
          {
            id: stationId,
            name: 'Barra',
            sortOrder: 0,
            cashBoxId: `box_${'0'.repeat(22)}dddd`,
            createdAt: new Date().toISOString(),
          },
        ],
      },
      { caller: { kind: 'system' } },
    );
    const managerEmail = `${unique('exit-manager')}@barrakudesbegur.org`;
    const manager = await devLogin(managerEmail);
    expectStatus(await call(`/events/${event.id}/managers/${manager.id}`, { method: 'PUT', headers: owner.auth }), 200);
    expectStatus(await call('/me/pin', { method: 'PUT', headers: manager.auth, json: { pin: '4826' } }), 204);
    const member = await devLogin(`${unique('exit-member')}@barrakudesbegur.org`);
    // The manager enrolls a tablet they signed in on, then signs in again on their phone.
    const enrolled = await call(`/events/${event.id}/shared-devices`, {
      method: 'POST',
      headers: manager.auth,
      json: { stationId, name: 'Tauleta barra' },
    });
    expectStatus(enrolled, 201);
    const deviceId = text(enrolled.body, 'device', 'id');
    const shared = { authorization: `Bearer ${text(enrolled.body, 'session', 'accessToken')}` };
    const phone = await devLogin(managerEmail);

    // Nobody may end it without a manager's PIN: not with nobody picked, not as a member picked on it.
    expectStatus(await call(`/devices/${deviceId}`, { method: 'DELETE', headers: shared }), 403);
    const asMember = await call(`/devices/${deviceId}`, {
      method: 'DELETE',
      headers: { ...shared, 'comandes-acting-member': member.id },
    });
    expectStatus(asMember, 403);
    expect(field(asMember.body, 'code')).toBe('approvalRequired');

    // The manager types their PIN on the tablet, for this device only.
    const granted = await call('/approvals', {
      method: 'POST',
      headers: { ...shared, 'idempotency-key': idempotencyKey() },
      json: { memberId: manager.id, pin: '4826', action: 'device.revoke', eventId: event.id, targetId: deviceId },
    });
    expectStatus(granted, 201);
    const approval = text(granted.body, 'approval');
    // The app names the approver as who acts: the PIN proves it's them.
    const ended = await call(`/devices/${deviceId}`, {
      method: 'DELETE',
      headers: { ...shared, 'comandes-acting-member': manager.id, 'comandes-approval': approval },
    });
    expectStatus(ended, 204);
    // Its session ended at once; the manager's own phone didn't.
    expectStatus(await call('/me', { headers: shared }), 401);
    expectStatus(await call('/me', { headers: phone.auth }), 200);
    const audit = await call(`/audit?eventId=${event.id}`, { headers: owner.auth });
    expect(field(audit.body, 'items')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'device.revoke',
          actor: { kind: 'member', memberId: manager.id, identification: 'pin' },
          target: { kind: 'device', id: deviceId },
        }),
      ]),
    );
  });
});
