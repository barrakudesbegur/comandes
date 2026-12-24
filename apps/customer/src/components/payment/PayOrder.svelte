<script lang="ts">
  import { tick } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import { api, newIdempotencyKey, type Order } from '../../lib/api/index.ts';
  import { type BankProvider, isBankProvider, onlineProvider, providerFallback } from '../../lib/bank-page.ts';
  import { type BizumNext, bizumHere, bizumNext, bizumRefusal } from '../../lib/bizum.ts';
  import { type CardFormRef, formRefusal, payOrderWithCard, type TypedCard } from '../../lib/card-form.svelte.ts';
  import { cardFormHere, type CardFormNext, cardFormNext, REFUSED_TEXT } from '../../lib/card-form.ts';
  import { isAmountChanged, isBeingCharged } from '../../lib/charging.ts';
  import { customer } from '../../lib/customer.svelte.ts';
  import { errorMessage } from '../../lib/errors.ts';
  import { session } from '../../lib/event.svelte.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';
  import { rememberMethod } from '../../lib/pay-method.ts';
  import { keptCardFailed, savedCards } from '../../lib/saved-card.svelte.ts';
  import { type SavedCardNext, savedCardNext, savedCardRefusal, savedCardsHere } from '../../lib/saved-card.ts';
  import { announce, toast } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';
  import BizumPay from './BizumPay.svelte';
  import CardForm from './CardForm.svelte';
  import Payer from './Payer.svelte';
  import RedirectPay from './RedirectPay.svelte';
  import SavedCardChoice from './SavedCardChoice.svelte';
  import SavedCardPay from './SavedCardPay.svelte';

  /**
   * Every way to pay an order already placed, for what it still owes: another try after one that didn't go, one left
   * half-way, or paying now an order that was to be paid later. Bizum from our own page and the card under it, the
   * card typed here or on the bank's page, or Stripe's form, whichever the event has now; each try is a new one (a new key), and the API
   * supersedes the one before. On Redsys's events that keep cards, the card kept before pays in one tap
   * (SavedCardChoice, SavedCardPay), and the bank's page offers to keep the next one.
   */
  interface Props {
    order: Order;
    /** «Pagar 12,50 € amb Bizum» unless said («Tornar-ho a provar», «Tornar a enviar»). */
    label?: string | undefined;
    /** Stripe's form, or the kept card, took the payment; the order's stream says the rest. */
    onpaid: () => void;
    /** A card is being charged for it, and nobody knows yet: wait for the order, never pay again. */
    onpending: () => void;
    /** The order has to be read again: a Bizum request went out (its stream doesn't carry it), or what it owes changed. */
    onsent: () => void;
    /** While Stripe's form, or the kept card, is paying. */
    onbusy: (busy: boolean) => void;
    /** Only one way, the one picked on the cards: Bizum's number, or the card (the bank's page, or Stripe's form). */
    only?: 'bizum' | 'card' | undefined;
  }

  const { order, label, onpaid, onpending, onsent, onbusy, only }: Props = $props();
  const reduced = $derived(prefersReducedMotion.current);
  const amountCents = $derived(order.money.balanceCents);

  // On the bank's page while the event has `redsys` or `paycomet`, else with Stripe's form here.
  let fellBack = $state(false);
  const provider = $derived(onlineProvider(session.event, fellBack));
  const bizumFirst = $derived(provider === 'redsys' && bizumHere(session.event, fellBack));
  /** The kept card, on Redsys's events that keep cards. */
  const savedHere = $derived(provider === 'redsys' && savedCardsHere(session.event, fellBack));
  const kept = $derived(savedHere ? savedCards.card(session.event?.id, customer.token) : undefined);
  let useKept = $state(true);
  /** «Recorda-la per a la propera», for the bank's page: only while no card is kept. */
  let save = $state(false);
  const keptCard = $derived(kept !== undefined && kept !== null && useKept ? kept : undefined);
  let bankButton: HTMLButtonElement | undefined = $state();

  /**
   * A payment the API didn't take. A card being charged for the order already: the page waits for it. What it owes
   * changed: the page reads it again. `paymentProviderChanged`: nothing was created, so this order pays with Stripe's
   * form, here.
   */
  function failed(error: unknown): void {
    if (isBeingCharged(error)) {
      onpending();
      return;
    }
    if (isAmountChanged(error)) onsent();
    const fallback = providerFallback(error);
    if (fallback === undefined) {
      haptics.error();
      toast(errorMessage(error, undefined, 'payment'), 'error');
      return;
    }
    fellBack = true;
    if (fallback.reason === 'switched') void session.refresh();
    haptics.warning();
    announce('Paga aquí mateix');
  }

  /** The event and this phone's token, which every call needs. */
  function credentials(): { readonly eventId: string; readonly token: string } | undefined {
    const eventId = session.event?.id;
    const { token } = customer;
    return eventId === undefined || token === undefined ? undefined : { eventId, token };
  }

  async function startBizum(phone: string): Promise<BizumNext | undefined> {
    const who = credentials();
    if (who === undefined) return undefined;
    try {
      const next = bizumNext(await api.bizumRequest(who.eventId, order.id, phone, newIdempotencyKey(), who.token));
      // Paying with it is using it: the next order starts on it.
      if (next.kind === 'wait' || next.kind === 'leave') rememberMethod('bizum');
      if (next.kind === 'wait') onsent();
      return next;
    } catch (error) {
      const refusal = bizumRefusal(error);
      if (refusal === undefined) failed(error);
      return refusal;
    }
  }

  async function startRedirect(): Promise<string | undefined> {
    const who = credentials();
    if (who === undefined) return undefined;
    try {
      const saveCard = savedHere && kept === null && save;
      const { url } = await api.paymentRedirect(who.eventId, order.id, newIdempotencyKey(), who.token, saveCard);
      rememberMethod(bizumFirst ? 'card' : 'phone');
      return url;
    } catch (error) {
      failed(error);
      return undefined;
    }
  }

  /**
   * «Pagar … amb ···1234»: paid (the page celebrates), on its way (the page waits), Redsys's page for the bank's check,
   * or refused, and then the bank's page is the way.
   */
  async function startSavedCard(): Promise<string | undefined> {
    const who = credentials();
    if (who === undefined) return undefined;
    let next: SavedCardNext;
    try {
      next = savedCardNext(await savedCards.pay(who.eventId, order.id, who.token));
    } catch (error) {
      const refusal = savedCardRefusal(error);
      if (refusal === undefined) failed(error);
      else cardFailed(refusal, who);
      return undefined;
    }
    if (next.kind !== 'refused' && next.kind !== 'gone') rememberMethod(bizumFirst ? 'card' : 'phone');
    switch (next.kind) {
      case 'leave':
        return next.url;
      case 'paid':
        onpaid();
        return undefined;
      case 'wait':
        onpending();
        return undefined;
      case 'refused':
      case 'gone':
        cardFailed(next, who);
        return undefined;
    }
  }

  /**
   * The card typed here, in Redsys's frame (lib/card-form.ts), where «Targeta» is the way picked. A frame that can't work
   * here says so, and the bank's page takes the card, as before.
   */
  let cardForm: CardFormRef | undefined = $state();
  let formPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  const formHere = $derived(only === 'card' && cardFormHere(session.event, fellBack) && formPhase !== 'failed');
  let bankForm: { pay: () => Promise<void> } | undefined = $state();
  let typedCard: TypedCard | undefined;

  function payOnBank(): void {
    setTimeout(() => void bankForm?.pay());
  }

  async function askForCard(): Promise<boolean> {
    const card = cardForm === undefined ? 'bank' : await cardForm.typed();
    typedCard = card === 'bank' ? undefined : card;
    if (card === 'bank') payOnBank();
    return typedCard !== undefined;
  }

  /** «Pagar … amb targeta» with the card typed here: as the kept card, but a refusal only empties the form. */
  async function startTypedCard(): Promise<string | undefined> {
    const who = credentials();
    if (who === undefined || typedCard === undefined) return undefined;
    let next: CardFormNext;
    try {
      const saveCard = savedHere && kept === null && save;
      next = cardFormNext(await payOrderWithCard(who.eventId, order.id, typedCard, saveCard, who.token));
    } catch (error) {
      const refusal = formRefusal(error);
      if (refusal === undefined || refusal === 'changed') {
        failed(error);
        if (refusal === 'changed') cardForm?.renew();
        return undefined;
      }
      if (refusal === 'off') {
        cardForm?.fail();
        void session.refresh();
        payOnBank();
        return undefined;
      }
      haptics.error();
      cardForm?.renew('Torna a escriure la targeta.');
      return undefined;
    }
    if (next.kind !== 'refused') rememberMethod('card');
    switch (next.kind) {
      case 'leave':
        return next.url;
      case 'paid':
        onpaid();
        return undefined;
      case 'wait':
        onpending();
        return undefined;
      case 'refused':
        haptics.warning();
        toast(REFUSED_TEXT);
        cardForm?.renew();
        return undefined;
    }
  }

  /** The kept card couldn't pay: the bank's page instead, and the card gone from the page if it's gone. */
  function cardFailed(
    next: Extract<SavedCardNext, { kind: 'refused' | 'gone' }>,
    who: { readonly eventId: string; readonly token: string },
  ): void {
    keptCardFailed(next, who.eventId, who.token);
    useKept = false;
    void tick().then(() => bankButton?.focus());
  }

  let payer: { pay: () => Promise<void> } | undefined = $state();
  let paying = $state(false);
  const stripeKey = newIdempotencyKey();

  /** Stripe for this order (`POST …/online-payment`): one key for the form, so a retry reuses its PaymentIntent. */
  async function stripeIntent(): Promise<string | undefined> {
    const who = credentials();
    if (who === undefined) return undefined;
    try {
      const { clientSecret } = await api.onlinePayment(who.eventId, order.id, stripeKey, who.token);
      rememberMethod('phone');
      return clientSecret;
    } catch (error) {
      failed(error);
      return undefined;
    }
  }
