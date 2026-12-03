<script lang="ts">
  import { untrack } from 'svelte';

  import { countedLineName, sumCents } from '@comandes/domain';

  import Icon from '../components/Icon.svelte';
  import Payer from '../components/payment/Payer.svelte';
  import SaleTerms from '../components/SaleTerms.svelte';
  import Sticker from '../components/Sticker.svelte';
  import Success from '../components/Success.svelte';
  import { api, newIdempotencyKey, type PayLink } from '../lib/api/index.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { eur } from '../lib/format.ts';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { pickExtras } from '../lib/orders.ts';
  import { paths } from '../lib/routes.ts';
  import { toast } from '../lib/toasts.svelte.ts';

  /**
   * The pay page, from a member's pay QR: what the order still owes, and the same Apple Pay, Google Pay and card
   * form as the checkout. The pay token in the link is the only credential, and pays only that balance.
   */
  interface Props {
    payToken: string;
  }

  const { payToken }: Props = $props();
  const event = $derived(session.event);
  let link: PayLink | undefined = $state();
  let failed = $state(false);
  let busy = $state(false);
  let paid = $state(false);
  let celebrating = $state(false);
  const key = newIdempotencyKey();
  let payer: { pay: () => Promise<void> } | undefined = $state();

  async function load(eventId: string): Promise<void> {
    try {
      link = await api.payLink(eventId, payToken);
      failed = false;
    } catch {
      failed = true;
    }
  }

  const eventId = $derived(event?.id);
  $effect(() => {
    if (eventId === undefined) return;
    untrack(() => void load(eventId));
  });

  async function createIntent(): Promise<string | undefined> {
    if (eventId === undefined) return undefined;
    try {
      const payment = await api.payLinkPayment(eventId, payToken, key);
      return payment.clientSecret;
    } catch (error) {
      haptics.error();
      toast(errorMessage(error, undefined, 'payment'), 'error');
      return undefined;
    }
  }

  function onPaid(): void {
    paid = true;
    celebrating = true;
    haptics.success();
    setTimeout(() => {
      celebrating = false;
    }, 1600);
    // The webhook settles it in a moment; read it again to show it settled.
    setTimeout(() => {
      if (eventId !== undefined) void load(eventId);
    }, 2500);
  }

  const vatCents = 0;
  const total = $derived(link === undefined ? 0 : sumCents(link.lines.map((line) => line.totalCents)));
</script>

<main class="page">
  <header class="topbar">
    <span class="spacer"></span>
    <h1 class="topbar-title">Pagar</h1>
    <span class="spacer"></span>
  </header>

  {#if failed}
    <section class="card center">
      <Sticker src={PLACEHOLDER_ILLUSTRATION} size={100} eager />
      <h2 class="disp">Aquest QR ja no serveix</h2>
      <p class="sub">Potser ja està pagada, o ha caducat. Demana'n un altre a qui t'atén.</p>
    </section>
  {:else if link === undefined || event === undefined}
    <section class="card center" aria-busy="true"><p class="sub">Carregant…</p></section>
  {:else}
    <section class="card hero">
      {#if link.number !== undefined}
        <span class="eyebrow">Comanda</span>
        <span class="number disp">{link.number}</span>
      {/if}
      <span class="eyebrow">{paid || link.balanceCents === 0 ? 'Pagat' : 'Per pagar'}</span>
      <span class="amount disp">{eur(link.balanceCents)}</span>
      {#if paid || link.balanceCents === 0}
        <span class="pill tone-ok"><Icon name="check" size={16} stroke={3} /> Pagada. Gràcies!</span>
      {/if}
    </section>

    <section class="card lines" aria-label="Què pagues">
      {#each link.lines as line (line.id)}
        <div class="line">
          <Sticker src={line.illustration?.url ?? PLACEHOLDER_ILLUSTRATION} size={44} />
          <div class="what">
            <span class="qty-name disp">{countedLineName(line.quantity, line.lineName)}</span>
            {#if line.priceLabel !== undefined}<span class="price-label">{line.priceLabel}</span>{/if}
            {#if line.otherPicks.length > 0}
              <span class="sub">{pickExtras(line.otherPicks)}</span>
            {/if}
          </div>
          <span class="disp">{line.giveAway ? 'Invitació' : eur(line.totalCents)}</span>
        </div>
      {/each}
    </section>

    {#if !paid && link.balanceCents > 0 && event.stripe === undefined}
      <p class="card note">Ara no es pot pagar amb el mòbil. Paga a qui t'atén, en efectiu o amb targeta.</p>
    {:else if !paid && link.balanceCents > 0 && event.stripe !== undefined}
      <Payer
        bind:this={payer}
        publishableKey={event.stripe.publishableKey}
        captureMethod={event.stripe.captureMethod}
        paymentMethodConfiguration={event.stripe.paymentMethodConfiguration}
        amountCents={link.balanceCents}
        disabled={busy}
        {createIntent}
        returnUrl={() => location.href}
        {onPaid}
        onError={(message: string) => {
          haptics.error();
          toast(message, 'error');
        }}
        onBusy={(value: boolean) => (busy = value)}
        sellerName={event.seller?.name ?? event.name}
      />
      <SaleTerms {event} totalCents={link.balanceCents} {vatCents} />
      <button type="button" class="btn btn-primary order" aria-disabled={busy} onclick={() => void payer?.pay()}>
        {busy ? 'Pagant…' : `Pagar ${eur(link.balanceCents)}`}
      </button>
    {:else}
      <a class="btn" href={paths.home(event.slug)}>Veure el menú</a>
    {/if}
    {#if total !== link.balanceCents && link.balanceCents > 0}
      <p class="sub tiny">Una part ja s'ha pagat: queda {eur(link.balanceCents)}.</p>
    {/if}
  {/if}
</main>

{#if celebrating}
  <Success title="Pagada!" detail="Ja pots tornar el mòbil a la butxaca." />
{/if}

<style>
  .spacer {
    width: 44px;
  }

  .center {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 24px 18px;
    text-align: center;
  }

  .center h2 {
    font-size: 1.625rem;
    font-weight: 800;
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 18px 16px 20px;
    text-align: center;
  }

  .number {
    font-size: 6rem;
    font-weight: 800;
    line-height: 0.9;
  }

  .amount {
    font-size: 3.25rem;
    font-weight: 800;
    line-height: 1;
  }

  .lines {
    padding: 4px 16px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 2px dashed var(--line);
  }

  .line:last-child {
    border-bottom: 0;
  }

  .what {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .qty-name {
    font-size: 1rem;
    font-weight: 800;
  }

  .order {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .note {
    margin: 0;
    padding: 16px;
    font-weight: 700;
  }

  .tiny {
    margin: 0;
    font-size: 0.75rem;
  }
</style>
