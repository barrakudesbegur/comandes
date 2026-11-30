import { exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { editList, listConfig, normalizeEmail } from '../src/list.ts';

const LIST_URL =
  'https://api.cloudflare.com/client/v4/accounts/0123456789abcdef0123456789abcdef/gateway/lists/a19172ac-fea3-46f2-a561-9e96501fe82e';

function stubCloudflare(response: { status: number; body: unknown }) {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    calls.push({ url: input instanceof Request ? input.url : String(input), init });
    return Promise.resolve(Response.json(response.body, { status: response.status }));
  });
  return calls;
}

function bodyOf(init: RequestInit | undefined): unknown {
  return typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the access-sync Worker', () => {
  it('adds an invited email to the list through its RPC entrypoint', async () => {
    const calls = stubCloudflare({ status: 200, body: { success: true, errors: [], messages: [] } });
    const result = await exports.AccessSync.add('  Convidada@Example.org ');
    expect(result).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(LIST_URL);
    expect(calls[0]?.init?.method).toBe('PATCH');
    expect(new Headers(calls[0]?.init?.headers).get('authorization')).toBe('Bearer test-token');
    expect(bodyOf(calls[0]?.init)).toEqual({ append: [{ value: 'convidada@example.org', description: 'comandes' }] });
  });

  it('removes an email', async () => {
    const calls = stubCloudflare({ status: 200, body: { success: true, errors: [] } });
    expect(await exports.AccessSync.remove('convidada@example.org')).toEqual({ ok: true });
    expect(bodyOf(calls[0]?.init)).toEqual({ remove: ['convidada@example.org'] });
  });

  it('treats an address already there as done, and reports other refusals', async () => {
    stubCloudflare({ status: 400, body: { success: false, errors: [{ code: 2013, message: 'item already exists' }] } });
    expect(await exports.AccessSync.add('a@example.org')).toEqual({ ok: true });
    vi.restoreAllMocks();
    stubCloudflare({
      status: 403,
      body: { success: false, errors: [{ code: 10000, message: 'Authentication error' }] },
    });
    expect(await exports.AccessSync.add('a@example.org')).toEqual({ ok: false, reason: 'refused', status: 403 });
  });

  it('refuses what isn’t an email, without calling Cloudflare', async () => {
    const calls = stubCloudflare({ status: 200, body: { success: true } });
    expect(await exports.AccessSync.add('not an email')).toEqual({ ok: false, reason: 'invalidEmail' });
    expect(calls).toHaveLength(0);
  });

  it('has no HTTP surface', async () => {
    const response = await exports.default.fetch(new Request('https://access-sync.test/'));
    expect(response.status).toBe(404);
  });

  it('is off when a secret is missing or `disabled`', async () => {
    expect(listConfig({ ZERO_TRUST_API_TOKEN: 'disabled' })).toBeUndefined();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await editList(undefined, 'add', 'a@example.org')).toEqual({ ok: false, reason: 'disabled' });
    // A no-op, logged without the address.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('switched off'));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('a@example.org');
    expect(normalizeEmail('A@B.ORG')).toBe('a@b.org');
  });
});
