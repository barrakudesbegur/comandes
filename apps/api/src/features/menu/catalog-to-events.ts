import type { RequestId } from '@comandes/domain';

import type { CategoryView, ProductView } from '../../db/catalog.ts';
import { listEvents } from '../../db/events.ts';
import { callRoom } from '../../room/stub.ts';

/**
 * Sends saved catalog products, and saved categories, to every event that isn't closed (D1's registry), where
 * `menu.followCatalog` brings their menu entries, and the menu's copy of each category, in line
 * (src/features/menu/follow-catalog.ts). The rooms run side by side, and the save waits
 * for them: there are only a few events, and whoever saved (the editor, the seed, scripts/production-data.ts) reads
 * the menus next. A room that fails is logged and left behind, never failing the save: the catalog is already
 * written, and saving the product again catches it up.
 */
export async function catalogToEvents(
  env: Env,
  saved: { readonly products?: readonly ProductView[]; readonly categories?: readonly CategoryView[] },
  requestId: RequestId | undefined,
): Promise<{ readonly events: number; readonly entriesUpdated: number; readonly failed: number }> {
  const { products = [], categories = [] } = saved;
  if (products.length === 0 && categories.length === 0) return { events: 0, entriesUpdated: 0, failed: 0 };
  const events = (await listEvents(env.DB)).filter((event) => event.status !== 'closed');
  const results = await Promise.allSettled(
    events.map((event) =>
      callRoom(
        env,
        event.id,
        'menu.followCatalog',
        { products, ...(categories.length === 0 ? {} : { categories }) },
        { caller: { kind: 'system' }, ...(requestId === undefined ? {} : { requestId }) },
      ),
    ),
  );
  let entriesUpdated = 0;
  let failed = 0;
  for (const [index, result] of results.entries()) {
    if (result.status === 'fulfilled') {
      entriesUpdated += result.value.value.updated.length;
      continue;
    }
    failed += 1;
    console.error('The catalog didn’t reach an event', events[index]?.id, result.reason);
  }
  return { events: events.length, entriesUpdated, failed };
}
