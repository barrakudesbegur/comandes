import type { ReactNode } from 'react';

import { EventProvider } from '@/shell/event-context';

import { setFakeSelling } from '../data/source.ts';
import { fakeEventId } from '../fake/fake-ids.ts';
import { SellingFlow } from '../NovaScreen.tsx';

/**
 * `/dev/selling` (dev builds only): Nova and the charge sheet on the selling fake, signed out, with the Quina menu
 * of the mockups. The pay QR gets paid by a pretend customer after a few seconds, and on-the-spot orders with bar
 * lines are handed over by a pretend bar. Nothing reaches the API.
 */
export function SellingPlayground(): ReactNode {
  setFakeSelling(true);
  return (
    <EventProvider eventId={fakeEventId}>
      <SellingFlow eventId={fakeEventId} eyebrow="Quina Musical 2026 · Prova" />
    </EventProvider>
  );
}
