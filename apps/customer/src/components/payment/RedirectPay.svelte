<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale } from 'svelte/transition';

  import { BANK_METHODS, type BankProvider, leaveFor } from '../../lib/bank-page.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';
  import { announce } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';

  /**
   * Paying on the bank's page (ADR 0015, 0017), where StripePay sits when the event has `redsys` or `paycomet` (under
   * Bizum from our own page, as «Pagar amb targeta», when Redsys takes requests to pay): one button, the ways to
   * pay there under it, and a busy state while the order is placed and the bank's page loads. `start` does the API's
   * part and returns the page's URL; this goes there in the same tab, never a frame. Coming back with the browser's
   * Back (a page restored from its cache) wakes the button up again.
   */
  interface Props {
    /** Whose page: its line says what it takes. */
    bank: BankProvider;
    amountCents: number;
    /** «Pagar 12,50 €» unless said («Tornar-ho a provar»). */
    label?: string | undefined;
    /** Paying isn't possible now: a tap calls `onblocked` (which says why) and nothing else. */
    disabled?: boolean;
    /** Places the order, or asks for another try, and returns the bank's page; `undefined` if it didn't (and said why). */
    start: () => Promise<string | undefined>;
    onblocked?: () => void;
    /** While it's busy, until the bank's page replaces this one. */
    onbusy?: (busy: boolean) => void;
    /** `secondary` when Bizum from our page comes first (docs/plan-bizum-rtp.md): the card, below it. */
    variant?: 'primary' | 'secondary';
    /** The line under the button, instead of what the bank's page takes. Empty: just the words (the cart's option says it). */
    how?: string | undefined;
    /** The button itself, for a parent that moves the focus to it. */
    button?: HTMLButtonElement | undefined;
  }

  let {
    bank,
    amountCents,
    label,
    disabled = false,
    start,
    onblocked,
    onbusy,
    variant = 'primary',
    how,
    button = $bindable(),
  }: Props = $props();
  const line = $derived(how ?? `${BANK_METHODS[bank]}, a la pàgina segura del Banc Sabadell.`);
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  let busy = $state(false);

  function setBusy(value: boolean): void {
    busy = value;
    onbusy?.(value);
  }

  /** The button's action, also for a parent's own button. */
  export async function pay(): Promise<void> {
    if (busy) return;
    if (disabled) {
      onblocked?.();
      return;
    }
    haptics.tick();
    setBusy(true);
    announce('Obrint la pàgina del banc…');
    let url: string | undefined;
    try {
      url = await start();
    } finally {
      if (url === undefined) {
        setBusy(false);
        // The page was inert while busy, so the focus fell off it: back to the button.
        if (document.activeElement === document.body) button?.focus();
      }
    }
    if (url !== undefined) leaveFor(url);
  }

  // Back from the bank's page, restored from the back/forward cache: the page is as it was left, busy.
  $effect(() => {
    const wake = (event: PageTransitionEvent) => {
      if (event.persisted && busy) setBusy(false);
    };
    window.addEventListener('pageshow', wake);
    return () => {
      window.removeEventListener('pageshow', wake);
    };
  });
</script>

<div class="redirect">
  <button
    type="button"
    class="btn pay"
    class:btn-primary={variant === 'primary'}
    class:secondary={variant === 'secondary'}
    aria-disabled={disabled || busy}
    aria-describedby={line === '' ? undefined : `${id}-how`}
    bind:this={button}
    onclick={() => void pay()}
  >
    {#if line !== ''}<Icon name={variant === 'primary' ? 'lock' : 'card'} size={20} stroke={2.4} />{/if}
    {busy ? 'Obrint el banc…' : (label ?? `Pagar ${eur(amountCents)}`)}
  </button>
  {#if line !== ''}<p class="sub how" id="{id}-how">{line}</p>{/if}
</div>

<!-- Said by the announcer: an overlay added with its text isn't read reliably. -->
{#if busy}
  <div class="leaving" aria-hidden="true" transition:fade={{ duration: reduced ? 0 : 150 }}>
    <span class="leaving-icon" in:scale={{ start: 0.6, duration: reduced ? 0 : 260, easing: backOut }}>
      <Icon name="lock" size={46} stroke={2} />
    </span>
    <span class="disp leaving-title">Obrint la pàgina del banc…</span>
    <span class="sub">{eur(amountCents)}</span>
  </div>
{/if}

<style>
  .redirect {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .pay {
    min-height: 60px;
    font-size: 1.125rem;
  }

  /* Second to Bizum: an outlined button, as tall, so it's as easy to hit. */
  .secondary {
    min-height: 56px;
    border: 2px solid var(--primary);
    box-shadow: none;
    color: var(--primary);
    font-size: 1.0625rem;
  }

  .how {
    margin: 0;
    padding: 0 8px;
    font-size: 0.8125rem;
    text-align: center;
    text-wrap: balance;
  }

  .leaving {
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

  .leaving-icon {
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

  .leaving-title {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.1;
  }

  @keyframes pulse {
    50% {
      transform: scale(1.06);
    }
  }
</style>
