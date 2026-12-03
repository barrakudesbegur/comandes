import { useAssignments, useNow, useOpenOrders, useViewer } from './hooks.ts';
import { badgeCounts } from './model.ts';

/**
 * The tab bar's counts (screens.md › Home of an event): Comandes, my open orders (placed or taken by me); Per portar,
 * what I'm carrying plus the untaken ready deliveries announced to me (my tables, tables nobody has, and places), plus
 * the pickups nobody came for that can be brought (ADR 0014), counted again every half minute.
 */
export function useOrderBadges(): { readonly comandes: number; readonly 'per-portar': number } {
  const viewer = useViewer();
  const { orders } = useOpenOrders();
  const assignments = useAssignments();
  const now = useNow();
  const counts = badgeCounts(orders, viewer.memberId, assignments, now);
  return { comandes: counts.comandes, 'per-portar': counts.perPortar };
}
