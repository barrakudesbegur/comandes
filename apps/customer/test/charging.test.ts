import { afterEach, describe, expect, it, vi } from 'vitest';

import { api, ApiProblem, NetworkError } from '../src/lib/api/index.ts';
import { payOrderWithCard } from '../src/lib/card-form.svelte.ts';
import { sendCharge } from '../src/lib/charging.ts';
import { id } from './fixtures.ts';

/** A card the API charges itself: sent once, waited for, and never followed by another payment while nobody knows. */

const problem = (code: 'conflict' | 'featureDisabled' | 'idempotencyKeyInUse', status: number) =>
  new ApiProblem({
    type: 'about:blank',
    title: code,
    status,
    code,
    ...(code === 'featureDisabled' ? { feature: 'cardForm' } : {}),
  });
const soon = () => Promise.resolve();
const no = () => Promise.resolve(false);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sendCharge', () => {
  it('asks again with the same key when the answer is lost or still coming', async () => {
    const keys: string[] = [];
    const answers = [new NetworkError(new Error('timeout')), problem('idempotencyKeyInUse', 409)];
    const paid = await sendCharge(
      (key) => {
        keys.push(key);
        const failed = answers.shift();
        return failed === undefined ? Promise.resolve({ outcome: 'paid' as const }) : Promise.reject(failed);
      },
      no,
      soon,
    );
    expect(paid).toEqual({ outcome: 'paid' });
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(1);
  });

  it('with no answer at all, waits if the API has it being charged, and fails if it never got there', async () => {
    const lost = () => Promise.reject(new NetworkError(new Error('timeout')));
    expect(await sendCharge(lost, () => Promise.resolve(true), soon)).toEqual({ outcome: 'pending' });
    await expect(sendCharge(lost, no, soon)).rejects.toBeInstanceOf(NetworkError);
    await expect(sendCharge(lost, lost, soon)).rejects.toBeInstanceOf(NetworkError);
  });

  it('waits too when another charge is on its way, and never insists once it’s switched off', async () => {
    const send = vi.fn(() => Promise.reject(problem('conflict', 409)));
    expect(await sendCharge(send, no, soon)).toEqual({ outcome: 'pending' });
    const off = vi.fn(() => Promise.reject(problem('featureDisabled', 503)));
    await expect(sendCharge(off, no, soon)).rejects.toMatchObject({ code: 'featureDisabled' });
    expect([send.mock.calls.length, off.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('the requests that charge a card', () => {
  it('give the bank its time, and only those', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const answer = { outcome: 'refused' };
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(answer)));
    await payOrderWithCard(
      id('event', 1),
      id('order', 1),
      { form: 'f', operationId: 'a998ca443f05c8ff' },
      false,
      'ct_x',
    );
    expect(timeout).toHaveBeenLastCalledWith(70_000);
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ card: null })));
    await api.savedCard(id('event', 1), 'ct_x');
    expect(timeout).toHaveBeenLastCalledWith(15_000);
  });
});
