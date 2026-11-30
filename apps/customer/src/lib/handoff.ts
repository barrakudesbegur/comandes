import { type CustomerToken, isToken } from '@comandes/domain';

/**
 * The customer token's handoff into an iPhone Home Screen app, which has its own storage, apart from Safari's. Before
 * the page is added to the Home Screen, the order page puts the token in the URL's fragment (`#ct=…`, never sent to a
 * server), and the Home Screen app takes it on its first open.
 *
 * A link can carry anyone's token, and adopting it would make the phone order as someone else (security review C1).
 * So it's adopted only inside the Home Screen app, only while that app has no token for the event, and never over
 * one. The fragment is always cleared, so the token doesn't stay in the address or in a link copied from it.
 */
export interface HandoffDecision {
  /** The fragment carries a handoff: clear it from the address. */
  readonly clear: boolean;
  /** The token to keep, if this is the Home Screen app's first open for the event. */
  readonly adopt?: CustomerToken;
}

const HANDOFF = /(?:^#|&)ct=([^&]*)/u;

export function handoffDecision(
  hash: string,
  context: { readonly standalone: boolean; readonly hasToken: boolean },
): HandoffDecision {
  const match = HANDOFF.exec(hash);
  if (match === null) return { clear: false };
  const token = match[1];
  if (token === undefined || !isToken('customer', token)) return { clear: true };
  if (!context.standalone || context.hasToken) return { clear: true };
  return { clear: true, adopt: token };
}

/** The fragment the order page sets before «Afegeix a la pantalla d'inici». */
export function handoffHash(token: CustomerToken): string {
  return `#ct=${token}`;
}
