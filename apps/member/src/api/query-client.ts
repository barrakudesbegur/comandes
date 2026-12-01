import NetInfo from '@react-native-community/netinfo';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { focusManager, MutationCache, onlineManager, QueryCache, QueryClient } from '@tanstack/react-query';
import type { PersistedClient, PersistQueryClientOptions } from '@tanstack/react-query-persist-client';
import Constants from 'expo-constants';
import { AppState, Platform } from 'react-native';
import { z } from 'zod';

import { storage, storageKeys } from '@/platform/storage';

import { noticeSessionError } from './client.ts';
import { isRetryable, logApiError, type ApiError } from './errors.ts';
import { PERSIST_IN_FLIGHT } from './mutation-core.ts';

declare module '@tanstack/react-query' {
  interface Register {
    /** Every query and mutation fails with an `ApiError` (the query functions and mutation runners convert). */
    defaultError: ApiError;
  }
}

const DAY = 24 * 60 * 60 * 1000;

/**
 * The app's one QueryClient.
 * - Queries are `offlineFirst`: cached data shows at once and is refetched when it's stale and there's a connection.
 * - Mutations are `online`: offline they pause, and resume by themselves when the connection comes back.
 * - The cache, paused mutations included, persists for a day (ADR 0007), so a member who loses signal, or whose app
 *   is killed, keeps what's on screen and the taps they made.
 */
export const queryClient = new QueryClient({
  // A 401 that got this far ends the session (src/api/client.ts › noticeSessionError). Every final failure goes to the
  // device log with the API's code and `detail`, which the screen never shows (errors.ts › logApiError).
  queryCache: new QueryCache({
    onError: (error, query) => {
      noticeSessionError(error);
      logApiError(`query ${JSON.stringify(query.queryKey)}`, error);
    },
  }),
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      noticeSessionError(error);
      logApiError(`mutation ${JSON.stringify(mutation.options.mutationKey ?? [])}`, error);
    },
  }),
  defaultOptions: {
    queries: {
      networkMode: 'offlineFirst',
      gcTime: DAY,
      staleTime: 30_000,
      retry: (failureCount, error) => isRetryable(error) && failureCount < 3,
    },
    mutations: {
      networkMode: 'online',
      gcTime: DAY,
    },
  },
});

// Online and focus ------------------------------------------------------------------------------------------------

/**
 * Online means NetInfo sees a network that may reach the internet. `isInternetReachable` is null until it has
 * checked, which counts as online, so a slow check never pauses the app.
 */
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener((state) => {
    setOnline(state.isConnected !== false && state.isInternetReachable !== false);
  }),
);

if (Platform.OS !== 'web') {
  // The web's focus events already drive it; native apps tell it when they come to the foreground.
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener('change', (state) => {
      setFocused(state === 'active');
    });
    return () => {
      subscription.remove();
    };
  });
}

// Persistence -------------------------------------------------------------------------------------------------------

/** The persisted envelope, checked on the way in. Its contents were the API's validated answers when saved. */
const PersistedEnvelope = z.looseObject({
  timestamp: z.number(),
  buster: z.string(),
  clientState: z.looseObject({ queries: z.array(z.unknown()), mutations: z.array(z.unknown()) }),
});

function deserialize(raw: string): PersistedClient {
  const value: unknown = JSON.parse(raw);
  const parsed = PersistedEnvelope.safeParse(value);
  if (!parsed.success) throw new Error('The persisted cache has an unknown shape');
  // The envelope was checked just above; its queries and mutations are TanStack's own dehydrated state.
  return value as PersistedClient;
}

/**
 * A mutation saved while it was still retrying is saved as paused, so after a restart `resumePausedMutations` runs it
 * again (with the same Idempotency-Key), as it does for one paused offline.
 */
function serialize(client: PersistedClient): string {
  return JSON.stringify({
    ...client,
    clientState: {
      ...client.clientState,
      mutations: client.clientState.mutations.map((mutation) =>
        mutation.state.isPaused ? mutation : { ...mutation, state: { ...mutation.state, isPaused: true } },
      ),
    },
  });
}

const persister = createAsyncStoragePersister({
  storage: {
    getItem: (key) => storage.getString(key) ?? null,
    setItem: (key, value) => {
      storage.set(key, value);
    },
    removeItem: (key) => {
      storage.remove(key);
    },
  },
  key: storageKeys.queryCache,
  throttleTime: 1000,
  serialize,
  deserialize,
});

/** A new app version drops the old cache, whose shapes may have changed. */
const buster = `${Constants.expoConfig?.version ?? '0'}+2`;

export const persistOptions: Omit<PersistQueryClientOptions, 'queryClient'> = {
  persister,
  maxAge: DAY,
  buster,
  dehydrateOptions: {
    // Successful queries (unless their meta says `persist: false`), the mutations paused while offline, and those
    // still retrying a drop the phone didn't notice (mutation-core.ts › NETWORK_RETRIES), so a restart doesn't lose
    // them. Nothing that carries a PIN is a mutation (features/session/mutations.ts › useSetPin).
    shouldDehydrateQuery: (query) => query.state.status === 'success' && query.meta?.['persist'] !== false,
    shouldDehydrateMutation: (mutation) =>
      mutation.state.isPaused || (mutation.state.status === 'pending' && mutation.meta?.[PERSIST_IN_FLIGHT] === true),
  },
};

/** Once the cache is back: run what was paused, then refresh what's on screen. */
export async function onCacheRestored(): Promise<void> {
  await queryClient.resumePausedMutations();
  await queryClient.invalidateQueries();
}

/** Signing out: nothing of this member's stays on the device. */
export async function clearCache(): Promise<void> {
  queryClient.clear();
  await persister.removeClient();
}
