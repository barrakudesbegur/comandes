import type { ReactNode } from 'react';

import type { EventId } from '@comandes/domain';

/**
 * Tap to Pay on the web: there is none, so this provides nothing and `useTapToPay()` stays `off`. Native builds load
 * TapToPayProvider.native.tsx instead (Metro picks it by platform), so Stripe Terminal never reaches the web bundle.
 */
export interface TapToPayProviderProps {
  readonly eventId: EventId;
  readonly children: ReactNode;
}

export function TapToPayProvider({ children }: TapToPayProviderProps): ReactNode {
  return children;
}