</script>

{#snippet typedHere()}
  {#if session.event !== undefined}
    <CardForm bind:this={cardForm} eventId={session.event.id} bind:phase={formPhase} />
  {/if}
{/snippet}

<!-- The card typed here or on the bank's page, or the one kept before where the event keeps them. -->
{#snippet bankPage(bank: BankProvider, bankLabel: string | undefined, how: string | undefined)}
  {#if savedHere}
    <SavedCardChoice card={kept} bind:useKept bind:save form={formHere ? typedHere : undefined} />
  {:else if formHere}
    {@render typedHere()}
  {/if}
  {#if keptCard !== undefined}
    <SavedCardPay card={keptCard} {amountCents} start={startSavedCard} {onbusy} />
  {:else if formHere}
    <SavedCardPay {amountCents} ready={askForCard} start={startTypedCard} {onbusy} bind:button={bankButton} />
  {:else}
    <RedirectPay
      {bank}
      {amountCents}
      label={bankLabel}
      {how}
      start={startRedirect}
      bind:this={bankForm}
      bind:button={bankButton}
    />
  {/if}
{/snippet}

<div class="ways">
  {#if bizumFirst && only === 'bizum'}
    <BizumPay {amountCents} {label} titled={false} start={startBizum} />
  {:else if bizumFirst && only === 'card'}
    {@render bankPage('redsys', `Pagar ${eur(amountCents)} amb targeta`, '')}
  {:else if bizumFirst}
    <BizumPay {amountCents} {label} start={startBizum} />
    <RedirectPay
      bank="redsys"
      variant="secondary"
      label="Pagar amb targeta"
      how="A la pàgina segura del Banc Sabadell."
      {amountCents}
      start={startRedirect}
    />
  {:else if isBankProvider(provider)}
    {@render bankPage(provider, label, undefined)}
  {:else if provider === 'stripe' && session.event?.stripe !== undefined}
    {#if fellBack}
      <p class="fallback" in:fade={{ duration: reduced ? 0 : 180 }}>
        <Icon name="card" size={20} stroke={2.4} /> Paga aquí mateix.
      </p>
    {/if}
    <Payer
      bind:this={payer}
      publishableKey={session.event.stripe.publishableKey}
      captureMethod={session.event.stripe.captureMethod}
      paymentMethodConfiguration={session.event.stripe.paymentMethodConfiguration}
      {amountCents}
      disabled={paying}
      createIntent={stripeIntent}
      returnUrl={() => location.href}
      onPaid={onpaid}
      onError={(message: string) => {
        haptics.error();
        toast(message, 'error');
      }}
      onBusy={(value: boolean) => {
        paying = value;
        onbusy(value);
      }}
      sellerName={session.event.seller?.name ?? session.event.name}
    />
    <button type="button" class="btn btn-primary pay" aria-disabled={paying} onclick={() => void payer?.pay()}>
      {paying ? 'Pagant…' : `Pagar ${eur(amountCents)}`}
    </button>
  {:else}
    <p class="none">Ara no es pot pagar amb el mòbil.</p>
  {/if}
</div>

<style>
  .ways {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  /* The bank couldn't take it: Stripe's form, here on the page, does. */
  .fallback {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 10px 14px;
    border-radius: var(--radius-tile);
    background: var(--info-bg);
    color: var(--text);
    font-weight: 800;
  }

  .pay {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .none {
    margin: 0;
    font-weight: 700;
  }
</style>
