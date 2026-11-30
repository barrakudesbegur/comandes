import { type IllustrationPick, resolveIllustration } from '@comandes/domain';

import placeholderUrl from '../../../../design/illustrations/placeholder.svg?url';
import type { Illustration, MenuEntry, OrderLine } from './api/index.ts';

/** The neutral sticker for anything without its own drawing (domain.md › Catalog, step 5). */
export const PLACEHOLDER_ILLUSTRATION = placeholderUrl;

/**
 * The sticker to show for an entry and what's picked, by the domain's rule (the most specific match wins:
 * combination, option, variant, product, placeholder). Every app shows the same one.
 */
export function illustrationUrl(entry: MenuEntry, pick: IllustrationPick = { optionIds: [] }): string {
  const resolved = resolveIllustration<Illustration>(entry, pick);
  return resolved.level === 'placeholder' ? PLACEHOLDER_ILLUSTRATION : resolved.illustration.url;
}

/** An order line keeps the sticker it showed when it was ordered. */
export function lineIllustrationUrl(line: OrderLine): string {
  return line.kind === 'menuEntry' && line.illustration !== undefined
    ? line.illustration.url
    : PLACEHOLDER_ILLUSTRATION;
}
