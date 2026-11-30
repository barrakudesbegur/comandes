<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';

  import { MAX_LINE_QUANTITY, MAX_NOTE_LENGTH, type OptionId, showsVariants, type VariantId } from '@comandes/domain';

  import type { Category, MenuEntry } from '../lib/api/index.ts';
  import { cart } from '../lib/cart.svelte.ts';
  import { roomFor, unitPrice } from '../lib/cart.ts';
  import { haptics } from '../lib/feedback.ts';
  import { eur, eurDelta, leftTitle, onlyLeft } from '../lib/format.ts';
  import { illustrationUrl } from '../lib/illustration.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { entryTone, toneVar } from '../lib/tone.ts';
  import Icon from './Icon.svelte';
  import Sheet from './Sheet.svelte';
  import Sticker from './Sticker.svelte';

  /**
   * The product sheet: variant, option groups (min and max), quantity and a note. The sticker follows the most
   * specific pick (the domain's rule), so a cubata with Red Bull shows its can.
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
  const initial = (() => ({ variant: entry.variants[0]?.id, picks: firstPicks(entry) }))();
  let variantId: VariantId | undefined = $state(initial.variant);
  let picks: Record<string, OptionId[]> = $state(initial.picks);
  let quantity = $state(1);
  let note = $state('');

  const optionIds = $derived(Object.values(picks).flat());
  const art = $derived(illustrationUrl(entry, { ...(variantId === undefined ? {} : { variantId }), optionIds }));
  const unit = $derived(unitPrice(entry, variantId, optionIds));
  const room = $derived(roomFor(entry, cart.lines));
  const left = $derived(entry.availability.kind === 'limited' ? entry.availability.remaining : undefined);
  const missing = $derived(entry.optionGroups.find((group) => (picks[group.id]?.length ?? 0) < group.min));
  const reduced = $derived(prefersReducedMotion.current);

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
    if (variantId === undefined || missing !== undefined) {
      haptics.warning();
      return;
    }
    const result = cart.add(entry, { menuEntryId: entry.id, variantId, optionIds, note }, quantity);
    if (!result.ok) {
      haptics.warning();
      toast(result.room === 0 ? 'Ja tens a la cistella tots els que queden' : onlyLeft(result.room));
      return;
    }
    haptics.success();
    announce(`Afegit a la cistella: ${quantity > 1 ? `${String(quantity)} × ` : ''}${entry.name}`);
    onclose();
  }
</script>

<Sheet label={entry.name} {onclose}>
  <div class="head">
    <div class="titles">
      <h2 class="disp">{entry.name}</h2>
      <span class="unit disp">{eur(unit)}</span>
    </div>
    <button type="button" class="chip chip-soft chip-icon" aria-label="Tancar" onclick={onclose}>
      <Icon name="close" size={18} />
    </button>
  </div>

  <div class="stage" style:background={toneVar(entryTone(entry, category))}>
    <span class="tags">
      {#if entry.alcohol}<span class="stk stk-bad big">+18</span>{/if}
      {#if left !== undefined}<span class="stk stk-warn stk-b big">{leftTitle(left)}</span>{/if}
    </span>
    {#key art}
      <span class="art-wrap" in:scale={{ start: 0.6, duration: reduced ? 0 : 320, easing: backOut }}>
        <Sticker src={art} size={180} eager />
      </span>
    {/key}
  </div>

  {#if entry.alcohol}
    <p class="info tone-info">Porta alcohol. Quan te la donem, et podem demanar el DNI.</p>
  {/if}
  {#if entry.description !== undefined && !showsVariants(entry)}
    <p class="sub">{entry.description}</p>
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
            onclick={() => {
              variantId = variant.id;
              haptics.tick();
            }}
          >
            {variant.name}
            {#if variant.priceCents !== entry.variants[0]?.priceCents}<span class="delta">
                {eur(variant.priceCents)}
              </span>{/if}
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
            onclick={() => {
              toggle(group.id, option.id, group.min, group.max);
            }}
          >
            {option.name}
            {#if option.priceDeltaCents !== 0}<span class="delta">{eurDelta(option.priceDeltaCents)}</span>{/if}
            {#if option.soldOut}<span class="visually-hidden">, esgotat</span>{/if}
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

  <button type="button" class="btn btn-primary add" aria-disabled={missing !== undefined} onclick={add}>
    {missing === undefined ? `Afegir a la cistella · ${eur(unit * quantity)}` : `Tria: ${missing.name}`}
  </button>
</Sheet>

<style>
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

  .stage {
    position: relative;
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 196px;
    border-radius: var(--radius-card);
  }

  .art-wrap {
    display: block;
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

  .info {
    margin: 0;
    padding: 10px 14px;
    border-radius: var(--radius-field);
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1.38;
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
