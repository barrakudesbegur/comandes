import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { accessList } from '../src/integrations/access-sync.ts';

/** The main Worker's side of comandes-access-sync: through the service binding when there is one, a no-op when not. */

/** What a service binding has besides its RPC methods. */
const serviceParts = {
  fetch: () => Promise.resolve(new Response(null, { status: 404 })),
  connect: (): never => {
    throw new Error('No sockets');
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Zero Trust list client', () => {
  it('does nothing without the ACCESS_SYNC binding (local, tests, staging for now)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await expect(accessList(env).add('convidada@example.org')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('calls the binding’s RPC methods, and retries a failure without ever throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const calls: string[] = [];
    let failures = 1;
    const binding = {
      add: (email: string) => {
        calls.push(`add ${email}`);
        if (failures > 0) {
          failures -= 1;
          return Promise.resolve({ ok: false, reason: 'unreachable' });
        }
        return Promise.resolve({ ok: true });
      },
      remove: (email: string) => {
        calls.push(`remove ${email}`);
        return Promise.reject(new Error('down'));
      },
      ...serviceParts,
    };
    const list = accessList({ ...env, ACCESS_SYNC: binding });
    await list.add('convidada@example.org');
    expect(calls).toEqual(['add convidada@example.org', 'add convidada@example.org']);
    await expect(list.remove('convidada@example.org')).resolves.toBeUndefined();
    expect(calls.filter((entry) => entry.startsWith('remove'))).toHaveLength(3);
  });

  it('doesn’t retry when the list is off on purpose', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let count = 0;
    const binding = {
      add: () => {
        count += 1;
        return Promise.resolve({ ok: false, reason: 'disabled' });
      },
      remove: () => Promise.resolve({ ok: true }),
      ...serviceParts,
    };
    await accessList({ ...env, ACCESS_SYNC: binding }).add('a@example.org');
    expect(count).toBe(1);
  });
});
