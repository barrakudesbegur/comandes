import { dehydrate, hydrate, MutationObserver, onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { exampleId, Problem } from '@comandes/contract';

import { ApiError } from '../src/api/errors.ts';
import {
  optimisticUpdate,
  registerMutation,
  type MutationDefinition,
  type MutationVariables,
} from '../src/api/mutation-core.ts';

interface Input {
  readonly id: string;
}

function client(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function dependencies() {
  return {
    normalizeError: (error: unknown) =>
      error instanceof ApiError ? error : new ApiError('unexpected', String(error), { cause: error }),
    notifyError: vi.fn<(message: string, error: ApiError) => void>(),
  };
}

function observe(queryClient: QueryClient, key: readonly string[]) {
  return new MutationObserver<string, ApiError, MutationVariables<Input>, unknown>(queryClient, { mutationKey: key });
}

const LIST = ['orders'] as const;

describe('optimistic mutations', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    onlineManager.setOnline(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    onlineManager.setOnline(true);
  });

  it('applies the change at once and keeps it when the server agrees', async () => {
    const queryClient = client();
    queryClient.setQueryData(LIST, ['a']);
    const run = vi.fn((input: Input) => Promise.resolve(input.id));
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'add'],
      run,
      optimistic: (cache, input) => optimisticUpdate<string[]>(cache, LIST, (list) => [...(list ?? []), input.id]),
    };
    registerMutation(queryClient, definition, dependencies());
    const observer = observe(queryClient, definition.key);
    const done = observer.mutate({ input: { id: 'b' }, idempotencyKey: 'key-0000000000000001' });
    await vi.advanceTimersByTimeAsync(0);
    expect(queryClient.getQueryData(LIST)).toStrictEqual(['a', 'b']);
    await done;
    expect(queryClient.getQueryData(LIST)).toStrictEqual(['a', 'b']);
    expect(run).toHaveBeenCalledWith({ id: 'b' }, { idempotencyKey: 'key-0000000000000001' });
  });

  it('retries a dropped request with the same Idempotency-Key', async () => {
    const queryClient = client();
    const keys: string[] = [];
    let calls = 0;
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'flaky'],
      run: (_input, request) => {
        keys.push(request.idempotencyKey);
        calls += 1;
        return calls < 3 ? Promise.reject(new ApiError('network', 'offline')) : Promise.resolve('ok');
      },
    };
    registerMutation(queryClient, definition, dependencies());
    const done = observe(queryClient, definition.key).mutate({
      input: { id: 'x' },
      idempotencyKey: 'key-0000000000000002',
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toBe('ok');
    expect(keys).toStrictEqual(['key-0000000000000002', 'key-0000000000000002', 'key-0000000000000002']);
  });

  it('rides out a 20 s outage the phone thinks is online, and gives up a 5xx after 3 retries', async () => {
    const queryClient = client();
    queryClient.setQueryData(LIST, ['a']);
    const deps = dependencies();
    let calls = 0;
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'outage'],
      // No answer for the first 20 s (the API unreachable while NetInfo still says online), then it goes through.
      run: () => {
        calls += 1;
        return Date.now() < 20_000 ? Promise.reject(new ApiError('network', 'no answer')) : Promise.resolve('ok');
      },
      optimistic: (cache, input) => optimisticUpdate<string[]>(cache, LIST, (list) => [...(list ?? []), input.id]),
    };
    registerMutation(queryClient, definition, deps);
    vi.setSystemTime(0);
    const done = observe(queryClient, definition.key).mutate({
      input: { id: 'sale' },
      idempotencyKey: 'key-0000000000000005',
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(done).resolves.toBe('ok');
    expect(calls).toBeGreaterThan(4);
    expect(queryClient.getQueryData(LIST)).toStrictEqual(['a', 'sale']);
    expect(deps.notifyError).not.toHaveBeenCalled();

    const broken = vi.fn(() => Promise.reject(new ApiError('unexpected', 'boom', { status: 500 })));
    const fails: MutationDefinition<Input, string> = { key: ['orders', 'broken'], run: broken };
    registerMutation(queryClient, fails, deps);
    const failed = observe(queryClient, fails.key).mutate({
      input: { id: 'y' },
      idempotencyKey: 'key-0000000000000006',
    });
    failed.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(60_000);
    await expect(failed).rejects.toBeInstanceOf(ApiError);
    expect(broken).toHaveBeenCalledTimes(4);
  });

  it('rolls back and tells the member when the server refuses', async () => {
    const queryClient = client();
    queryClient.setQueryData(LIST, ['a']);
    const deps = dependencies();
    const refusal = new ApiError('problem', 'Sold out', {
      status: 409,
      problem: Problem.parse({
        type: 'https://comandes.barrakudesbegur.org/problems/sold-out',
        title: 'Sold out',
        status: 409,
        code: 'soldOut',
        menuEntryId: exampleId('menuEntry'),
        remaining: 0,
        requested: 1,
      }),
    });
    const run = vi.fn(() => Promise.reject(refusal));
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'refused'],
      run,
      optimistic: (cache, input) => optimisticUpdate<string[]>(cache, LIST, (list) => [...(list ?? []), input.id]),
    };
    registerMutation(queryClient, definition, deps);
    const done = observe(queryClient, definition.key).mutate({
      input: { id: 'b' },
      idempotencyKey: 'key-0000000000000003',
    });
    await expect(done).rejects.toBe(refusal);
    expect(run).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(LIST)).toStrictEqual(['a']);
    expect(deps.notifyError).toHaveBeenCalledWith('Esgotat', refusal);
  });

  it('after a rollback, fetches the server’s truth again: another member’s change may have come in meanwhile', async () => {
    const queryClient = client();
    let server = ['a'];
    queryClient.setQueryData(LIST, ['a']);
    // The list is on screen (an observer), so invalidating it refetches it.
    const unsubscribe = new QueryObserver(queryClient, {
      queryKey: LIST,
      queryFn: () => Promise.resolve(server),
      staleTime: Infinity,
    }).subscribe(() => undefined);
    const conflict = new ApiError('problem', 'Conflict', {
      status: 409,
      problem: Problem.parse({
        type: 'https://comandes.barrakudesbegur.org/problems/invalid-transition',
        title: 'Invalid transition',
        status: 409,
        code: 'invalidTransition',
        orderStatus: 'cancelled',
        command: 'markTicketReady',
      }),
    });
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'raced'],
      run: () => {
        // Meanwhile another member changed the list, and the socket wrote it into the cache.
        server = ['a', 'c'];
        queryClient.setQueryData(LIST, server);
        return Promise.reject(conflict);
      },
      optimistic: (cache, input) => optimisticUpdate<string[]>(cache, LIST, (list) => [...(list ?? []), input.id]),
    };
    const deps = dependencies();
    registerMutation(queryClient, definition, deps);
    const done = observe(queryClient, definition.key).mutate({
      input: { id: 'b' },
      idempotencyKey: 'key-0000000000000009',
    });
    await expect(done).rejects.toBe(conflict);
    await vi.advanceTimersByTimeAsync(0);
    expect(queryClient.getQueryData(LIST)).toStrictEqual(['a', 'c']);
    expect(deps.notifyError).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('pauses offline, survives a restart, and resumes with the same key', async () => {
    onlineManager.setOnline(false);
    const first = client();
    const definition: MutationDefinition<Input, string> = {
      key: ['orders', 'queued'],
      run: () => Promise.resolve('sent'),
    };
    registerMutation(first, definition, dependencies());
    void observe(first, definition.key)
      .mutate({ input: { id: 'q' }, idempotencyKey: 'key-0000000000000004' })
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.getMutationCache().getAll()[0]?.state.isPaused).toBe(true);

    // The app is killed: what's persisted is the dehydrated cache. It must survive JSON, and a deep copy stands
    // in for writing and reading it back.
    const dehydrated = dehydrate(first, { shouldDehydrateMutation: (mutation) => mutation.state.isPaused });
    expect(JSON.parse(JSON.stringify(dehydrated))).toEqual(structuredClone(dehydrated));
    const persisted = structuredClone(dehydrated);

    const second = client();
    const run = vi.fn((_input: Input, _request: { readonly idempotencyKey: string }) => Promise.resolve('sent'));
    registerMutation(second, { ...definition, run }, dependencies());
    hydrate(second, persisted);
    onlineManager.setOnline(true);
    await second.resumePausedMutations();
    expect(run).toHaveBeenCalledWith({ id: 'q' }, { idempotencyKey: 'key-0000000000000004' });
  });
});
