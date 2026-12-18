<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import { api, newIdempotencyKey, type Order } from '../../lib/api/index.ts';
  import { isBankProvider, onlineProvider, providerFallback } from '../../lib/bank-page.ts';
  import { type BizumNext, bizumHere, bizumNext, bizumRefusal } from '../../lib/bizum.ts';
  import { customer } from '../../lib/customer.svelte.ts';
  import { errorMessage } from '../../lib/errors.ts';
  import { session } from '../../lib/event.svelte.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { eur } from '../../lib/format.ts';
  import { rememberMethod } from '../../lib/pay-method.ts';
  import { announce, toast } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';
  import BizumPay from './BizumPay.svelte';
  import Payer from './Payer.svelte';
  import RedirectPay from './RedirectPay.svelte';

  /**
   * Every way to pay an order already placed, for what it still owes: another try after one that didn't go, one left
   * half-way, or paying now an order that was to be paid later. Bizum from our own page and the card under it, the
   * bank's page, or Stripe's form here, whichever the event has now; each try is a new one (a new key), and the API
   * supersedes the one before.
   */
  interface Props {
    order: Order;
    /** «Pagar 12,50 € amb Bizum» unless said («Tornar-ho a provar», «Tornar a enviar»). */
    label?: string | undefined;
    /** Stripe's form took the payment; the order's stream says the rest. */
    onpaid: () => void;
    /** A Bizum request went out: the order has to be read again (its stream doesn't carry it). */
    onsent: () => void;
    /** While Stripe's form is paying. */
    onbusy: (busy: boolean) => void;
    /** Only one way, the one picked on the cards: Bizum's number, or the card (the bank's page, or Stripe's form). */
    only?: 'bizum' | 'card' | undefined;
  }

  const { order, label, onpaid, onsent, onbusy, only }: Props = $props();
  const reduced = $derived(prefersReducedMotion.current);
  const amountCents = $derived(order.money.balanceCents);

  // On the bank's page while the event has `redsys` or `paycomet`, else with Stripe's form here.
  let fellBack = $state(false);
  const provider = $derived(onlineProvider(session.event, fellBack));
  const bizumFirst = $derived(provider === 'redsys' && bizumHere(session.event, fellBack));

  /** `paymentProviderChanged`: nothing was created, so this order pays with Stripe's form, here. */
  function failed(error: unknown): void {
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
      const { url } = await api.paymentRedirect(who.eventId, order.id, newIdempotencyKey(), who.token);
      rememberMethod(bizumFirst ? 'card' : 'phone');
      return url;
    } catch (error) {
      failed(error);
      return undefined;
    }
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
      haptics.error();
      toast(errorMessage(error, undefined, 'payment'), 'error');
      return undefined;
    }
  }
</script>

<div class="ways">
  {#if bizumFirst && only === 'bizum'}
    <BizumPay {amountCents} {label} titled={false} start={startBizum} />
  {:else if bizumFirst && only === 'card'}
    <RedirectPay
      bank="redsys"
      label="Pagar {eur(amountCents)} amb targeta"
      how=""
      {amountCents}
      start={startRedirect}
    />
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
    <RedirectPay bank={provider} {amountCents} {label} start={startRedirect} />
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
