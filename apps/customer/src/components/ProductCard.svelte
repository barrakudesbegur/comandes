<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';

  import { fromPriceCents } from '@comandes/domain';

  import type { Category, MenuEntry } from '../lib/api/index.ts';
  import { entryLeft, entryOnSale, entrySoldOut } from '../lib/availability.ts';
  import { eur, left as leftText, leftTitle } from '../lib/format.ts';
  import { illustrationUrl } from '../lib/illustration.ts';
  import { entryTone, toneVar } from '../lib/tone.ts';
  import AgeMark from './AgeMark.svelte';
  import Icon from './Icon.svelte';
  import Sticker from './Sticker.svelte';

  /**
   * A menu card: the category's pastel, the sticker, the badges (the no-under-18 sign, Esgotat, Queden N), the price
   * and the "+". An entry with nothing whole left to pick (every Refresc gone, say) is «Esgotat» like a sold-out one.
   */
  interface Props {
    entry: MenuEntry;
    category: Category | undefined;
    eager?: boolean;
    onpick: (entry: MenuEntry) => void;
  }

  const { entry, category, eager = false, onpick }: Props = $props();

  const onSale = $derived(entryOnSale(entry));
  const soldOut = $derived(entrySoldOut(entry));
  const unavailableReason = $derived(
    entry.availability.kind === 'unavailable' ? (entry.availability.reason ?? 'No disponible') : undefined,
  );
  const left = $derived(onSale ? entryLeft(entry) : undefined);
  // A badge that turns up while the menu is open (the stream sold the last ones) pops in.
  const pop = $derived({ start: 0.6, duration: prefersReducedMotion.current ? 0 : 240, easing: backOut });
  const price = $derived(fromPriceCents(entry) ?? 0);
  const varies = $derived(
    new Set(entry.variants.map((variant) => variant.priceCents)).size > 1 ||
      entry.optionGroups.some((group) => group.options.some((option) => option.priceDeltaCents !== 0) && group.min > 0),
  );
  const priceText = $derived(`${varies ? 'des de ' : ''}${eur(price)}`);
  const aria = $derived(
    [
      entry.name,
      priceText,
      // Why it costs this now (ADR 0013), as is.
      entry.priceLabel,
      // The no-under-18 sign has no words of its own: say what it means.
      entry.alcohol ? "amb alcohol, només per a majors d'edat" : undefined,
      soldOut ? 'esgotat' : undefined,
      unavailableReason,
      left === undefined ? undefined : leftText(left),
    ]
      .filter((part) => part !== undefined)
      .join(', '),
  );
</script>

<button
  type="button"
  class="pcard"
  class:off={!onSale}
  style:background={onSale ? toneVar(entryTone(entry, category)) : undefined}
  aria-label={aria}
  aria-disabled={!onSale}
  onclick={() => {
    onpick(entry);
  }}
>
  <Sticker src={illustrationUrl(entry)} size={104} {eager} dim={!onSale} class="pcard-art" />
  {#if entry.alcohol || !onSale || left !== undefined}
    <span class="tags">
      {#if entry.alcohol}<AgeMark />{/if}
      {#if soldOut}
        <span class="stk stk-off stk-b" in:scale={pop}>Esgotat</span>
      {:else if unavailableReason !== undefined}
        <span class="stk stk-off stk-b">{unavailableReason}</span>
      {:else if left !== undefined}
        <span class="stk stk-warn stk-b" in:scale={pop}>{leftTitle(left)}</span>
      {/if}
    </span>
  {/if}
  <span class="name" class:muted={!onSale}>{entry.name}</span>
  {#if entry.description !== undefined}<span class="desc">{entry.description}</span>{/if}
  {#if entry.priceLabel !== undefined}<span class="price-label">{entry.priceLabel}</span>{/if}
  <span class="row">
    <span class="price" class:struck={!onSale}>{priceText}</span>
    {#if onSale}
      <span class="plus" aria-hidden="true"><Icon name="plus" size={18} stroke={3} /></span>
    {/if}
  </span>
</button>

<style>
  .pcard {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    gap: 2px;
    width: 100%;
    min-height: 188px;
    padding: 116px 10px 12px 14px;
    border: 0;
    border-radius: var(--radius-card);
    box-shadow: var(--shadow);
    color: var(--text);
    text-align: left;
    transition: transform 0.12s ease;
  }

  .pcard:active {
    transform: scale(0.97);
  }

  .off {
    background: var(--cat-off);
    box-shadow: none;
    cursor: not-allowed;
  }

  .pcard :global(.pcard-art) {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 104px;
    height: 104px;
  }

  .pcard .price-label {
    margin-top: 2px;
  }

  .tags {
    position: absolute;
    top: 12px;
    left: 11px;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  /* Two lines before it's cut, so long names and large text stay readable. */
  .name {
    display: -webkit-box;
    overflow: hidden;
    font-family: var(--font-display);
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.3125rem;
    overflow-wrap: anywhere;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .muted {
    color: var(--text-2);
  }

  .desc {
    display: -webkit-box;
    overflow: hidden;
    color: var(--text-2);
    font-size: 0.7813rem;
    font-weight: 700;
    line-height: 1rem;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 36px;
    margin-top: 4px;
  }

  .price {
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 800;
    line-height: 1.5rem;
    white-space: nowrap;
  }

  .struck {
    color: var(--text-2);
    text-decoration: line-through;
    text-decoration-thickness: 2px;
  }

  .plus {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--primary);
    box-shadow: var(--shadow-sm);
    color: var(--on-primary);
  }

  @media (prefers-reduced-motion: reduce) {
    .pcard:active {
      transform: none;
    }
  }
</style>
