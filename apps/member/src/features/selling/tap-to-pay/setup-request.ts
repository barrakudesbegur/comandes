import { useSyncExternalStore } from 'react';

/**
 * «Perfil › Tap to Pay a l’iPhone › Activar» (or «Configurar», while iOS still has a permission to ask) opens the setup
 * wizard, which lives over the event's screens (TapToPayIntro.tsx), without its Hero step. Outside React, like the toasts: a count that goes up per request.
 */
let requests = 0;
const listeners = new Set<() => void>();

export function openTapSetup(): void {
  requests += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** How many times the wizard was asked for: a change means open it. */
export function useTapSetupRequests(): number {
  return useSyncExternalStore(
    subscribe,
    () => requests,
    () => requests,
  );
}
