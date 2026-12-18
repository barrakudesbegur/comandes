<script lang="ts" module>
  /** What they were typing, while they look at another way to pay and come back (Baymard: never make them retype). */
  let draft = '';
</script>

<script lang="ts">
  import { tick } from 'svelte';
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale, slide } from 'svelte/transition';

  import { bizumPhone, formatBizumPhone } from '@comandes/domain';

  import { leaveFor } from '../../lib/bank-page.ts';
  import {
    type BizumNext,
    bizumMessage,
    forgetPhone,
    rememberedPhone,
    rememberPhone,
    shownPhone,
  } from '../../lib/bizum.ts';
  import { session } from '../../lib/event.svelte.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';
  import { announce } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';

  /**
   * Bizum from our own page (docs/plan-bizum-rtp.md), the first way to pay on Redsys's events: the customer's mobile
   * and one button. The number is kept on the phone until the event ends, the night at most, so the next round is one
   * tap; «Canviar» and a bin that forgets it are right there. No notice about it (lib/bizum.ts › `REMEMBER_MS`). `start` does the API's part (places the order, or takes the one waiting, and sends the
   * request) and says what's next: wait (the parent shows the waiting), Redsys's page (this goes there), or something
   * to say here (no Bizum on that number, too many tries).
   *
   * `bare`, in the cart's list of ways to pay: just the number, under its own option; the cart has the title and the
   * one button, which calls `pay()`. `titled={false}`: the number and the button, under a card that says Bizum.
   */
  interface Props {
    amountCents: number;
    /** Its own heading, «Paga amb Bizum»: not under a card that says it already. */
    titled?: boolean;
    /** «Pagar 12,50 € amb Bizum» unless said («Tornar-ho a provar»). */
    label?: string | undefined;
    /** Paying isn't possible now: a tap calls `onblocked` (which says why) and nothing else. */
    disabled?: boolean;
    /** Sends the request for this number (E.164); `undefined` when it didn't (and said why). */
    start: (phone: string) => Promise<BizumNext | undefined>;
    onblocked?: () => void;
    /** While it's busy, until the answer is in (or Redsys's page replaces this one). */
    onbusy?: (busy: boolean) => void;
    bare?: boolean;
    /** Pays by card instead: offered with «no Bizum on that number» and «too many tries». */
    oncard?: () => void;
  }

  const {
    amountCents,
    label,
    disabled = false,
    start,
    onblocked,
    onbusy,
    bare = false,
    titled = true,
    oncard,
  }: Props = $props();
  const headed = $derived(titled && !bare);
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);

  const kept = rememberedPhone();
  let saved = $state(kept);
  let editing = $state(kept === undefined);
  let typed = $state(kept === undefined ? draft : formatBizumPhone(kept));
  $effect(() => {
    draft = typed;
  });
  let message = $state<string>();
  /** Bizum won't do with this number, or not now: the card is one tap away. */
  let offerCard = $state(false);
  let cardChip: HTMLButtonElement | undefined = $state();
  let busy = $state(false);
  let leaving = $state(false);
  let input: HTMLInputElement | undefined = $state();
  let button: HTMLButtonElement | undefined = $state();

  function setBusy(value: boolean): void {
    busy = value;
    onbusy?.(value);
  }

  async function change(): Promise<void> {
    haptics.tick();
    editing = true;
    message = undefined;
    await Promise.resolve();
    input?.focus();
    input?.select();
  }

  function forget(): void {
    haptics.tick();
    forgetPhone();
    saved = undefined;
    typed = '';
    editing = true;
    announce('Número oblidat');
    void Promise.resolve().then(() => input?.focus());
  }

  /** The button's action. */
  export async function pay(): Promise<void> {
    if (busy) return;
    if (disabled) {
      onblocked?.();
      return;
    }
    const phone = editing ? bizumPhone(typed) : saved;
    if (phone === undefined) {
      haptics.warning();
      message = bizumMessage({ kind: 'badNumber' });
      editing = true;
      input?.focus();
      return;
    }
    haptics.tick();
    message = undefined;
    offerCard = false;
    setBusy(true);
    announce('Enviant la sol·licitud de Bizum…');
    let next: BizumNext | undefined;
    try {
      next = await start(phone);
    } finally {
      if (next?.kind !== 'leave') setBusy(false);
    }
    if (next === undefined) {
      if (document.activeElement === document.body) button?.focus();
      return;
    }
    // Kept for the night once Bizum has seen it: the next round is one tap.
    if (next.kind === 'wait' || next.kind === 'leave') {
      rememberPhone(phone, session.event?.endsAt);
      saved = phone;
      typed = formatBizumPhone(phone);
      editing = false;
    }
    switch (next.kind) {
      case 'leave':
        leaving = true;
        announce('Obrint Bizum…');
        leaveFor(next.url);
        return;
      case 'wait':
        return;
      case 'notBizum':
      case 'tooMany':
      case 'badNumber':
        haptics.warning();
        message = bizumMessage(next);
        offerCard = oncard !== undefined && next.kind !== 'badNumber';
        if (next.kind === 'tooMany') {
          void tick().then(() => cardChip?.focus());
        } else {
          editing = true;
          void Promise.resolve().then(() => {
            input?.focus();
            input?.select();
          });
        }
    }
  }

  // Back from Redsys's page, restored from the back/forward cache: the page is as it was left, busy.
  $effect(() => {
    const wake = (event: PageTransitionEvent) => {
      if (event.persisted && busy) {
        leaving = false;
        setBusy(false);
      }
    };
    window.addEventListener('pageshow', wake);
    return () => {
      window.removeEventListener('pageshow', wake);
    };
  });
