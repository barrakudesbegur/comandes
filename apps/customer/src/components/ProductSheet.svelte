<script lang="ts">
  import { backOut, quadInOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale } from 'svelte/transition';

  import {
    countedLineName,
    MAX_LINE_QUANTITY,
    MAX_NOTE_LENGTH,
    type OptionId,
    resolveLineName,
    showsVariants,
    type VariantId,
  } from '@comandes/domain';

  import type { Category, MenuEntry, MenuSuggestion } from '../lib/api/index.ts';
  import { entryLeft, entryOnSale, entrySoldOut, nameList, withoutSoldOut } from '../lib/availability.ts';
  import { cart } from '../lib/cart.svelte.ts';
  import { roomForPick, unitPrice } from '../lib/cart.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { eur, eurDelta, leftTitle, onlyLeft } from '../lib/format.ts';
  import { illustrationUrl } from '../lib/illustration.ts';
  import { applySuggestion, sheetSuggestions, suggestionPicked } from '../lib/suggestions.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { entryTone, toneVar } from '../lib/tone.ts';
  import AgeMark from './AgeMark.svelte';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import Sticker from './Sticker.svelte';

  /**
   * The product sheet: «Suggeriments», variant, option groups (min and max), quantity and a note. The sticker follows
   * the most specific pick (the domain's rule), so a cubata with Red Bull shows its can. Variants and options show
   * «Esgotat» or «Queden N» from their stock items, live: one that sells out while picked is unpicked, with a word.
   */
  interface Props {
    entry: MenuEntry;
    category: Category | undefined;
    onclose: () => void;
  }

  const { entry, category, onclose }: Props = $props();

  function firstPicks(of: MenuEntry): Record<string, OptionId[]> {
    return Object.fromEntries(
      of.optionGroups.map((group) => {
        const first = group.options.find((option) => !option.soldOut);
        return [group.id, group.min >= 1 && group.max === 1 && first !== undefined ? [first.id] : []];
      }),
    );
  }

  // The sheet opens fresh for each entry (MenuPage keys it by id), so the first picks are taken once.
  const initial = (() => ({
    variant: entry.variants.find((variant) => variant.soldOut !== true)?.id,
    picks: firstPicks(entry),
  }))();
  let variantId: VariantId | undefined = $state(initial.variant);
  let picks: Record<string, OptionId[]> = $state(initial.picks);
  let quantity = $state(1);
  let note = $state('');

  const optionIds = $derived(Object.values(picks).flat());
  const art = $derived(illustrationUrl(entry, { ...(variantId === undefined ? {} : { variantId }), optionIds }));
  const unit = $derived(unitPrice(entry, variantId, optionIds));
  // What the current pick is called on the order (ADR 0011): «Afegir 2 Gintònics».
  const named = $derived(
    resolveLineName(entry, { ...(variantId === undefined ? {} : { variantId }), optionIds }).lineName,
  );
  const adding = $derived(countedLineName(quantity, named));
  const room = $derived(roomForPick(entry, { variantId, optionIds }, cart.lines, (id) => session.entry(id)));
  const onSale = $derived(entryOnSale(entry));
  const left = $derived(onSale ? entryLeft(entry) : undefined);
  const missing = $derived(
    variantId === undefined && showsVariants(entry)
      ? 'Quin?'
      : entry.optionGroups.find((group) => (picks[group.id]?.length ?? 0) < group.min)?.name,
  );
  const reduced = $derived(prefersReducedMotion.current);
  // A tag that turns up while the sheet is open (the stream sold the last ones) pops in.
  const pop = $derived({ start: 0.6, duration: reduced ? 0 : 220, easing: backOut });
  // A pick that changes the sticker crossfades the old one out and the new one in; an instant swap with reduced motion.
  const swap = $derived({ duration: reduced ? 0 : 180, easing: quadInOut });

  // What sells out while picked is unpicked, and the sheet says so; the person picks again.
  $effect(() => {
    const kept = withoutSoldOut(entry, { variantId, picks });
    if (kept.gone.length === 0) return;
    variantId = kept.variantId;
    picks = kept.picks;
    haptics.warning();
    toast(`Ja no queda ${nameList(kept.gone)}`);
  });
  const suggestions = $derived(sheetSuggestions(entry));
  // What the last suggestion picked that wasn't picked before: those chips pop.
  let popped: { token: number; ids: ReadonlySet<string> } = $state({ token: 0, ids: new Set() });

  /** One tap on a suggestion picks all of it. Picking by hand afterwards works as always. */
  function suggest(suggestion: MenuSuggestion): void {
    const next = applySuggestion(entry, { variantId, picks }, suggestion);
    variantId = next.variantId;
    picks = next.picks;
    popped = { token: popped.token + 1, ids: next.newlyPicked };
    haptics.tick();
  }

  /** A quick springy pop on a chip a suggestion just picked; none with reduced motion. */
  function popOn(token: number) {
    return (node: HTMLElement): void => {
      if (token === 0 || reduced) return;
      node.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.1)' }, { transform: 'scale(1)' }], {
        duration: 260,
        easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
      });
    };
  }

  const popFor = (id: string): number => (popped.ids.has(id) ? popped.token : 0);

  function hint(min: number, max: number | undefined): string {
    if (max === undefined) return min === 0 ? 'opcional' : `tria'n ${String(min)} o més`;
    if (min === max) return `tria'n ${String(min)}`;
    if (min === 0) return max === 1 ? 'opcional' : `fins a ${String(max)}`;
    return `tria'n de ${String(min)} a ${String(max)}`;
  }

  function toggle(groupId: string, optionId: OptionId, min: number, max: number | undefined): void {
    const current = picks[groupId] ?? [];
    const picked = current.includes(optionId);
    if (max === 1) {
      if (picked && min === 0) picks[groupId] = [];
      else picks[groupId] = [optionId];
    } else if (picked) {
      picks[groupId] = current.filter((id) => id !== optionId);
    } else if (max !== undefined && current.length >= max) {
      haptics.warning();
      toast(`Com a màxim ${String(max)}`);
      return;
    } else {
      picks[groupId] = [...current, optionId];
    }
    haptics.tick();
  }

  function add(): void {
    if (!onSale) {
      haptics.warning();
      toast(entrySoldOut(entry) ? `${entry.name}: s'ha esgotat` : `${entry.name}: ara no es ven`);
      return;
    }
    if (variantId === undefined || missing !== undefined) {
      haptics.warning();
      return;
    }
    const result = cart.add(entry, { menuEntryId: entry.id, variantId, optionIds, note }, quantity, (id) =>
      session.entry(id),
    );
    if (!result.ok) {
      haptics.warning();
      toast(result.room === 0 ? 'Ja tens a la cistella tots els que queden' : onlyLeft(result.room));
      return;
    }
    haptics.success();
    announce(`Afegit a la cistella: ${adding}`);
    onclose();
  }
