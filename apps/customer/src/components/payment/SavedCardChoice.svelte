<script lang="ts">
  import { tick } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, slide } from 'svelte/transition';

  import type { SavedCard } from '../../lib/api/index.ts';
  import { customer } from '../../lib/customer.svelte.ts';
  import { errorMessage } from '../../lib/errors.ts';
  import { session } from '../../lib/event.svelte.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { savedCards } from '../../lib/saved-card.svelte.ts';
  import { cardTitle } from '../../lib/saved-card.ts';
  import { announce, toast } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';

  /**
   * The kept card, on «Targeta»'s panel on Redsys's events that keep cards (lib/saved-card.ts). With one kept: its one
   * line, «Oblida-la», and «Una altra targeta» for the bank's page instead. With none: «Recorda-la per a la propera»,
   * one line, never ticked to start with, for this payment only. A box to tick, and not keeping every card: consent is
   * the only lawful ground to keep a card for later purchases (EDPB Recommendations 02/2021), and Visa's and
   * Mastercard's rules for stored cards ask the cardholder's express consent too (plan.md › 18 Dec · paying in two
   * steps). The pay button is the parent's: SavedCardPay with `useKept`, else RedirectPay with `save`. Reads the card
   * again each time it shows.
   */
  interface Props {
    /** As `savedCards.card()` has it: `undefined` while it's read. */
    card: SavedCard | null | undefined;
    /** Paying with the kept card, not on the bank's page. */
    useKept?: boolean;
    /** «Recorda-la per a la propera» is ticked. */
    save?: boolean;
  }

  let { card, useKept = $bindable(true), save = $bindable(false) }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const title = $derived(card === undefined || card === null ? undefined : cardTitle(card));
  let checkbox: HTMLInputElement | undefined = $state();

  const eventId = $derived(session.event?.id);
  $effect(() => {
    if (eventId !== undefined) void savedCards.refresh(eventId, customer.token);
  });

  /** «Oblida-la»: gone at once; back, with a toast, if the API refuses. */
  async function forget(): Promise<void> {
    const { token } = customer;
    if (eventId === undefined || token === undefined) return;
    haptics.tick();
    useKept = true;
    save = false;
    const done = savedCards.forget(eventId, token);
    announce('Targeta oblidada');
    // The line is gone with its button: the focus goes to the box that offers to keep the next one.
    void tick().then(() => checkbox?.focus());
    try {
      await done;
    } catch (error) {
      haptics.error();
      toast(errorMessage(error), 'error');
    }
  }
</script>

{#if card !== undefined && card !== null && title !== undefined}
  <div class="kept-card">
    {#if useKept}
      <div class="kept" transition:slide={{ duration: reduced ? 0 : 200 }}>
        <span class="kept-icon" aria-hidden="true"><Icon name="card" size={22} stroke={2.4} /></span>
        <span class="stack">
          <span class="kept-name disp">
            <span aria-hidden="true">{title.shown}</span><span class="visually-hidden">{title.spoken}</span>
          </span>
          <span class="sub">La guarda el banc</span>
        </span>
        <button type="button" class="link" onclick={() => void forget()}>
          Oblida-la<span class="visually-hidden">: {title.spoken}</span>
        </button>
      </div>
    {/if}
    <!-- One button for both ways, so the focus stays on it when it switches. -->
    <button
      type="button"
      class="link switch"
      onclick={() => {
        haptics.tick();
        useKept = !useKept;
      }}
    >
      {useKept ? 'Una altra targeta' : 'Usa la targeta guardada'}
    </button>
  </div>
{:else if card === null}
  <label class="save" in:fade={{ duration: reduced ? 0 : 160 }}>
    <input
      type="checkbox"
      aria-labelledby="{id}-save"
      bind:this={checkbox}
      bind:checked={save}
      onchange={() => {
        haptics.tick();
      }}
    />
    <span class="box" aria-hidden="true"><Icon name="check" size={16} stroke={3.2} /></span>
    <span class="save-label" id="{id}-save">Recorda-la per a la propera</span>
  </label>
{/if}

<style>
  .kept-card {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }

  /* One line on the panel, flat: the panel is its card. */
  .kept {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 52px;
  }

  .kept-icon {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 40px;
    height: 40px;
    border-radius: 50%;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .stack {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .kept-name {
    font-size: 1.0625rem;
    font-weight: 800;
    letter-spacing: 0.02em;
  }

  .link {
    flex: none;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 8px;
    border: 0;
    background: none;
    color: var(--primary);
    font: inherit;
    font-size: 0.9375rem;
    font-weight: 800;
    text-decoration: underline;
  }

  /* Its 44 px target reaches into the panel's padding below, so the panel's edges look even. */
  .switch {
    margin-bottom: -10px;
    padding: 0 2px;
    font-size: 0.875rem;
  }

  /* «Recorda-la»: a box of the theme's, the native checkbox under it for keyboards and screen readers. */
  .save {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--touch-target);
    padding: 0 2px;
    color: var(--text);
    cursor: pointer;
  }

  .save input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .box {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 2px solid var(--text-3);
    border-radius: calc(var(--radius-field) / 2);
    background: var(--surface);
    color: transparent;
    transition:
      background 0.15s,
      border-color 0.15s,
      transform 0.2s var(--ease-spring);
  }

  .save:has(input:checked) .box {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--on-primary);
    transform: scale(1.06);
  }

  .save:active .box {
    transform: scale(0.92);
  }

  .save:has(input:focus-visible) .box {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .save-label {
    font-weight: 800;
  }

  @media (prefers-reduced-motion: reduce) {
    .box {
      transition: none;
    }

    .save:has(input:checked) .box,
    .save:active .box {
      transform: none;
    }
  }
</style>