</script>

<form
  class="bizum"
  aria-label={headed ? undefined : 'Bizum'}
  aria-labelledby={headed ? `${id}-title` : undefined}
  novalidate
  onsubmit={(event) => {
    event.preventDefault();
    // In the cart only its button orders: the keyboard's key just puts the keyboard away.
    if (bare) input?.blur();
    else void pay();
  }}
>
  {#if headed}
    <h2 class="h title" id="{id}-title">
      <span class="mark"><Icon name="phone" size={20} stroke={2.4} /></span>
      Paga amb Bizum
    </h2>
  {/if}

  {#if editing || saved === undefined}
    <label class="lbl" in:fade={{ duration: reduced ? 0 : 160 }}>
      <span>El teu mòbil</span>
      <!-- A phone at the field's start says what goes in it, as quina's player does (the user, 18 Dec). -->
      <span class="with-icon">
        <span class="field-icon" aria-hidden="true"><Icon name="phone" size={22} stroke={2.2} /></span>
        <input
          class="field phone"
          type="tel"
          inputmode="tel"
          autocomplete="tel"
          enterkeyhint={bare ? 'done' : 'send'}
          placeholder="600 00 00 00"
          maxlength="20"
          aria-invalid={message !== undefined}
          aria-describedby={message === undefined ? undefined : `${id}-message`}
          bind:this={input}
          bind:value={typed}
          onblur={() => {
            typed = shownPhone(typed);
          }}
        />
      </span>
    </label>
  {:else}
    <div class="saved" in:fade={{ duration: reduced ? 0 : 160 }}>
      <span class="field-icon" aria-hidden="true"><Icon name="phone" size={22} stroke={2.2} /></span>
      <span class="number disp">{formatBizumPhone(saved)}</span>
      <button type="button" class="chip chip-soft" onclick={() => void change()}>
        Canviar<span class="visually-hidden"> el número</span>
      </button>
      <button type="button" class="forget" aria-label="Oblida el número" onclick={forget}>
        <Icon name="trash" size={20} stroke={2.2} />
      </button>
    </div>
  {/if}

  {#if message !== undefined}
    <div class="message" transition:slide={{ duration: reduced ? 0 : 180 }}>
      <p id="{id}-message" role="alert">{message}</p>
      {#if offerCard}
        <button type="button" class="chip" bind:this={cardChip} onclick={() => oncard?.()}>Pagar amb targeta</button>
      {/if}
    </div>
  {/if}

  {#if !bare}
    <button
      type="submit"
      class="btn btn-primary pay"
      aria-disabled={disabled || busy}
      aria-describedby="{id}-how"
      bind:this={button}
    >
      <Icon name="lock" size={20} stroke={2.4} />
      {busy ? 'Enviant…' : (label ?? `Pagar ${eur(amountCents)} amb Bizum`)}
    </button>
    <p class="sub how" id="{id}-how">T'arribarà un avís a l'app del teu banc.</p>
  {/if}
</form>

<!-- Said by the announcer: an overlay added with its text isn't read reliably. -->
{#if leaving}
  <div class="leaving" aria-hidden="true" transition:fade={{ duration: reduced ? 0 : 150 }}>
    <span class="leaving-icon" in:scale={{ start: 0.6, duration: reduced ? 0 : 260, easing: backOut }}>
      <Icon name="phone" size={46} stroke={2} />
    </span>
    <span class="disp leaving-title">Obrint Bizum…</span>
    <span class="sub">{eur(amountCents)}</span>
  </div>
{/if}

<style>
  .bizum {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
  }

  .title {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
  }

  .mark {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: var(--primary-soft);
    color: var(--primary);
  }

  .with-icon {
    position: relative;
    display: block;
  }

  .field-icon {
    display: flex;
    flex: none;
    align-items: center;
    color: var(--text-2);
  }

  .with-icon .field-icon {
    position: absolute;
    top: 50%;
    left: 14px;
    transform: translateY(-50%);
    pointer-events: none;
  }

  .phone {
    padding-left: 46px;
    font-size: 1.25rem;
    letter-spacing: 0.02em;
  }

  .saved {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 52px;
    padding: 0 0 0 14px;
    border-radius: var(--radius-field);
    background: var(--surface-2);
  }

  .number {
    flex: 1;
    margin-left: 4px;
    font-size: 1.25rem;
    font-weight: 800;
    letter-spacing: 0.02em;
  }

  .message {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
    padding: 10px 14px;
    border-radius: var(--radius-tile);
    background: var(--warn-bg);
    color: var(--text);
    font-weight: 800;
  }

  .message p {
    margin: 0;
  }

  .pay {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .how {
    margin: 0;
    padding: 0 8px;
    font-size: 0.8125rem;
    text-align: center;
    text-wrap: balance;
  }

  .forget {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--touch-target);
    height: var(--touch-target);
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--text-2);
  }

  .forget:active {
    background: var(--surface);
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

  @media (prefers-reduced-motion: reduce) {
    .leaving-icon {
      animation: none;
    }
  }
</style>
