/**
 * Pausing customer orders (screens.md › Manager tools): what customers read meanwhile. The bar being full is what the
 * apps say by themselves, so it's sent as no message; anything else goes as the event's `customerOrdering.message`.
 */

/** Why a manager pauses, each with the text it starts from. */
export const PAUSE_REASONS = ['full', 'notOpenYet'] as const;
export type PauseReason = (typeof PAUSE_REASONS)[number];

/** The longest message the API takes (`setCustomerOrdering`). */
export const MAX_PAUSE_MESSAGE_LENGTH = 120;

/** The reason a text still says as it was written, for the chips; none once the manager has changed it. */
export function reasonOf(text: string, texts: Readonly<Record<PauseReason, string>>): PauseReason | undefined {
  return PAUSE_REASONS.find((reason) => texts[reason] === text.trim());
}

/** The message to send, on one line: none for an empty text, or for the one customers read anyway. */
export function messageToSend(text: string, texts: Readonly<Record<PauseReason, string>>): string | undefined {
  const message = text.replaceAll(/\s+/gu, ' ').trim();
  return message === '' || message === texts.full ? undefined : message;
}
