import { onlineManager, useMutationState } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { useSyncExternalStore, type ReactNode } from 'react';

import { onCacheRestored, persistOptions, queryClient } from './query-client.ts';

/**
 * The data layer's provider: the QueryClient, with its cache restored from storage before the first query runs.
 * Once restored, mutations paused by a drop or an app restart resume, and what's on screen refreshes.
 */
export function ApiProvider({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
      onSuccess={() => {
        void onCacheRestored();
      }}
    >
      {children}
    </PersistQueryClientProvider>
  );
}

function subscribeOnline(listener: () => void): () => void {
  return onlineManager.subscribe(listener);
}

function isOnline(): boolean {
  return onlineManager.isOnline();
}

/** Whether the device has a network, as the data layer sees it (NetInfo). */
export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, isOnline);
}

/** How many changes are waiting for the connection to come back. */
export function usePendingChanges(): number {
  return useMutationState({ filters: { predicate: (mutation) => mutation.state.isPaused } }).length;
}
