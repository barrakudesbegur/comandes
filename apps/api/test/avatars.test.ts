import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { googlePhotoUrl } from '../src/auth/access.ts';
import { type FakeAccess, fakeAccess } from './access.ts';
import { admin, call, createEvent, expectStatus, field, idempotencyKey, text, unique } from './helpers.ts';

/**
 * Members' Google profile photos: the `picture` claim of a Google sign-in through Access becomes `avatarUrl` on the
 * member (stored at each sign-in), on `GET /me`, the event roster and the member list. Only https URLs on Google's
 * photo hosts are kept; an email-code sign-in has none, and keeps the one stored.
 */

let access: FakeAccess;

beforeAll(async () => {
  access = await fakeAccess();
});

afterAll(() => {
  access.restore();
});

const device = { platform: 'ios', name: 'iPhone de prova' };
const PHOTO = 'https://lh3.googleusercontent.com/a/ACg8ocJ-prova_1234567890abcdef=s96-c';
const NEW_PHOTO = 'https://lh3.googleusercontent.com/a/ACg8ocJ-nova_0987654321fedcba=s96-c';

async function signIn(identity: { email: string; name?: string; picture?: unknown }) {
  const result = await call('/auth/session', { method: 'POST', json: { ...access.authorize(identity), device } });
  expectStatus(result, 201);
  return { body: result.body, auth: { authorization: `Bearer ${text(result.body, 'accessToken')}` } };
}

function avatarOf(member: unknown): unknown {
  return typeof member === 'object' && member !== null && 'avatarUrl' in member ? member.avatarUrl : undefined;
}

describe('googlePhotoUrl', () => {
  it('keeps https URLs on Google’s photo hosts', () => {
    expect(googlePhotoUrl(PHOTO)).toBe(PHOTO);
    expect(googlePhotoUrl('https://lh5.googleusercontent.com/-abc/photo.jpg')).toBe(
      'https://lh5.googleusercontent.com/-abc/photo.jpg',
    );
  });

  it('drops everything else', () => {
    for (const value of [
      undefined,
      null,
      42,
      { url: PHOTO },
      '',
      'not a url',
      'http://lh3.googleusercontent.com/a/x',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'https://example.org/me.png',
      'https://lh3.googleusercontent.com.example.org/a/x',
      'https://evilgoogleusercontent.com/a/x',
      'https://user:pass@lh3.googleusercontent.com/a/x',
      'https://lh3.googleusercontent.com:8443/a/x',
      `https://lh3.googleusercontent.com/a/${'x'.repeat(2100)}`,
    ]) {
      expect(googlePhotoUrl(value)).toBeUndefined();
    }
  });
});

describe('member avatars', () => {
  it('come from a Google sign-in, and show on the session, /me, the roster and the member list', async () => {
    const email = `${unique('foto')}@barrakudesbegur.org`;
    const signedIn = await signIn({ email, name: 'Foto Prova', picture: PHOTO });
    expect(field(signedIn.body, 'member', 'avatarUrl')).toBe(PHOTO);
    const memberId = text(signedIn.body, 'member', 'id');

    const me = await call('/me', { headers: signedIn.auth });
    expectStatus(me, 200);
    expect(field(me.body, 'member', 'avatarUrl')).toBe(PHOTO);

    const owner = await admin();
    const event = await createEvent(owner);
    const roster = await call(`/events/${event.id}/roster`, { headers: owner.auth });
    expectStatus(roster, 200);
    const members = field(roster.body, 'members');
    if (!Array.isArray(members)) throw new Error('The roster has no members array');
    const mine: unknown = members.find((member: unknown) => field(member, 'id') === memberId);
    expect(avatarOf(mine)).toBe(PHOTO);
    // The admin signed in without Access: no photo, so the field is left out (never null).
    const theirs: unknown = members.find((member: unknown) => field(member, 'id') === owner.id);
    expect(theirs).toBeDefined();
    expect(theirs).not.toHaveProperty('avatarUrl');

    const list = await call('/members?limit=200', { headers: owner.auth });
    expectStatus(list, 200);
    const items = field(list.body, 'items');
    if (!Array.isArray(items)) throw new Error('The member list has no items array');
    expect(avatarOf(items.find((member: unknown) => field(member, 'id') === memberId))).toBe(PHOTO);
  });

  it('are replaced by the next Google sign-in, and kept by a sign-in without one', async () => {
    const email = `${unique('canvi')}@barrakudesbegur.org`;
    await signIn({ email, picture: PHOTO });

    const byCode = await signIn({ email });
    expect(field(byCode.body, 'member', 'avatarUrl')).toBe(PHOTO);
    expect(field((await call('/me', { headers: byCode.auth })).body, 'member', 'avatarUrl')).toBe(PHOTO);

    const renewed = await signIn({ email, picture: NEW_PHOTO });
    expect(field(renewed.body, 'member', 'avatarUrl')).toBe(NEW_PHOTO);
    expect(field((await call('/me', { headers: byCode.auth })).body, 'member', 'avatarUrl')).toBe(NEW_PHOTO);
  });

  it('drop a picture that isn’t a Google photo URL, and still sign in', async () => {
    for (const picture of ['https://example.org/me.png', 'http://lh3.googleusercontent.com/a/x', 7, 'nope']) {
      const email = `${unique('dolent')}@barrakudesbegur.org`;
      const signedIn = await signIn({ email, picture });
      expect(field(signedIn.body, 'member')).not.toHaveProperty('avatarUrl');
      expect(field((await call('/me', { headers: signedIn.auth })).body, 'member')).not.toHaveProperty('avatarUrl');
    }
  });

  it('stay out for an external member who signs in with an email code', async () => {
    const email = `${unique('extern')}@example.org`;
    const owner = await admin();
    const event = await createEvent(owner);
    const invited = await call('/invitations', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { email, name: 'Pau Extern', access: { kind: 'events', eventIds: [event.id] } },
    });
    expectStatus(invited, 201);
    const signedIn = await signIn({ email });
    expect(field(signedIn.body, 'member')).not.toHaveProperty('avatarUrl');
  });
});
