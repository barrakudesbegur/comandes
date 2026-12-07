import type { MemberId, TableId } from '@comandes/domain';

/**
 * «Qui se l'emporta?» (screens.md › Sidebar): the bar marks a delivery on its way in the name of the member who
 * carries it, a runner without the app at hand, say. The likely runner is whoever has the delivery's table assigned,
 * so they come first, marked «La seva taula». Pure, so it's unit tested (test/bar-take.test.ts).
 */
export interface TableAssignment {
  readonly memberId: MemberId;
  readonly tableIds: readonly TableId[];
}

/** The members a table is assigned to, in the assignments' order. None for a place, or a table nobody has. */
export function runnersFor(
  destination: { readonly kind: 'table'; readonly tableId: TableId } | { readonly kind: 'place' },
  assignments: readonly TableAssignment[],
): readonly MemberId[] {
  if (destination.kind !== 'table') return [];
  return assignments.filter((entry) => entry.tableIds.includes(destination.tableId)).map((entry) => entry.memberId);
}

/** The roster with `first` on top (in the roster's own order), then everyone else as it was. */
export function runnerOrder<T extends { readonly id: MemberId }>(
  roster: readonly T[],
  first: readonly MemberId[],
): readonly T[] {
  const ahead = new Set(first);
  return [...roster.filter((member) => ahead.has(member.id)), ...roster.filter((member) => !ahead.has(member.id))];
}
