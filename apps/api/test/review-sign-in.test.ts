import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

import { DEMO_EVENT_SLUG, REVIEW_ACCOUNT_EMAIL } from '../src/auth/review.ts';
import { ConfigError, config } from '../src/env.ts';
import { admin, call, createEvent, expectStatus, field, fillOrganization, idempotencyKey, text } from './helpers.ts';

/** vitest.config.ts sets this as the Worker's REVIEW_SIGN_IN_PASSWORD. */
const PASSWORD = 'test-review-password-0123456789abcdef';
const device = { platform: 'ios', name: 'iPhone de revisió' };

function reviewSignIn(username: string, password: string) {
  return call('/auth/review-session', { method: 'POST', json: { username, password, device } });
}

// One account for the whole file, so the tests run in order: not invited, invited, then made an admin.
describe('the app stores’ reviewer sign-in (ADR 0009)', () => {
  it('is announced by the sign-in config', async () => {
    const result = await call('/auth/config');
    expectStatus(result, 200);
    expect(field(result.body, 'reviewSignIn')).toBe(true);
  });

  it('refuses a wrong password or another username, without saying which', async () => {
    const wrongPassword = await reviewSignIn(REVIEW_ACCOUNT_EMAIL, `${PASSWORD}x`);
    expectStatus(wrongPassword, 401);
    expect(field(wrongPassword.body, 'code')).toBe('unauthorized');
    const otherUser = await reviewSignIn('laia@barrakudesbegur.org', PASSWORD);
    expectStatus(otherUser, 401);
    expect(field(otherUser.body, 'detail')).toBe(field(wrongPassword.body, 'detail'));
  });

  it('refuses the account until an admin invites it, like any external member', async () => {
    const refused = await reviewSignIn(REVIEW_ACCOUNT_EMAIL, PASSWORD);
    expectStatus(refused, 403);
    expect(field(refused.body, 'code')).toBe('forbidden');
  });

  it('signs in once invited, as an external member who sees only the demo event', async () => {
    const owner = await admin();
    const demo = await createEvent(owner, 'Demostració');
    const other = await createEvent(owner, 'Quina');
    const invited = await call('/invitations', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { email: REVIEW_ACCOUNT_EMAIL, name: 'Revisió', access: { kind: 'events', eventIds: [demo.id] } },
    });
    expectStatus(invited, 201);

    // The username is matched as an email: case and spaces don't matter.
    const result = await reviewSignIn(`  ${REVIEW_ACCOUNT_EMAIL.toUpperCase()} `, PASSWORD);
    expectStatus(result, 201);
    expect(field(result.body, 'member')).toMatchObject({ email: REVIEW_ACCOUNT_EMAIL, kind: 'external', admin: false });
    const auth = { authorization: `Bearer ${text(result.body, 'accessToken')}` };

    const events = await call('/events?limit=100', { headers: auth });
    expectStatus(events, 200);
    const ids = (field(events.body, 'items') as readonly { readonly id: string }[]).map((event) => event.id);
    expect(ids).toContain(demo.id);
    expect(ids).not.toContain(other.id);
    expectStatus(await call(`/events/${other.id}/roster`, { headers: auth }), 403);
  });

  it('refuses the account if someone made it an admin', async () => {
    const owner = await admin();
    const list = await call('/members?limit=200', { headers: owner.auth });
    const members = field(list.body, 'items') as readonly { readonly id: string; readonly email: string }[];
    const account = members.find((member) => member.email === REVIEW_ACCOUNT_EMAIL);
    expect(account).toBeDefined();
    const made = await call(`/members/${account?.id ?? ''}`, {
      method: 'PATCH',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { admin: true },
    });
    expectStatus(made, 200);
    expectStatus(await reviewSignIn(REVIEW_ACCOUNT_EMAIL, PASSWORD), 403);
  });
});

describe('the demo event', () => {
  it('isn’t counted as open by the release guards', async () => {
    const owner = await admin();
    await fillOrganization(owner);
    const openCount = async () => {
      const health = await call('/health');
      expectStatus(health, 200);
      return field(health.body, 'openEvents');
    };
    const before = await openCount();
    const created = await call('/events', {
      method: 'POST',
      headers: { ...owner.auth, 'idempotency-key': idempotencyKey() },
      json: { slug: DEMO_EVENT_SLUG, name: 'Demostració' },
    });
    expectStatus(created, 201);
    const demoId = text(created.body, 'id');
    expectStatus(await call(`/events/${demoId}/open`, { method: 'POST', headers: owner.auth }), 200);
    expect(await openCount()).toBe(before);

    const other = await createEvent(owner, 'Quina');
    expectStatus(await call(`/events/${other.id}/open`, { method: 'POST', headers: owner.auth }), 200);
    expect(await openCount()).toBe(Number(before) + 1);
  });
});

describe('the review password in the Worker’s env', () => {
  it('turns the sign-in off when it’s missing or `disabled`', () => {
    expect(config({ ...env, REVIEW_SIGN_IN_PASSWORD: 'disabled' }).reviewSignInPassword).toBeUndefined();
    const { REVIEW_SIGN_IN_PASSWORD: _password, ...without } = env;
    expect(config(without).reviewSignInPassword).toBeUndefined();
  });

  it('must be long', () => {
    expect(() => config({ ...env, REVIEW_SIGN_IN_PASSWORD: 'short' })).toThrow(ConfigError);
  });
});
