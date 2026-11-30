// Placeholder from the scaffold. The client workstream (W4) builds the typed fetch client, the SSE streams with
// catch-up by seq and the member WebSocket here, from @comandes/contract.
export const API_VERSION = 'v1';

/** The API's base URL for a comandes origin: `https://comandes.barrakudesbegur.org` → `…/v1`. */
export function apiBaseUrl(origin: string): string {
  return new URL(`/${API_VERSION}`, origin).href;
}