</script>

<Sheet label={entry.name} {onclose}>
  <div class="head">
    <div class="titles">
      <h2 class="disp">{entry.name}</h2>
      <span class="price-row">
        <span class="unit disp">{eur(unit)}</span>
        <!-- Why it costs this now (ADR 0013): a new one, set while the sheet is open, pops in. -->
        {#if entry.priceLabel !== undefined}
          {#key entry.priceLabel}
            <span class="price-label" in:scale={pop}>{entry.priceLabel}</span>
          {/key}
        {/if}
      </span>
    </div>
    <button type="button" class="chip chip-soft chip-icon" aria-label="Tancar" onclick={onclose}>
      <Icon name="close" size={18} />
    </button>
  </div>

  <div class="stage" style:background={toneVar(entryTone(entry, category))}>
    <span class="tags">
      {#if entry.alcohol}<AgeMark size="big" />{/if}
      {#if entrySoldOut(entry)}
        <span class="stk stk-off stk-b big" in:scale={pop}>Esgotat</span>
      {:else if left !== undefined}
        <span class="stk stk-warn stk-b big" in:scale={pop}>{leftTitle(left)}</span>
      {/if}
    </span>
    {#key art}
      <span class="art-wrap" transition:fade={swap}>
        <Sticker src={art} size={180} eager />
      </span>
    {/key}
  </div>

  {#if entry.description !== undefined && !showsVariants(entry)}
    <p class="sub">{entry.description}</p>
  {/if}

  {#if suggestions.length > 0}
    <fieldset>
      <legend class="h">Suggeriments</legend>
      <div class="chips">
        {#each suggestions as suggestion (`${suggestion.variantId ?? ''}|${suggestion.optionIds.join(',')}`)}
          <button
            type="button"
            class="chip chip-soft"
            aria-pressed={suggestionPicked(entry, { variantId, picks }, suggestion)}
            onclick={() => {
              suggest(suggestion);
            }}
          >
            {suggestion.label}
          </button>
        {/each}
      </div>
    </fieldset>
  {/if}

  {#if showsVariants(entry)}
    <fieldset>
      <legend class="h">Quin?</legend>
      <div class="chips">
        {#each entry.variants as variant (variant.id)}
          <button
            type="button"
            class="chip chip-soft"
            aria-pressed={variant.id === variantId}
            disabled={variant.soldOut === true}
            {@attach popOn(popFor(variant.id))}
            onclick={() => {
              variantId = variant.id;
              haptics.tick();
            }}
          >
            {variant.name}
            {#if variant.priceCents !== entry.variants[0]?.priceCents}<span class="delta">
                {eur(variant.priceCents)}
              </span>{/if}
            {@render stock(variant.soldOut === true, variant.remaining)}
          </button>
        {/each}
      </div>
    </fieldset>
  {/if}

  {#each entry.optionGroups as group (group.id)}
    <fieldset>
      <legend class="h">{group.name} <span class="hint">· {hint(group.min, group.max)}</span></legend>
      <div class="chips">
        {#each group.options as option (option.id)}
          <button
            type="button"
            class="chip chip-soft"
            aria-pressed={picks[group.id]?.includes(option.id) ?? false}
            disabled={option.soldOut}
            {@attach popOn(popFor(option.id))}
            onclick={() => {
              toggle(group.id, option.id, group.min, group.max);
            }}
          >
            {option.name}
            {#if option.priceDeltaCents !== 0}<span class="delta">{eurDelta(option.priceDeltaCents)}</span>{/if}
            {@render stock(option.soldOut, option.remaining)}
          </button>
        {/each}
      </div>
    </fieldset>
  {/each}

  {#if entry.allowNotes}
    <label class="lbl">
      <span>Alguna cosa per a la barra? <span class="opt-text">(opcional)</span></span>
      <textarea class="field" maxlength={MAX_NOTE_LENGTH} placeholder="Sense gel, ben calent…" bind:value={note}
      ></textarea>
    </label>
  {/if}

  <div class="qty-row">
    <span class="h" id="qty-label">Quantitat</span>
    <div class="stepper" role="group" aria-labelledby="qty-label">
      <button
        type="button"
        class="chip chip-icon"
        aria-label="Menys"
        disabled={quantity <= 1}
        onclick={() => {
          quantity = Math.max(1, quantity - 1);
          haptics.tick();
        }}
      >
        <Icon name="minus" size={20} stroke={2.8} />
      </button>
      <span class="qty disp" aria-live="polite">{quantity}</span>
      <button
        type="button"
        class="chip chip-icon plus"
        aria-label="Més"
        onclick={() => {
          if (quantity >= room) {
            haptics.warning();
            toast(onlyLeft(room));
            return;
          }
          quantity = Math.min(MAX_LINE_QUANTITY, quantity + 1);
          haptics.tick();
        }}
      >
        <Icon name="plus" size={20} stroke={2.8} />
      </button>
    </div>
  </div>

  <button type="button" class="btn btn-primary add" aria-disabled={!onSale || missing !== undefined} onclick={add}>
    {#if !onSale}
      {entrySoldOut(entry) ? 'Esgotat' : 'Ara no es ven'}
    {:else if missing !== undefined}
      Tria: {missing}
    {:else}
      Afegir {adding} · {eur(unit * quantity)}
    {/if}
  </button>
</Sheet>

<!-- «Esgotat» or «Queden N» on a variant's or an option's chip, from its stock item. -->
{#snippet stock(soldOut: boolean, remaining: number | undefined)}
  {#if soldOut}
    <span class="tag tag-off" in:scale={pop}><span class="visually-hidden">, </span>Esgotat</span>
  {:else if remaining !== undefined}
    <span class="tag tag-warn" in:scale={pop}><span class="visually-hidden">, </span>{leftTitle(remaining)}</span>
  {/if}
{/snippet}

<style>
  .price-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .titles {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  h2 {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.05;
  }

  .unit {
    font-size: 1.375rem;
    font-weight: 700;
  }

  /* A one-cell grid: while two stickers crossfade they sit on top of each other, the new one above. */
  .stage {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    height: 196px;
    border-radius: var(--radius-card);
  }

  .art-wrap {
    display: block;
    grid-area: 1 / 1;
  }

  .tags {
    position: absolute;
    top: 14px;
    left: 14px;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .big {
    padding: 5px 11px;
    font-size: 0.8125rem;
    line-height: 1rem;
  }

  p.sub {
    margin: 0;
  }

  fieldset {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    padding: 0;
    margin-bottom: 10px;
  }

  .hint,
  .opt-text {
    color: var(--text-2);
    font-family: var(--font-body);
    font-size: 0.9375rem;
    font-weight: 700;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .delta {
    font-size: 0.8125rem;
    opacity: 0.85;
  }

  /* Inline-block, so a sold-out chip's line-through stays off it. */
  .tag {
    display: inline-block;
    padding: 3px 8px;
    border-radius: var(--radius-pill);
    font-size: 0.75rem;
    font-weight: 800;
    line-height: 1rem;
  }

  .tag-off {
    background: var(--surface);
    color: var(--text-2);
  }

  .tag-warn {
    background: var(--warn-bg);
    color: var(--warn-text);
  }

  /* A chip that sells out, or is picked, eases into its new colours. */
  @media (prefers-reduced-motion: no-preference) {
    .chips .chip {
      transition:
        background-color 0.2s ease,
        color 0.2s ease;
    }
  }

  .qty-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .stepper {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
  }

  .stepper .chip {
    width: 48px;
    height: 48px;
  }

  .stepper .plus {
    background: var(--primary);
    color: var(--on-primary);
  }

  .stepper .chip:disabled {
    text-decoration: none;
  }

  .qty {
    min-width: 30px;
    font-size: 1.75rem;
    font-weight: 800;
    text-align: center;
  }

  .add {
    width: 100%;
    min-height: 58px;
  }
</style>
