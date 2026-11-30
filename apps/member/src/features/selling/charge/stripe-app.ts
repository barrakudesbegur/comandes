/**
 * Stripe's own «Stripe Terminal» app, for cards where Comandes can't take Tap to Pay (iPhones until Apple grants the
 * entitlement, an Android phone that fails the checks, a build without it). docs/ops/runbook.md › Stripe Terminal app
 * on iPhones has the setup; the API links each payment to its order by itself: the payment's Location says which
 * event, and the first whole number in its note which order (apps/api › payments.terminalAppPayment).
 *
 * Stripe documents no link that opens the app with an amount or a note filled in, nor a URL scheme or universal link
 * that opens it at all (docs.stripe.com/terminal/payments/ready-made-apps, checked 2026-12-01; docs/plan.md ›
 * Decisions log). So the charge sheet opens its store page, which offers «Obre», and shows the amount and the note big
 * for the member to type. Pure, so it's unit tested; opening the URLs is open-stripe-app.ts.
 */

/** The app's listings (docs.stripe.com/terminal/payments/ready-made-apps/get-started). */
export const STRIPE_TERMINAL_APP = {
  appStoreId: '6785687390',
  androidPackage: 'com.stripe.standalonepos.android',
} as const;

export type StripeAppPlatform = 'ios' | 'android';

/**
 * The app's store page, in the order to try: the store app's own scheme first (straight to the store, no browser),
 * then the web address, which the store app also answers. `Linking.openURL` needs no declared queries for either.
 */
export function stripeAppStoreUrls(platform: StripeAppPlatform): readonly string[] {
  switch (platform) {
    case 'ios':
      return [
        `itms-apps://apps.apple.com/app/id${STRIPE_TERMINAL_APP.appStoreId}`,
        `https://apps.apple.com/app/id${STRIPE_TERMINAL_APP.appStoreId}`,
      ];
    case 'android':
      return [
        `market://details?id=${STRIPE_TERMINAL_APP.androidPackage}`,
        `https://play.google.com/store/apps/details?id=${STRIPE_TERMINAL_APP.androidPackage}`,
      ];
  }
}

/**
 * What the member writes in the app's note: the order number alone, so it's the first whole number the API finds,
 * and what the app's search matches (it matches the start of a note). Undefined for an order without a number (on the
 * spot): its payment couldn't be linked.
 */
export function stripeAppNote(orderNumber: number | undefined): string | undefined {
  return orderNumber === undefined || !Number.isSafeInteger(orderNumber) || orderNumber < 1
    ? undefined
    : String(orderNumber);
}
