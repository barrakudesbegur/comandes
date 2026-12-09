import { memberKindForEmail, normalizeEmail } from '@comandes/domain';

import { constantTimeEqual, hashToken } from './crypto.ts';

/**
 * The app stores' reviewer sign-in (ADR 0009). Apple's and Google's reviewers need a username and a password, and
 * can't get through Cloudflare Access, so this one account signs in with the Worker's `REVIEW_SIGN_IN_PASSWORD`:
 * - its address can't receive mail and isn't @barrakudesbegur.org, so it's an external member, who works only at
 *   the events an admin invites it to (the demo event, docs/ops/app-review.md) and never at the real ones;
 * - it's never an admin: the sign-in refuses one.
 */
export const REVIEW_ACCOUNT_EMAIL = 'revisio@comandes.invalid';
export const REVIEW_ACCOUNT_NAME = 'Revisió';

/**
 * The event the review account is invited to: «Demostració», open while a review may come, with nobody working at
 * it. The release guards don't count it as open (`GET /health` › `openEvents`, scripts/deploy.ts): a deploy only
 * reconnects the reviewer.
 */
export { DEMO_EVENT_SLUG } from '@comandes/domain';

// An address on our own domain would make the account a barrakudes member, who works at every event.
if (memberKindForEmail(REVIEW_ACCOUNT_EMAIL) !== 'external') {
  throw new Error('The review account must be an external member');
}

/**
 * Whether the username is the review account's and the password is the Worker's. Both passwords are compared as
 * keyed hashes, so the comparison takes the same time whatever their lengths.
 */
export async function reviewCredentialsMatch(
  pepper: string,
  expectedPassword: string,
  given: { readonly username: string; readonly password: string },
): Promise<boolean> {
  const [presented, expected] = await Promise.all([
    hashToken(pepper, `review:${given.password}`),
    hashToken(pepper, `review:${expectedPassword}`),
  ]);
  const passwordMatches = constantTimeEqual(presented, expected);
  return passwordMatches && normalizeEmail(given.username) === REVIEW_ACCOUNT_EMAIL;
}
