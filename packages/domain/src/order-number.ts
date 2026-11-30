/**
 * Order numbers (domain.md › Order numbers): short numbers to call orders out, counting from 1 to 99 within an event
 * and then going round. Never unique on their own.
 * - The next number is the first one after the last issued that no open order holds.
 * - If all 99 are held, numbering carries on from 100 (the first number from 100 up that nobody holds).
 * - On-the-spot orders get no number, and an order paid now gets its number once its payment succeeds, so only
 *   placed and ready orders hold one.
 */

export const ORDER_NUMBER_MIN = 1;
export const ORDER_NUMBER_CYCLE = 99;

/**
 * The next order number.
 * @param lastIssued the last number given out at this event, or `undefined` before the first.
 * @param held the numbers of the event's placed and ready orders.
 */
export function allocateOrderNumber(lastIssued: number | undefined, held: ReadonlySet<number>): number {
  // After a number above 99, the round starts again at 1.
  const start = lastIssued === undefined || lastIssued >= ORDER_NUMBER_CYCLE ? ORDER_NUMBER_MIN : lastIssued + 1;
  for (let step = 0; step < ORDER_NUMBER_CYCLE; step += 1) {
    const candidate = ((start - 1 + step) % ORDER_NUMBER_CYCLE) + 1;
    if (!held.has(candidate)) return candidate;
  }
  let overflow = ORDER_NUMBER_CYCLE + 1;
  while (held.has(overflow)) overflow += 1;
  return overflow;
}

/** Order numbers are called out, so they're plain digits: `7`, `42`, `103`. */
export function formatOrderNumber(number: number): string {
  return String(number);
}
