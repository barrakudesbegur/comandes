/**
 * What Tap to Pay is called, and which phones may offer it. Pure, so it's unit tested (test/tap-to-pay.test.ts);
 * tap-name.ts picks the name for this platform.
 *
 * On iPhone it's Apple's feature, under the name Apple gives it in Spain: «Tap to Pay en iPhone». Apple's entitlement
 * team asked for exactly that on the checkout button, «per regional requirements», when it granted publishing
 * (Case-ID 23842431, 9 Dec 2026), in place of the toolkit's Catalan «Tap to Pay a l’iPhone»; every place the app
 * names the feature uses it, so the member reads one name. Apple's own toolkit copy (the Hero tile, the push, the
 * how-to sentences) stays as Apple wrote it (strings.ts › intro, stepsIphone). Apple's HIG (Tap to Pay on iPhone ›
 * Checking out) gives a button the long form unless space is constrained, and the marketing rules never shorten it,
 * so the app uses the long form everywhere on iPhone. Android keeps «Tap to Pay».
 */
export const TAP_TO_PAY_IPHONE = 'Tap to Pay en iPhone';
export const TAP_TO_PAY_SHORT = 'Tap to Pay';

export function tapToPayName(os: string): string {
  return os === 'ios' ? TAP_TO_PAY_IPHONE : TAP_TO_PAY_SHORT;
}

/**
 * The oldest iOS that Apple's review guide (v1.8, requirement 1.4) doesn't ask us to warn about: before it, the
 * "OS version not supported" error must say to update iOS.
 */
export const TAP_TO_PAY_IOS_FOR_SURE = '17.6';

/** Whether `version` («17.5.1») is older than `minimum` («17.6»). Unknown versions aren't. */
export function iosOlderThan(version: string | undefined, minimum: string): boolean {
  if (version === undefined) return false;
  const have = version.split('.').map(Number);
  const want = minimum.split('.').map(Number);
  if (have.some((part) => !Number.isInteger(part))) return false;
  for (let index = 0; index < Math.max(have.length, want.length); index += 1) {
    const a = have[index] ?? 0;
    const b = want[index] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

/**
 * Apple 1.1: Tap to Pay on iPhone only on an iPhone XS or later. The machine id («iPhone11,2» is an XS) says which:
 * every XS, XS Max and XR is `iPhone11,…` and later models count up. False for an iPad or an older iPhone; undefined
 * when the id isn't known (a simulator, an odd build): Stripe's own device check decides then.
 */
export function iphoneCanTapToPay(modelId: string | null | undefined): boolean | undefined {
  if (modelId === null || modelId === undefined) return undefined;
  const match = /^iPhone(\d+),\d+$/u.exec(modelId);
  if (match === null) return modelId.startsWith('iPad') || modelId.startsWith('iPod') ? false : undefined;
  return Number(match[1]) >= 11;
}
