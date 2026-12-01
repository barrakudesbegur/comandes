import { z } from 'zod';

import type { TapStatus } from './context.ts';

/**
 * When Tap to Pay on iPhone's announcement shows (TapToPayIntro.tsx; Apple's review guide, 3.1–3.3 and 4.2), on an
 * iPhone that can take it:
 * - once while Apple's terms wait for an admin (`terms`): an admin accepts them from it, anyone else is told to ask
 *   one (3.8.1);
 * - once when it can be used (`ready`): the first time it's ready, or while Apple sets the phone up, with the
 *   education. That's also how the education reaches members whose admin accepted the terms on the web (4.2).
 *
 * So at most twice per device, and never again once seen as `ready`. Pure, so it's unit tested.
 */
export const IntroSeen = z.enum(['terms', 'ready']);
export type IntroSeen = z.infer<typeof IntroSeen>;
export type IntroMode = IntroSeen;

export function introMode(status: TapStatus, seen: IntroSeen | undefined, iphone: boolean): IntroMode | undefined {
  if (!iphone || seen === 'ready') return undefined;
  if (status.kind === 'needsTerms') return seen === undefined ? 'terms' : undefined;
  if (status.kind === 'ready' || (status.kind === 'connecting' && status.progress !== undefined)) return 'ready';
  return undefined;
}
