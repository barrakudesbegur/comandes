import { useAssignments, useOpenOrders, useViewer } from './hooks.ts';
import { badgeCounts } from './model.ts';

/**
 * The tab bar's counts (screens.md › Home of an event): Comandes, my open orders (placed or taken by me); Per portar,
 * what I'm carrying plus the untaken ready deliveries announced to me (my tables, tables nobody has, and places).
 */
export function useOrderBadges(): { readonly comandes: number; readonly 'per-portar': number } {
  const viewer = useViewer();
  const { orders } = useOpenOrders();
  const assignments = useAssignments();
  const counts = badgeCounts(orders, viewer.memberId, assignments);
  return { comandes: counts.comandes, 'per-portar': counts.perPortar };
}
