/**
 * The Zero Trust list `comandes-external` (ADR 0005), edited by the separate comandes-access-sync Worker through the
 * `ACCESS_SYNC` service binding. A stub until W3 writes it: W3 owns this file. Never throws.
 */
export interface AccessList {
  add: (email: string) => Promise<void>;
  remove: (email: string) => Promise<void>;
}

export function accessList(_env: Env): AccessList {
  return { add: () => Promise.resolve(), remove: () => Promise.resolve() };
}
