/**
 * Lines struck through at the bar (screens.md › Queue: «Tapping a line strikes it through»). They're this device's
 * own help for preparing, not something the API keeps, so they live in the device's storage (stores.ts) and go once
 * the ticket leaves the queue. Pure, so it's unit tested.
 */
export function toggleStrike(struck: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(struck);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** Keeps only the strikes of lines still in the queue. Returns the same set when nothing changes. */
export function pruneStrikes(struck: ReadonlySet<string>, live: ReadonlySet<string>): ReadonlySet<string> {
  let changed = false;
  const next = new Set<string>();
  for (const key of struck) {
    if (live.has(key)) next.add(key);
    else changed = true;
  }
  return changed ? next : struck;
}

/** Whether every line of a ticket is struck: the card turns green, ready for «Llest». */
export function allStruck(struck: ReadonlySet<string>, lineKeys: readonly string[]): boolean {
  return lineKeys.length > 0 && lineKeys.every((key) => struck.has(key));
}
