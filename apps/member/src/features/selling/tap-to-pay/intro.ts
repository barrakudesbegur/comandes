import { z } from 'zod';

import type { TapStatus } from './context.ts';

/**
 * When Tap to Pay on iPhone's setup wizard opens by itself on its Hero step (TapToPayIntro.tsx; Apple's review
 * guide, 3.1–3.3 and 4.2), on an iPhone that can take it:
 * - once while Apple's terms wait, for an admin (`terms`), who accepts them in it. Anyone else isn't shown it until
 *   it can be used (the user's call, 2 Dec): the checkout button and the profile tell them to ask an admin (3.8.1);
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
  if (status.kind === 'needsTerms') return seen === undefined && status.canAccept ? 'terms' : undefined;
  if (status.kind === 'ready' || (status.kind === 'connecting' && status.progress !== undefined)) return 'ready';
  return undefined;
}

/** iOS's answer about location so far (location.ts reads it from the app's module). */
export const LocationStatus = z.enum(['granted', 'denied', 'undetermined']);
export type LocationStatus = z.infer<typeof LocationStatus>;

/** A system permission the Tap to Pay setup asks for. */
export type PermissionAsk = 'location' | 'notifications';

/**
 * What the Tap to Pay setup still has to ask, so a wizard step says why first and then asks, before Apple's terms
 * (Apple's review guide, Onboarding merchants: permissions explained with a pre-alert screen and requested "well in
 * advance of the checkout flow"). Only what iOS would still ask: an answer, either way, isn't asked again.
 */
export function permissionsToAsk(
  location: LocationStatus | undefined,
  notificationsUndecided: boolean,
): readonly PermissionAsk[] {
  return [
    ...(location === 'undetermined' ? (['location'] as const) : []),
    ...(notificationsUndecided ? (['notifications'] as const) : []),
  ];
}

/**
 * A step of the setup wizard (TapToPayIntro.tsx):
 * - `hero`: Apple's «Hero» tile (3.2, 6.2), with Apple's call to action on the button;
 * - `location`, `notifications`: a pre-alert each (Apple's HIG: one button, «Continuar», no way to leave), then
 *   iOS's own question;
 * - `terms`: what Apple's terms are, then Apple's own sheet (admins, while they wait: 3.5, 3.8);
 * - `education`: our steps where Apple's «How to Tap» can't show (before iOS 18; 4.2). Apple's own shows over the
 *   wizard on its way to the last step, so it isn't a step;
 * - `done`: «Tot a punt», or Apple's setup progress until then (3.9, 3.9.1).
 */
export type SetupStep = 'hero' | PermissionAsk | 'terms' | 'education' | 'done';

/** The wizard's steps, in order. Only what's left: the dots count these. */
export function setupPlan({
  hero,
  asks,
  terms,
  ourEducation,
}: {
  /** False when it's opened from the profile, already past the announcement. */
  readonly hero: boolean;
  readonly asks: readonly PermissionAsk[];
  /** Apple's terms wait for this admin. */
  readonly terms: boolean;
  /** Apple's «How to Tap» can't show on this iOS. */
  readonly ourEducation: boolean;
}): readonly SetupStep[] {
  return [
    ...(hero ? (['hero'] as const) : []),
    ...asks,
    ...(terms ? (['terms'] as const) : []),
    ...(ourEducation ? (['education'] as const) : []),
    'done',
  ];
}

/** The step after `step`, or `done` if it isn't in the plan (it always ends there). */
export function nextStep(plan: readonly SetupStep[], step: SetupStep): SetupStep {
  const at = plan.indexOf(step);
  return at === -1 ? 'done' : (plan[at + 1] ?? 'done');
}
