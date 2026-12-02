/**
 * Whether signing in may ask for notifications. Not on an iPhone that offers Tap to Pay: its setup asks after its own
 * pre-alert («Els avisos»), and Apple's review guide wants every system permission explained first (Onboarding
 * merchants, prose). There, sign-in only registers when permission is already granted. Pure, so it's unit tested.
 */
export function asksForPushAtSignIn(os: string, iphoneOffersTapToPay: boolean): boolean {
  return os !== 'ios' || !iphoneOffersTapToPay;
}
