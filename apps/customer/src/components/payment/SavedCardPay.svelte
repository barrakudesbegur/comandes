<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale } from 'svelte/transition';

  import type { SavedCard } from '../../lib/api/index.ts';
  import { leaveFor } from '../../lib/bank-page.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';
  import { cardWords } from '../../lib/saved-card.ts';
  import { announce } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';

  /**
   * Paying by card on our own page, where RedirectPay sits otherwise: one tap with the kept card (lib/saved-card.ts), or
   * with the card typed in our form (lib/card-form.ts), without `card`. `start` does the API's part, says what happened
   * itself (paid, waiting, refused), and returns a page only when the bank wants the customer to confirm, or the card
   * has to go to Redsys's page: then this goes there, as RedirectPay does.
   */
  interface Props {
    /** The kept card. Without it, the one typed in the form. */
    card?: SavedCard | undefined;
    amountCents: number;
    /** What it says: «Pagar 3,00 €» unless said («Demanar i pagar 3,00 €»); screen readers hear the card after it. */
    lead?: string | undefined;
    /** The whole label instead («Ara no es pot demanar»). */
    label?: string | undefined;
    /** Paying isn't possible now: a tap calls `onblocked` (which says why) and nothing else. */
    disabled?: boolean;
    /** Before anything else: whether there's a card to pay with. `false`: the form says what's wrong with it. */
    ready?: () => Promise<boolean>;
    /** Pays; the bank's page when it wants them to confirm, else `undefined` (and it said what happened). */
    start: () => Promise<string | undefined>;
    onblocked?: () => void;
    /** While it's busy, until the answer is in (or Redsys's page replaces this one). */
    onbusy?: (busy: boolean) => void;
    /** The button itself, for a parent that moves the focus to it. */
    button?: HTMLButtonElement | undefined;
  }

  let {
    card,
    amountCents,
    lead,
    label,
    disabled = false,
    ready,
    start,
    onblocked,
    onbusy,
    button = $bindable(),
  }: Props = $props();
  const words = $derived(card === undefined ? undefined : cardWords(card));
  const reduced = $derived(prefersReducedMotion.current);
  /** Paying with the card, then on the way to Redsys's page if the bank wants them to confirm. */
  let phase = $state<'paying' | 'leaving'>();
  /** Asking the form for its card: a moment, without covering the page, since it may say something's missing. */
  let asking = $state(false);

  function setBusy(value: 'paying' | 'leaving' | undefined): void {
    const was = phase !== undefined;
    phase = value;
    if (was !== (value !== undefined)) onbusy?.(value !== undefined);
  }

  /** The button's action. */
  export async function pay(): Promise<void> {
    if (phase !== undefined || asking) return;
    if (disabled) {
      onblocked?.();
      return;
    }
    haptics.tick();
    if (ready !== undefined) {
      asking = true;
      try {
        if (!(await ready())) return;
      } finally {
        asking = false;
      }
    }
    setBusy('paying');
    announce('Pagant amb la targeta…');
    let url: string | undefined;
    try {
      url = await start();
    } finally {
      if (url === undefined) {
        setBusy(undefined);
        // The page was inert while busy, so the focus fell off it: back to the button.
        if (document.activeElement === document.body) button?.focus();
      }
    }
    if (url === undefined) return;
    setBusy('leaving');
    announce('Obrint la pàgina del banc…');
    leaveFor(url);
  }

  // Back from Redsys's page, restored from the back/forward cache: the page is as it was left, busy.
  $effect(() => {
    const wake = (event: PageTransitionEvent) => {
      if (event.persisted && phase !== undefined) setBusy(undefined);
    };
    window.addEventListener('pageshow', wake);
    return () => {
      window.removeEventListener('pageshow', wake);
    };
  });
</script>

<button
  type="button"
  class="btn btn-primary pay"
  aria-disabled={disabled || asking || phase !== undefined}
  bind:this={button}
  onclick={() => void pay()}
>
  <Icon name="card" size={20} stroke={2.4} />
  {#if phase !== undefined}
    Pagant…
  {:else if label !== undefined}
    {label}
  {:else}
    <!-- The card is on the row picked above it: the button says only the amount (the user, 18 Dec: too much text). -->
    <span>
      {lead ?? `Pagar ${eur(amountCents)}`}<span class="visually-hidden">
        amb {words === undefined ? 'targeta' : words.spoken}
      </span>
    </span>
  {/if}
</button>

<!-- Said by the announcer: an overlay added with its text isn't read reliably. -->
{#if phase !== undefined}
  <div class="busy" aria-hidden="true" transition:fade={{ duration: reduced ? 0 : 150 }}>
    {#key phase}
      <span class="busy-icon" in:scale={{ start: 0.6, duration: reduced ? 0 : 260, easing: backOut }}>
        <Icon name={phase === 'paying' ? 'card' : 'lock'} size={46} stroke={2} />
      </span>
    {/key}
    <span class="disp busy-title">{phase === 'paying' ? 'Pagant…' : 'Obrint la pàgina del banc…'}</span>
    <span class="sub">{eur(amountCents)}{words === undefined ? '' : ` · ${words.shown}`}</span>
  </div>
{/if}

<style>
  .pay {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .busy {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 0 24px;
    background: color-mix(in srgb, var(--bg) 94%, transparent);
    text-align: center;
  }

  .busy-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 104px;
    height: 104px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: var(--shadow);
    color: var(--primary);
    animation: pulse 1.2s ease-in-out 0.26s infinite;
  }

  .busy-title {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.1;
  }

  @keyframes pulse {
    50% {
      transform: scale(1.06);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .busy-icon {
      animation: none;
    }
  }
</style>
