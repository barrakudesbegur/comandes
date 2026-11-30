import { z } from 'zod';

/**
 * The Zero Trust list `comandes-external` (ADR 0005), edited by the separate comandes-access-sync Worker
 * (apps/access-sync) through the `ACCESS_SYNC` service binding, so this Worker never holds the broad Zero Trust
 * token. Where there's no binding (local development, the tests, staging until its access-sync Worker is deployed)
 * it does nothing and says so in the log.
 *
 * W1's invitation procedures call `add` when an invitation is created, and `remove` when the email's last live
 * invitation ends. Both retry three times, and never throw: an invitation is still made if the list can't be
 * edited, and the log says so for an admin to fix by hand.
 */

export interface AccessList {
  add: (email: string) => Promise<void>;
  remove: (email: string) => Promise<void>;
}

interface AccessSyncBinding {
  add: (email: string) => Promise<unknown>;
  remove: (email: string) => Promise<unknown>;
}

/** The RPC stub of the binding, checked by shape (it isn't in `Env`: wrangler types reads the top level only). */
function bindingOf(env: Env): AccessSyncBinding | undefined {
  const value: unknown = Reflect.get(env, 'ACCESS_SYNC');
  if (value === undefined || value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    return undefined;
  }
  const add: unknown = Reflect.get(value, 'add');
  const remove: unknown = Reflect.get(value, 'remove');
  if (typeof add !== 'function' || typeof remove !== 'function') return undefined;
  return {
    add: (email) => {
      const result: unknown = Reflect.apply(add, value, [email]);
      return Promise.resolve(result);
    },
    remove: (email) => {
      const result: unknown = Reflect.apply(remove, value, [email]);
      return Promise.resolve(result);
    },
  };
}

const Result = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), reason: z.string(), status: z.int().optional() }),
]);

const ATTEMPTS = 3;
const DELAYS_MS = [200, 1000];

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function call(binding: AccessSyncBinding, op: 'add' | 'remove', email: string): Promise<void> {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const result = Result.safeParse(await binding[op](email));
      if (result.success && result.data.ok) return;
      const reason = result.success && !result.data.ok ? result.data.reason : 'unexpected answer';
      // Off on purpose, or an address it can't take: trying again changes nothing.
      if (reason === 'disabled' || reason === 'invalidEmail') {
        console.warn(`comandes-access-sync didn't ${op} an email`, { reason });
        return;
      }
      console.error(`comandes-access-sync couldn't ${op} an email`, { attempt, reason });
    } catch (error) {
      console.error(`comandes-access-sync unreachable (${op})`, { attempt, error });
    }
    const delay = DELAYS_MS[attempt - 1];
    if (delay !== undefined) await wait(delay);
  }
}

export function accessList(env: Env): AccessList {
  const binding = bindingOf(env);
  if (binding === undefined) {
    const skip = (op: string) => () => {
      console.warn(`No ACCESS_SYNC binding: the Zero Trust list isn't edited (${op})`);
      return Promise.resolve();
    };
    return { add: skip('add'), remove: skip('remove') };
  }
  return { add: (email) => call(binding, 'add', email), remove: (email) => call(binding, 'remove', email) };
}
