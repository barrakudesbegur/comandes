<script lang="ts">
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import { countedLineName, formatBizumPhone, sumCents } from '@comandes/domain';

  import Icon from '../components/Icon.svelte';
  import BizumPay from '../components/payment/BizumPay.svelte';
  import CardForm from '../components/payment/CardForm.svelte';
  import Payer from '../components/payment/Payer.svelte';
  import RedirectPay from '../components/payment/RedirectPay.svelte';
  import SavedCardPay from '../components/payment/SavedCardPay.svelte';
  import SaleTerms from '../components/SaleTerms.svelte';
  import Sticker from '../components/Sticker.svelte';
  import Success from '../components/Success.svelte';
  import { api, newIdempotencyKey, type Order, type PayLink, streamCustomerOrders } from '../lib/api/index.ts';
  import {
    LATE_DETAIL,
    isBankProvider,
    onlineProvider,
    bankReference,
    paymentReturn,
    providerFallback,
    recordTurnsAt,
    type ReturnRecord,
    returnState,
    withoutReturn,
  } from '../lib/bank-page.ts';
  import {
    type BizumNext,
    bizumHere,
    bizumNext,
    bizumRefusal,
    bizumState,
    clock,
    latestRequest,
    rememberedPhone,
    secondsLeft,
  } from '../lib/bizum.ts';
  import { type CardFormRef, formRefusal, payLinkWithCard, type TypedCard } from '../lib/card-form.svelte.ts';
  import { cardFormHere, cardFormNext, REFUSED_TEXT } from '../lib/card-form.ts';
  import { beingCharged, isAmountChanged, isBeingCharged } from '../lib/charging.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { eur } from '../lib/format.ts';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { pickExtras } from '../lib/orders.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { holdUpdatesWhile } from '../lib/updater.ts';

  /**
   * The pay page, from a member's pay QR: what the order still owes, and the same way to pay as the checkout: the
   * bank's page while the event has `redsys` or `paycomet` (ADR 0015, 0017), else Stripe's Apple Pay, Google Pay and card form. The pay
   * token in the link is the only credential, and pays only that balance.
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
  const reduced = $derived(prefersReducedMotion.current);

  /** Set when the API said to pay with Stripe instead (`paymentProviderChanged`). */
  let fellBack = $state(false);
  const provider = $derived(onlineProvider(event, fellBack));

  /**
   * Back from the bank's page: `?payment=ok|ko&orderId=…`. It's taken off the URL at once, so a reload doesn't
   * repeat it (a reload shows the balance as it is, and the button to pay it).
   */
  function takeReturn(): ReturnRecord | undefined {
    const back = paymentReturn(router.search);
    if (back === undefined) return undefined;
    history.replaceState(history.state, '', withoutReturn(location.href));
    return { outcome: back.outcome, at: Date.now() };
  }
  let record = $state(takeReturn());
  /** The order as the pay token's stream has it, while a payment from the bank's page is confirmed. */
  let streamed: Order | undefined = $state();
  let now = $state(Date.now());
  const back = $derived(returnState(record, streamed, now));
  /** The bank's reference for the try, shown small while it's late: a manager finds the payment by it. */
  const reference = $derived(streamed === undefined ? undefined : bankReference(streamed));
  /** A Bizum request went out from this page (docs/plan-bizum-rtp.md): the stream says when it's approved. */
  let asked = $state(false);
  let notArrived = $state(false);
  let tick = $state(Date.now());
  const bizumFirst = $derived(provider === 'redsys' && bizumHere(event, fellBack));
  const bizum = $derived(
    asked ? (bizumState(streamed, tick) ?? (streamed === undefined ? 'waiting' : undefined)) : undefined,
  );
  const request = $derived(streamed === undefined ? undefined : latestRequest(streamed));
  const left = $derived(request === undefined ? 240 : secondsLeft(request.createdAt, tick));
  const watching = $derived(record !== undefined || asked);

  async function load(eventId: string): Promise<void> {
    try {
      link = await api.payLink(eventId, payToken);
      failed = false;
      // Being paid with a card already, from the customer's own order or this very page: wait for it.
      if (link.confirming === true) record ??= { outcome: 'ok', at: Date.now(), charge: true };
    } catch {
      failed = true;
    }
  }

  const eventId = $derived(event?.id);
  $effect(() => {
    if (eventId === undefined) return;
    untrack(() => void load(eventId));
  });

  /**
   * Bumped to open the stream again: its snapshot is the order as it is now. The stream says when a Bizum request is
   * paid, but not when it's rejected in the bank's app or lapses, nor when a card's payment fails, so while it waits the
   * page asks again every few seconds, and when it's shown again (back from the bank's app).
   */
  let reopen = $state(0);
  const waits = $derived(asked || back === 'confirming' || back === 'late');
  $effect(() => {
    if (!waits) return;
    const timer = setInterval(() => (reopen += 1), 5000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') reopen += 1;
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });

  // The pay token streams just its order: «Confirmant el pagament…» lasts until it says it's paid.
  $effect(() => {
    // Reading `reopen` makes each bump open the stream again.
    if (reopen < 0 || eventId === undefined || !watching) return;
    const handle = streamCustomerOrders(eventId, payToken, {
      onEvent: (message) => {
        const order = message.type === 'snapshot' ? message.orders[0] : message.order;
        if (order !== undefined) streamed = order;
      },
    });
    return () => {
      handle.close();
    };
  });

  // A card is being charged for it: what the page keeps is about that, so it goes when the order stops saying so.
  $effect(() => {
    if (streamed === undefined || !beingCharged(streamed) || record?.outcome !== 'ok' || record.charge === true) return;
    record = { ...record, charge: true };
  });

  // After 60 s without it: «Encara no ens ha arribat».
  $effect(() => {
    if (record?.outcome !== 'ok') return;
    const timer = setTimeout(
      () => {
        now = Date.now();
      },
      Math.max(0, recordTurnsAt(record) - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  });

  $effect(() => {
    const state = back;
    untrack(() => {
      if (state === 'paid') {
        record = undefined;
        onPaid();
      } else if (state === 'closed') {
        record = undefined;
        if (eventId !== undefined) void load(eventId);
      } else if (state === 'confirming') {
        announce('Confirmant el pagament…');
      } else if (state === 'late') {
        announce(`Encara no ens ha arribat. ${LATE_DETAIL}`);
      } else if (state === 'failed') {
        haptics.error();
        announce("No s'ha pogut pagar.");
      }
    });
  });

  // While Bizum waits: the clock each second; once the stream shows the balance paid, the celebration.
  $effect(() => {
    if (bizum !== 'waiting') return;
    const timer = setInterval(() => {
      tick = Date.now();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });
  $effect(() => {
    const order = streamed;
    untrack(() => {
      if (!asked || order === undefined) return;
      if (order.money.balanceCents === 0 && order.status !== 'awaitingPayment') {
        asked = false;
        onPaid();
      }
    });
  });
  $effect(() => {
    const state = bizum;
    untrack(() => {
      if (state === 'waiting') announce("Accepta el Bizum a l'app del teu banc.");
      else if (state === 'failed' || state === 'lapsed') {
        haptics.error();
        announce("No s'ha pogut pagar.");
      }
    });
  });

  /** «Pagar amb Bizum»: a request to pay in the customer's bank app, for the pay link's balance. */
  async function startBizum(phone: string): Promise<BizumNext | undefined> {
    if (eventId === undefined) return undefined;
    try {
      const next = bizumNext(await api.payLinkBizum(eventId, payToken, phone, newIdempotencyKey()));
      if (next.kind === 'wait') {
        asked = true;
        notArrived = false;
        tick = Date.now();
      }
      return next;
    } catch (error) {
      const refusal = bizumRefusal(error);
      if (refusal !== undefined) return refusal;
      if (!answered(error)) {
        haptics.error();
        toast(errorMessage(error, undefined, 'payment'), 'error');
      }
      return undefined;
    }
  }

  /** «Pagar» on the bank's page: a new try, with a new key each time. */
  async function startRedirect(): Promise<string | undefined> {
    if (eventId === undefined) return undefined;
    try {
      return (await api.payLinkRedirect(eventId, payToken, newIdempotencyKey())).url;
    } catch (error) {
      if (!answered(error)) {
        haptics.error();
        toast(errorMessage(error, undefined, 'payment'), 'error');
      }
      return undefined;
    }
  }

  /**
   * The card typed here, in Redsys's frame (lib/card-form.ts), under Bizum. A frame that can't work here says so, and
   * «Pagar amb targeta» on the bank's page takes its place.
   */
  let cardForm: CardFormRef | undefined = $state();
  let formPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  const formHere = $derived(bizumFirst && cardFormHere(event, fellBack) && formPhase !== 'failed');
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

  async function startTypedCard(): Promise<string | undefined> {
    if (eventId === undefined || typedCard === undefined) return undefined;
    try {
      const next = cardFormNext(await payLinkWithCard(eventId, payToken, typedCard));
      if (next.kind === 'leave') return next.url;
      if (next.kind === 'paid') onPaid();
      else if (next.kind === 'wait') record = { outcome: 'ok', at: Date.now(), charge: true };
      else {
        haptics.warning();
        toast(REFUSED_TEXT);
        cardForm?.renew();
      }
    } catch (error) {
      const refusal = formRefusal(error);
      if (refusal === 'again') {
        haptics.error();
        cardForm?.renew('Torna a escriure la targeta.');
      } else if (refusal === 'off') {
        cardForm?.fail();
        void session.refresh();
        payOnBank();
      } else {
        if (refusal === 'changed') cardForm?.renew();
        if (!answered(error)) {
          haptics.error();
          toast(errorMessage(error, undefined, 'payment'), 'error');
        }
      }
    }
    return undefined;
  }

  /**
   * A refusal the page answers for itself: a card is being charged for it already (wait), what it owes changed (read it
   * again, and say so), or the provider did.
   */
  function answered(error: unknown): boolean {
    if (isBeingCharged(error)) {
      record = { outcome: 'ok', at: Date.now(), charge: true };
      return true;
    }
    if (isAmountChanged(error) && eventId !== undefined) void load(eventId);
    return switched(error);
  }

  /** `paymentProviderChanged`: nothing was created, so Stripe's form, here, takes it. */
  function switched(error: unknown): boolean {
    const fallback = providerFallback(error);
    if (fallback === undefined) return false;
    fellBack = true;
    if (fallback.reason === 'switched') void session.refresh();
    haptics.warning();
    announce('Paga aquí mateix');
    return true;
  }

  async function createIntent(): Promise<string | undefined> {
    if (eventId === undefined) return undefined;
    try {
      const payment = await api.payLinkPayment(eventId, payToken, key);
      return payment.clientSecret;
    } catch (error) {
      if (!answered(error)) {
        haptics.error();
        toast(errorMessage(error, undefined, 'payment'), 'error');
      }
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

  /**
   * No update reload (lib/updater.ts) while paying, celebrating, or until the payment shows on the balance: the return
   * from the bank's page isn't kept on the phone, so a reload would show the balance and its «Pagar» again.
   */
  holdUpdatesWhile(
    () => busy || celebrating || record !== undefined || asked || (paid && (link?.balanceCents ?? 0) > 0),
  );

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

    {#if !paid && link.balanceCents > 0 && (back === 'confirming' || back === 'late')}
      <section class="card waiting" in:fade={{ duration: reduced ? 0 : 180 }}>
        {#if back === 'confirming'}
          <span class="waiting-icon"><Icon name="card" size={34} stroke={2} /></span>
          <h2 class="disp">Confirmant el pagament…</h2>
          <p class="sub">Només un moment.</p>
        {:else}
          <h2 class="disp">Encara no ens ha arribat</h2>
          <p class="sub">{LATE_DETAIL}</p>
          {#if reference !== undefined}<p class="sub ref">Ref. {reference}</p>{/if}
        {/if}
      </section>
    {:else if !paid && link.balanceCents > 0 && bizum === 'waiting'}
      <section class="card waiting" aria-label="Bizum" in:fade={{ duration: reduced ? 0 : 180 }}>
        <span class="waiting-icon bizum-ring" aria-hidden="true"><Icon name="phone" size={34} stroke={2} /></span>
        <h2 class="disp">Accepta el Bizum</h2>
        <p class="sub">Obre l'app del teu banc i accepta el pagament.</p>
        <p class="bizum-clock">
          <span aria-hidden="true">Tens <strong class="disp">{clock(left)}</strong></span>
          <span class="visually-hidden">Tens 4 minuts per acceptar-lo.</span>
        </p>
        {#if rememberedPhone() !== undefined}
          <p class="sub">Enviat al {formatBizumPhone(rememberedPhone() ?? '')}</p>
        {/if}
        {#if !notArrived}
          <button type="button" class="chip chip-soft" onclick={() => (notArrived = true)}>No m'arriba</button>
        {:else}
          <div class="not-arrived">
            <p class="sub">Obre l'app del teu banc: el trobaràs a Bizum. Si no hi és, torna-l'hi a enviar.</p>
            <BizumPay amountCents={link.balanceCents} label="Tornar a enviar" start={startBizum} />
            <RedirectPay
              bank="redsys"
              variant="secondary"
              label="Pagar amb targeta"
              how="A la pàgina segura del Banc Sabadell."
              amountCents={link.balanceCents}
              start={startRedirect}
            />
          </div>
        {/if}
      </section>
    {:else if !paid && link.balanceCents > 0 && provider === undefined}
      <p class="card note">Ara no es pot pagar amb el mòbil. Paga a qui t'atén, en efectiu o amb targeta.</p>
    {:else if !paid && link.balanceCents > 0 && isBankProvider(provider)}
      {#if back === 'failed' || bizum === 'failed' || bizum === 'lapsed'}
        <p class="card note failed" in:fade={{ duration: reduced ? 0 : 180 }}>No s'ha pogut pagar.</p>
      {/if}
      <SaleTerms {event} total={{ cents: link.balanceCents, vatCents }} />
      {#if bizumFirst}
        <section class="card bizum-first" aria-label="Pagar">
          <BizumPay
            amountCents={link.balanceCents}
            label={bizum === 'failed' || bizum === 'lapsed' ? 'Tornar-ho a provar' : undefined}
            start={startBizum}
            onbusy={(value: boolean) => (busy = value)}
          />
        </section>
        {#if formHere}
          <section class="card bizum-first" aria-label="Pagar amb targeta">
            <CardForm bind:this={cardForm} eventId={event.id} bind:phase={formPhase} />
            <SavedCardPay
              amountCents={link.balanceCents}
              lead="Pagar {eur(link.balanceCents)} amb targeta"
              ready={askForCard}
              start={startTypedCard}
              onbusy={(value: boolean) => (busy = value)}
            />
          </section>
        {:else}
          <RedirectPay
            bind:this={bankForm}
            bank="redsys"
            variant="secondary"
            label="Pagar amb targeta"
            how="A la pàgina segura del Banc Sabadell."
            amountCents={link.balanceCents}
            start={startRedirect}
            onbusy={(value: boolean) => (busy = value)}
          />
        {/if}
      {:else}
        <RedirectPay
          bank={provider}
          amountCents={link.balanceCents}
          label={back === 'failed' ? 'Tornar-ho a provar' : undefined}
          start={startRedirect}
          onbusy={(value: boolean) => (busy = value)}
        />
      {/if}
    {:else if !paid && link.balanceCents > 0 && event.stripe !== undefined}
      {#if fellBack || back === 'failed'}
        <p class="card note fallback" in:fade={{ duration: reduced ? 0 : 180 }}>Paga aquí mateix.</p>
      {/if}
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
      <SaleTerms {event} total={{ cents: link.balanceCents, vatCents }} />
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

  .failed {
    background: var(--warn-bg);
    color: var(--warn-text);
  }

  .fallback {
    background: var(--info-bg);
    color: var(--text);
  }

  .waiting {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 20px 18px;
    text-align: center;
  }

  .waiting h2 {
    font-size: 1.5rem;
    font-weight: 800;
  }

  .waiting p {
    margin: 0;
  }

  .ref {
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .bizum-first {
    padding: 16px;
  }

  .bizum-ring {
    animation: ring 1.6s ease-in-out infinite;
  }

  .bizum-clock {
    font-size: 1.0625rem;
    font-weight: 700;
  }

  .bizum-clock strong {
    font-size: 1.75rem;
    font-variant-numeric: tabular-nums;
  }

  .not-arrived {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    margin-top: 6px;
    text-align: left;
  }

  @keyframes ring {
    0%,
    60%,
    100% {
      transform: rotate(0);
    }
    10%,
    30%,
    50% {
      transform: rotate(-9deg);
    }
    20%,
    40% {
      transform: rotate(9deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .bizum-ring {
      animation: none;
    }
  }

  .waiting-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: var(--info-bg);
    color: var(--primary);
    animation: pulse 1.2s ease-in-out infinite;
  }

  @keyframes pulse {
    50% {
      transform: scale(1.06);
    }
  }

  .tiny {
    margin: 0;
    font-size: 0.75rem;
  }
</style>
