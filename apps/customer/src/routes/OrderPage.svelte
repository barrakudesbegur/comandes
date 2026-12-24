<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale, slide } from 'svelte/transition';

  import {
    asksCashAmount,
    type Cents,
    DEFAULT_ASK_CASH_AMOUNT,
    formatBizumPhone,
    type HandoverPayment,
    isOnHold,
  } from '@comandes/domain';

  import AgeMark from '../components/AgeMark.svelte';
  import HowToPay from '../components/HowToPay.svelte';
  import Icon from '../components/Icon.svelte';
  import BillsPicker from '../components/payment/BillsPicker.svelte';
  import PayMethodCards from '../components/payment/PayMethodCards.svelte';
  import PayOrder from '../components/payment/PayOrder.svelte';
  import Steps from '../components/Steps.svelte';
  import Sticker from '../components/Sticker.svelte';
  import Success from '../components/Success.svelte';
  import { api } from '../lib/api/index.ts';
  import {
    forgetReturn,
    onlineProvider,
    bankReference,
    paymentReturn,
    recallReturn,
    recordTurnsAt,
    rememberReturn,
    returnIsFor,
    type ReturnRecord,
    type ReturnState,
    returnState,
    stripeReturn,
    withoutReturn,
  } from '../lib/bank-page.ts';
  import {
    bizumHere,
    type BizumState,
    bizumState,
    clock,
    latestRequest,
    rememberedPhone,
    secondsLeft,
  } from '../lib/bizum.ts';
  import { beingCharged } from '../lib/charging.ts';
  import { customer } from '../lib/customer.svelte.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { audioUnlocked, chime, haptics, keepScreenOn, unlockAudio } from '../lib/feedback.ts';
  import { eur } from '../lib/format.ts';
  import { saidMethod } from '../lib/handover-payment.ts';
  import { lineIllustrationUrl } from '../lib/illustration.ts';
  import {
    lineDetail,
    lineProgress,
    lineProgressTag,
    lineTitle,
    onItsWayCount,
    openUnpaidBalances,
    readyCount,
  } from '../lib/orders.ts';
  import {
    handoverPaymentFor,
    isLater,
    methodNote,
    payFirstNote,
    type PayMethod,
    payMethods,
    pickMethod,
    rememberMethod,
  } from '../lib/pay-method.ts';
  import { offersPaying, payingView, payNote } from '../lib/paying.ts';
  import { isStandalone, pushSupport, subscribeToPush } from '../lib/push.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { savedCards } from '../lib/saved-card.svelte.ts';
  import { savedCardsHere } from '../lib/saved-card.ts';
  import { readItem, writeItem } from '../lib/storage.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { holdUpdatesWhile } from '../lib/updater.ts';

  interface Props {
    orderId: string;
  }

  const { orderId }: Props = $props();
  const slug = $derived(session.slug ?? '');
  const order = $derived(customer.order(orderId));
  const reduced = $derived(prefersReducedMotion.current);

  // After paying (or placing), a moment of celebration, then the plain page.
  let celebrating = $state(router.search.has('pagat') || router.search.has('nova'));
  let paidNow = $state(router.search.has('pagat'));

  /**
   * Back from the bank's page (ADR 0015, 0017): `?payment=ok|ko&orderId=…`. It's taken off the URL at once, so a reload
   * doesn't repeat it, and kept on the phone for this order instead: a reload still knows, and the 60 s of
   * «Confirmant el pagament…» count from the return. Stripe's (`redirect_status`) counts the same.
   */
  function takeReturn(): ReturnRecord | undefined {
    const back = paymentReturn(router.search) ?? stripeReturn(router.search);
    if (back !== undefined) {
      history.replaceState(history.state, '', withoutReturn(location.href));
      if (returnIsFor(back, orderId)) rememberReturn(orderId, { outcome: back.outcome, at: Date.now() });
    }
    return recallReturn(orderId);
  }
  let record = $state(takeReturn());
  let now = $state(Date.now());
  const back = $derived(order === undefined ? undefined : returnState(record, order, now));

  /**
   * A Bizum request in the customer's bank app (docs/plan-bizum-rtp.md): the page counts down Bizum's 4 minutes while
   * it waits, and the stream says when it's paid or failed.
   */
  let tick = $state(Date.now());
  const bizum = $derived(order === undefined ? undefined : bizumState(order, tick));
  const request = $derived(order === undefined ? undefined : latestRequest(order));
  const left = $derived(request === undefined ? 0 : secondsLeft(request.createdAt, tick));
  $effect(() => {
    if (bizum !== 'waiting') return;
    const timer = setInterval(() => {
      tick = Date.now();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });
  let notArrived = $state(false);

  /** The order as it is now, for a request the stream doesn't carry (sent, rejected in the app, lapsed). */
  function refreshOrder(): void {
    const eventId = session.event?.id;
    const token = customer.token;
    if (eventId === undefined || token === undefined) return;
    void api
      .getOrder(eventId, orderId, token)
      .then((fresh) => {
        customer.receive(fresh);
      })
      .catch(() => undefined);
  }

  // The stream says when the order is paid, but not when the request is rejected in the bank's app or lapses, nor when a
  // card's payment fails: while it waits, the page asks every few seconds, and at once when it's shown again (back from
  // the bank's app).
  const waits = $derived(bizum === 'waiting' || bizum === 'lapsed' || back === 'confirming' || back === 'late');
  $effect(() => {
    if (!waits) return;
    const timer = setInterval(refreshOrder, 4000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refreshOrder();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  });
  const sentTo = $derived(bizum === 'waiting' ? rememberedPhone() : undefined);

  const view = $derived(order === undefined ? undefined : payingView(order, back, bizum));

  // A card is being charged for it: what the phone keeps is about that, so it goes when the order stops saying so.
  $effect(() => {
    if (order === undefined || !beingCharged(order) || record?.outcome !== 'ok' || record.charge === true) return;
    record = { ...record, charge: true };
    rememberReturn(orderId, record);
  });

  // After 60 s without the payment: «Encara no ens ha arribat».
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

  // The stream says it's paid: the usual celebration. It expired or was cancelled meanwhile: the card says so.
  let felt: ReturnState | undefined;
  $effect(() => {
    const state = back;
    untrack(() => {
      if (state === felt) return;
      felt = state;
      if (state === 'paid') {
        forgetReturn(orderId);
        record = undefined;
        // A card kept with this payment («Recorda-la»): the bank's word came with it, so the next order shows it.
        const eventId = session.event?.id;
        if (eventId !== undefined && savedCardsHere(session.event, false)) {
          void savedCards.refresh(eventId, customer.token);
        }
        // Paid in the cart with Stripe's form: celebrated as this page opened, before the stream said so.
        if (paidNow) return;
        paidNow = true;
        celebrating = true;
        haptics.success();
      } else if (state === 'closed') {
        forgetReturn(orderId);
        record = undefined;
      } else if (state === 'confirming') {
        announce('Confirmant el pagament…');
      } else if (state === 'failed') {
        haptics.error();
        announce("No s'ha pogut pagar. La comanda encara t'espera.");
      }
    });
  });

  // On hold, and paid to a member (or on the phone): the bar starts it now. The usual celebration.
  let wasHeld: boolean | undefined;
  $effect(() => {
    const held = order !== undefined && isOnHold(order);
    const paid = order?.money.balanceCents === 0;
    untrack(() => {
      if (wasHeld === true && !held && paid && !celebrating) {
        paidNow = true;
        celebrating = true;
        haptics.success();
      }
      wasHeld = held;
    });
  });

  // Bizum's request paid, rejected or lapsed while the page watched: the celebration, or another try.
  let lastBizum: BizumState | undefined;
  $effect(() => {
    const state = bizum;
    const paid = order !== undefined && order.status !== 'awaitingPayment' && order.money.balanceCents === 0;
    untrack(() => {
      const was = lastBizum;
      lastBizum = state;
      if (state === was) return;
      if ((was === 'waiting' || was === 'lapsed') && paid) {
        notArrived = false;
        paidNow = true;
        celebrating = true;
        haptics.success();
      } else if (state === 'waiting') {
        notArrived = false;
        announce("Accepta el Bizum a l'app del teu banc.");
      } else if (state === 'lapsed') {
        haptics.warning();
        announce("No s'ha acceptat a temps. La comanda encara t'espera.");
      }
    });
  });

  // Paying it now, or otherwise (PayOrder.svelte has every way to pay on the phone).
  const paysOnline = $derived(onlineProvider(session.event, false) !== undefined);
  const offers = $derived(order !== undefined && offersPaying(order, back, bizum));
  const note = $derived(order === undefined ? undefined : payNote(order, back, bizum));
  const delivery = $derived(order?.handover.kind === 'delivery');
  let paying = $state(false);

  /**
   * An order left unpaid (back from the bank's page, or never there): the same cards as the cart, Bizum first, and one
   * button. Picking cash or the terminal pays it when they get it (`pay-at-handover`), saying so.
   */
  const leftMethods = $derived(payMethods(onlineProvider(session.event, false), bizumHere(session.event, false)));
  let leftChoice = $state<PayMethod | undefined>();
  const leftMethod = $derived(pickMethod(leftMethods, leftChoice));
  let leftCash = $state<Cents | undefined>();
  /** Before it's placed, «Amb què pagaràs?» is as in the cart: the managers' call (`askCashAmount`). */
  const leftAsksCash = $derived(
    asksCashAmount(session.event?.askCashAmount ?? DEFAULT_ASK_CASH_AMOUNT, 'beforeOrdering'),
  );
  const comesToYou = $derived(
    order !== undefined && order.handover.kind !== 'onTheSpot' && order.handover.destination !== undefined,
  );
  /** Placed and still owing: «Com pagues?», theirs to change until it's paid (HowToPay.svelte). */
  const owesHere = $derived(
    offers &&
      order !== undefined &&
      (order.paymentChoice === 'atHandover' || (paysOnline && order.money.balanceCents > 0)),
  );
  /** Paying comes first: the order waits for its money, or a payment tried here has something to say. */
  const payingFirst = $derived(order !== undefined && (isOnHold(order) || note !== undefined));
  /** A try from here that didn't go: that way picked again, for another. */
  const tried = $derived<PayMethod | undefined>(
    bizum === 'lapsed'
      ? 'bizum'
      : note?.tone === 'warn'
        ? leftMethods.find((way) => way === 'card' || way === 'phone')
        : undefined,
  );

  /** «Pagar quan me la portin», on an order left without paying: the bar gets it now. */
  let switching = $state(false);
  /** Paying it is what sets the bar to work: not once it's ready. */
  const starts = $derived(order?.status === 'awaitingPayment' || order?.status === 'placed');
  const laterNote = $derived(
    order === undefined || session.event === undefined
      ? undefined
      : payFirstNote(
          session.event.payFirst,
          { totalCents: order.money.balanceCents, openUnpaidBalances: openUnpaidBalances(customer.list) },
          // A member collects it where they are, a pickup's spot too; with none, they pay at the bar.
          order.handover.kind !== 'onTheSpot' && order.handover.destination !== undefined,
        ),
  );
  async function payLater(handoverPayment?: HandoverPayment): Promise<void> {
    if (order === undefined || switching) return;
    switching = true;
    haptics.tick();
    // The buttons go away with it: the page's heading keeps the focus.
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    try {
      const placed = await customer.payAtHandover(order, handoverPayment);
      if (placed === undefined) return;
      const said = saidMethod(handoverPayment);
      if (said !== undefined) rememberMethod(said);
      forgetReturn(orderId);
      record = undefined;
      notArrived = false;
      paidNow = placed.money.balanceCents === 0;
      celebrating = true;
      haptics.success();
    } catch (error) {
      haptics.error();
      toast(errorMessage(error), 'error');
      // Expired meanwhile, say: the page shows it.
      refreshOrder();
    } finally {
      switching = false;
    }
  }

  /** Stripe's form, or the kept card, took it: the page celebrates, then «Confirmant el pagament…» until the stream says so. */
  function stripePaid(): void {
    now = Date.now();
    record = { outcome: 'ok', at: now };
    rememberReturn(orderId, record);
    paidNow = true;
    celebrating = true;
    haptics.success();
  }
  /** A card is being charged for it (Redsys didn't answer in time): «Confirmant el pagament…» until it's settled. */
  function cardPending(): void {
    now = Date.now();
    record = { outcome: 'ok', at: now, charge: true };
    rememberReturn(orderId, record);
    refreshOrder();
  }
  /** A Bizum request went out: what the bank's page said before is history. */
  function bizumSent(): void {
    forgetReturn(orderId);
    record = undefined;
    refreshOrder();
  }
  $effect(() => {
    if (!celebrating) return;
    const timer = setTimeout(() => {
      celebrating = false;
      router.navigate(paths.order(slug, orderId), { replace: true });
    }, 1500);
    return () => {
      clearTimeout(timer);
    };
  });

  // "Activa el so": unlocks audio and keeps the screen on while waiting.
  let sound = $state(audioUnlocked());
  async function toggleSound(): Promise<void> {
    if (sound) {
      sound = false;
      await keepScreenOn(false);
      haptics.tick();
      return;
    }
    const unlocked = await unlockAudio();
    await keepScreenOn(true);
    sound = true;
    haptics.tick();
    if (unlocked) chime(0.06);
  }
  onDestroy(() => {
    void keepScreenOn(false);
  });

  // When it's ready (or on its way), it sounds and buzzes. So does a part of it, while the rest is prepared.
  let lastStatus: string | undefined;
  let lastReady = 0;
  $effect(() => {
    const status = order === undefined ? undefined : `${order.status}${onItsWayCount(order) > 0 ? ':taken' : ''}`;
    const ready = order === undefined ? 0 : readyCount(order);
    untrack(() => {
      const wholeReady = status === 'ready' || status === 'ready:taken';
      const partReady = status === 'placed' && ready > lastReady;
      if (lastStatus !== undefined && status !== lastStatus && wholeReady) {
        if (sound) chime();
        haptics.success();
      } else if (lastStatus !== undefined && partReady) {
        if (sound) chime();
        haptics.success();
      }
      lastStatus = status;
      lastReady = ready;
    });
  });

  // Screen readers hear each change of status (the big card changes on screen), and a part handed over. Not on the
  // first render.
  let lastHeard: string | undefined;
  $effect(() => {
    const current = view;
    untrack(() => {
      if (current === undefined || order === undefined) return;
      const heard = `${current.headline}|${current.partNote}|${current.broughtNote}`;
      if (lastHeard !== undefined && heard !== lastHeard) {
        const number = order.number === undefined ? 'La comanda' : `Comanda ${String(order.number)}`;
        const note = [current.broughtNote, current.partNote].filter((text) => text !== '').join('. ');
        announce(`${number}: ${current.headline}. ${current.detail}${note === '' ? '' : ` ${note}.`}`);
      }
      lastHeard = heard;
    });
  });

  // A pickup a member is bringing instead (ADR 0014): the note pops in, highlighted for a moment, with a tick.
  let lastHandover: string | undefined;
  let switched = $state(false);
  $effect(() => {
    const kind = order?.handover.kind;
    untrack(() => {
      if (lastHandover === 'pickup' && kind === 'delivery') {
        switched = true;
        haptics.tick();
        setTimeout(() => {
          switched = false;
        }, 1400);
      }
      lastHandover = kind;
    });
  });

  // "Avisa'm": Web Push, where the browser can (Android, or an iPhone's Home Screen app).
  const support = pushSupport();
  const vapidKey = $derived(session.event?.webPush?.vapidPublicKey);
  let notify = $state(readItem(`push:${session.slug ?? ''}`) !== undefined);
  let notifyBusy = $state(false);
  let homeScreenHelp = $state(false);

  async function enableNotify(): Promise<void> {
    const eventId = session.event?.id;
    const token = customer.token;
    if (notify || notifyBusy || vapidKey === undefined || eventId === undefined || token === undefined) return;
    notifyBusy = true;
    try {
      const result = await subscribeToPush(vapidKey);
      if (!result.ok) {
        haptics.warning();
        toast(
          result.reason === 'denied'
            ? 'Les notificacions estan bloquejades. Activa-les als ajustos del navegador.'
            : "No hem pogut activar l'avís.",
        );
        return;
      }
      const saved = await api.subscribePush(eventId, result.body, token);
      writeItem(`push:${slug}`, saved.id);
      notify = true;
      haptics.success();
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      notifyBusy = false;
    }
  }

  function showHomeScreenHelp(): void {
    homeScreenHelp = true;
    // The Home Screen app gets its own storage: the token rides along in the fragment (customer.svelte.ts).
    const hash = customer.handoffHash();
    if (hash !== undefined) history.replaceState(history.state, '', `${location.pathname}${location.search}${hash}`);
  }

  // "Cancel·lar": optimistic, with a confirmation first. Focus moves into the question and back out of it.
  let asking = $state(false);
  let backToCancel = false;
  function keep(): void {
    backToCancel = true;
    asking = false;
  }
  const focusNow: Attachment<HTMLElement> = (node) => {
    node.focus();
  };
  const focusIfBack: Attachment<HTMLElement> = (node) => {
    if (!backToCancel) return;
    backToCancel = false;
    node.focus();
  };
  async function cancel(): Promise<void> {
    if (order === undefined) return;
    asking = false;
    haptics.tick();
    // The buttons go away with the question: the page's heading keeps the focus.
    document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    try {
      await customer.cancel(order);
      toast('Comanda cancel·lada');
    } catch (error) {
      haptics.error();
      toast(errorMessage(error), 'error');
    }
  }

  // No update reload in place (lib/updater.ts) while paying, celebrating, waiting for the bank's payment, or asking
  // for notifications: a page change, or the plain order page, comes soon after.
  holdUpdatesWhile(() => paying || celebrating || notifyBusy || back === 'confirming' || bizum === 'waiting');

  const cancelNote = $derived(
    order === undefined || order.money.paidCents === 0
      ? 'No has de pagar res.'
      : `Et tornem ${eur(order.money.paidCents)} pel mateix mitjà.`,
  );
</script>

<!-- Paying it now on the phone, the picked way (PayOrder.svelte). -->
{#snippet payNow(method: PayMethod)}
  {#if order !== undefined}
    {#key method}
      <PayOrder
        {order}
        only={method === 'bizum' ? 'bizum' : method === 'card' ? 'card' : undefined}
        label={back === 'failed' || bizum === 'lapsed' ? 'Tornar-ho a provar' : undefined}
        onpaid={stripePaid}
        onpending={cardPending}
        onsent={bizumSent}
        onbusy={(value: boolean) => (paying = value)}
      />
    {/key}
  {/if}
{/snippet}

<!--
  A placed order still owing: how it goes with a payment tried here, and «Com pagues?». Above the steps while it waits
  for its money or a payment needs saying; under them while the bar prepares it anyway.
-->
{#snippet owing()}
  {#if order !== undefined && (order.status === 'placed' || order.status === 'ready') && (note !== undefined || owesHere)}
    <section class="pay-now" aria-label="Pagar la comanda" transition:slide={{ duration: reduced ? 0 : 220 }}>
      {#if note !== undefined}
        <p class="pay-note tone-{note.tone}" role="status">{note.text}</p>
      {/if}
      {#if owesHere}
        <HowToPay {order} methods={leftMethods} {comesToYou} {tried} online={payNow} />
      {/if}
    </section>
  {/if}
{/snippet}

<!-- The way out of paying now, next to every try: the bar takes the order as one paid when they get it. -->
{#snippet later()}
  <div class="later">
    <button
      type="button"
      class="btn"
      aria-disabled={switching}
      aria-describedby="later-how"
      onclick={() => void payLater()}
    >
      {delivery ? 'Pagar quan me la portin' : 'Pagar en recollir-la'}
    </button>
    <p class="sub" id="later-how">{laterNote ?? 'En efectiu o amb targeta.'}</p>
  </div>
{/snippet}

<main class="page">
  <header class="topbar">
    <a class="chip back" href={paths.home(slug)} data-direction="back">
      <Icon name="back" size={18} />
      Inici
    </a>
    <h1 class="topbar-title small-title" tabindex="-1">La teva comanda</h1>
    <span class="spacer"></span>
  </header>

  {#if order === undefined || view === undefined}
    {#if customer.token === undefined || customer.connection === 'closed'}
      <section class="card missing">
        <h2 class="disp">No la trobem</h2>
        <p class="sub">Aquesta comanda no és d'aquest mòbil, o ja no hi és.</p>
        <a class="btn btn-primary" href={paths.home(slug)}>Tornar a l'inici</a>
      </section>
    {:else}
      <section class="card missing" aria-busy="true"><p class="sub">Carregant la comanda…</p></section>
    {/if}
  {:else}
    <section class="card hero tone-{view.tone}">
      <span class="eyebrow">El teu número</span>
      <span
        class="number disp"
        class:struck={order.status === 'cancelled' || order.status === 'expired'}
        style:view-transition-name="order-{order.id}"
      >
        {order.number ?? '…'}
      </span>
      {#if order.customerName !== undefined}<span class="name">A nom de {order.customerName}</span>{/if}
      {#key view.headline}
        <span class="headline disp" in:fade={{ duration: reduced ? 0 : 220 }}>{view.headline}</span>
      {/key}
      <span class="detail">{view.detail}</span>
      {#if back === 'late' && bankReference(order) !== undefined}
        <span class="ref">Ref. {bankReference(order)}</span>
      {/if}
      {#if view.broughtNote !== ''}
        <span
          class="brought-note"
          class:fresh={switched}
          in:scale={{ duration: reduced ? 0 : 260, start: 0.7, easing: backOut }}
        >
          {view.broughtNote}
        </span>
      {/if}
      {#if view.partNote !== ''}
        <span class="part-note" transition:fade={{ duration: reduced ? 0 : 200 }}>{view.partNote}</span>
      {/if}
    </section>

    {#if bizum === 'waiting'}
      <section class="card bizum-wait" aria-label="Bizum" transition:slide={{ duration: reduced ? 0 : 220 }}>
        <span class="bizum-ring" aria-hidden="true"><Icon name="phone" size={40} stroke={2} /></span>
        {#if order.status !== 'awaitingPayment'}
          <h2 class="h">Accepta el Bizum a l'app del teu banc</h2>
        {/if}
        <p class="bizum-clock">
          <span aria-hidden="true">Tens <strong class="disp">{clock(left)}</strong></span>
          <span class="visually-hidden">Tens 4 minuts per acceptar-lo.</span>
        </p>
        {#if sentTo !== undefined}
          <p class="sub">Enviat al {formatBizumPhone(sentTo)}</p>
        {/if}
        {#if !notArrived}
          <button type="button" class="chip chip-soft" onclick={() => (notArrived = true)}>No m'arriba</button>
        {:else}
          <div class="not-arrived" transition:slide={{ duration: reduced ? 0 : 200 }}>
            <p class="sub">
              Obre l'app del teu banc: el trobaràs a Bizum. Si no hi és, torna-l'hi a enviar o paga amb targeta.
            </p>
            <PayOrder
              {order}
              label="Tornar a enviar"
              onpaid={stripePaid}
              onpending={cardPending}
              onsent={bizumSent}
              onbusy={(value: boolean) => (paying = value)}
            />
            {#if order.status === 'awaitingPayment'}{@render later()}{/if}
          </div>
        {/if}
      </section>
    {/if}

    {#if offers && order.status === 'awaitingPayment'}
      <section class="pay-now" aria-labelledby="left-title" transition:slide={{ duration: reduced ? 0 : 220 }}>
        <h2 class="h" id="left-title">Com pagues?</h2>
        <PayMethodCards
          methods={leftMethods}
          picked={leftMethod}
          name="left-pay"
          labelledby="left-title"
          {comesToYou}
          onpick={(way: PayMethod) => (leftChoice = way)}
        >
          {#if isLater(leftMethod)}
            {#if leftMethod === 'terminal'}
              <p class="sub left-note">{methodNote(leftMethod, undefined, comesToYou)}</p>
            {/if}
            {#if laterNote !== undefined}<p class="first-note">{laterNote}</p>{/if}
            {#if leftMethod === 'cash' && leftAsksCash}
              <BillsPicker
                owedCents={order.money.balanceCents}
                value={leftCash}
                onchange={(total: Cents | undefined) => (leftCash = total)}
              />
            {/if}
            <button
              type="button"
              class="btn btn-primary pay"
              aria-disabled={switching}
              onclick={() => void payLater(handoverPaymentFor(leftMethod, leftAsksCash ? leftCash : undefined))}
            >
              {comesToYou ? 'Pagar quan me la portin' : 'Pagar en recollir-la'}
            </button>
          {:else if paysOnline}
            {@render payNow(leftMethod)}
          {/if}
        </PayMethodCards>
      </section>
    {:else if payingFirst}
      {@render owing()}
    {/if}

    {#if order.status !== 'cancelled' && order.status !== 'expired' && order.status !== 'awaitingPayment'}
      <Steps steps={view.steps} progress={view.progress} />
    {/if}

    {#if view.live}
      <div class="controls" transition:slide={{ duration: reduced ? 0 : 200 }}>
        <!-- The label itself says the state ("So activat"), so no aria-pressed: a toggle's name mustn't change. -->
        <button type="button" class="btn btn-row" class:on={sound} onclick={() => void toggleSound()}>
          <span class="row-ico"><Icon name="sound" size={24} stroke={2.2} /></span>
          <span class="stack">
            <span>{sound ? 'So activat' : 'Activa el so'}</span>
            <span class="sub">
              {sound ? 'La pantalla es queda encesa mentre esperes' : "Sona quan sigui llesta i la pantalla no s'apaga"}
            </span>
          </span>
        </button>
        {#if support === 'supported' && vapidKey !== undefined}
          <button
            type="button"
            class="btn btn-row"
            class:on={notify}
            aria-disabled={notify}
            onclick={() => void enableNotify()}
          >
            <span class="row-ico"><Icon name="bell" size={24} stroke={2.2} /></span>
            <span class="stack">
              <span>{notify ? "T'avisarem" : notifyBusy ? 'Activant…' : "Avisa'm"}</span>
              <span class="sub">
                {notify ? 'Rebràs una notificació quan sigui llesta' : 'Una notificació, encara que tanquis la pàgina'}
              </span>
            </span>
          </button>
        {:else if support === 'needsHomeScreen' && vapidKey !== undefined && !isStandalone()}
          <button type="button" class="btn btn-row" aria-expanded={homeScreenHelp} onclick={showHomeScreenHelp}>
            <span class="row-ico"><Icon name="share" size={24} stroke={2.2} /></span>
            <span class="stack">
              <span>Avisos a l'iPhone</span>
              <span class="sub">Cal afegir la web a la pantalla d'inici</span>
            </span>
          </button>
          {#if homeScreenHelp}
            <ol class="help card" transition:slide={{ duration: reduced ? 0 : 200 }}>
              <li>Toca <strong>Compartir</strong> <Icon name="share" size={16} stroke={2.4} /> a sota.</li>
              <li>Tria <strong>Afegir a la pantalla d'inici</strong>.</li>
              <li>Obre Comandes des de la pantalla d'inici i toca <strong>Avisa'm</strong>.</li>
            </ol>
          {/if}
        {/if}
      </div>
    {/if}

    {#if !payingFirst}{@render owing()}{/if}

    <section class="card lines" aria-label="Has demanat">
      <div class="lines-head">
        <h2 class="h">Has demanat</h2>
        <span class="pill tone-{view.payment.tone}">{view.payment.label}</span>
      </div>
      {#each order.lines as line (line.id)}
        {@const progress = lineProgress(order, line)}
        {@const tag = view.showLineProgress ? lineProgressTag(order, progress) : undefined}
        <div class="line" class:removed={line.removed !== undefined} class:brought={progress === 'handedOver'}>
          <Sticker src={lineIllustrationUrl(line)} size={44} dim={line.removed !== undefined} />
          <div class="what">
            <span class="qty-name">
              {#if line.removed !== undefined}<span class="visually-hidden">Retirada:</span>{/if}
              <span class="disp">{lineTitle(line)}</span>{#if line.alcohol && line.removed === undefined}<AgeMark
                  size="inline"
                />{/if}
            </span>
            {#if line.kind === 'menuEntry' && line.priceLabel !== undefined}
              <span class="price-label">{line.priceLabel}</span>
            {/if}
            {#if lineDetail(line) !== ''}<span class="sub">{lineDetail(line)}</span>{/if}
            {#if tag !== undefined}
              {#key progress}
                <span
                  class="pill tone-{tag.tone} line-tag"
                  in:scale={{ duration: reduced ? 0 : 240, start: 0.6, easing: backOut }}
                >
                  {#if progress === 'handedOver'}<Icon name="check" size={14} stroke={3} />{/if}
                  {tag.label}
                </span>
              {/key}
            {/if}
          </div>
          <span class="disp line-total">{eur(line.totalCents)}</span>
        </div>
      {/each}
      <div class="total-row">
        <span class="disp total-label">Total</span>
        <span class="disp total">{eur(order.money.itemsCents - order.money.giveAwayCents)}</span>
      </div>
      {#if view.handoverLine !== ''}
        <span class="sub handover">{view.handoverLine}</span>
      {/if}
    </section>

    {#if view.canCancel}
      {#if asking}
        <div
          class="card confirm"
          role="alertdialog"
          aria-labelledby="cancel-title"
          aria-describedby="cancel-note"
          tabindex="-1"
          onkeydown={(event) => {
            if (event.key === 'Escape') keep();
          }}
          transition:slide={{ duration: reduced ? 0 : 180 }}
        >
          <h2 class="h" id="cancel-title">Segur que la vols cancel·lar?</h2>
          <span class="sub" id="cancel-note">{cancelNote}</span>
          <div class="two">
            <button type="button" class="btn" onclick={keep} {@attach focusNow}> No, la vull </button>
            <button type="button" class="btn btn-danger" onclick={() => void cancel()}>Sí, cancel·la-la</button>
          </div>
        </div>
      {:else}
        <div class="cancel">
          <button type="button" class="btn btn-danger" onclick={() => (asking = true)} {@attach focusIfBack}>
            Cancel·lar la comanda
          </button>
          <span class="sub tiny">Pots cancel·lar-la fins que estigui llesta.</span>
        </div>
      {/if}
    {/if}

    {#if session.event !== undefined}
      <p class="sub tiny center">
        {session.event.notices.notAnInvoice}
        {#if session.event.seller !== undefined}{@const seller = session.event.seller}Ven: {seller.name}, NIF {seller.taxId},
          {seller.address}{seller.phone === undefined ? '' : `, ${seller.phone}`}.{/if}
      </p>
    {/if}
  {/if}
</main>

{#if celebrating}
  <Success
    title={paidNow ? 'Pagada!' : 'Comanda enviada!'}
    detail={paidNow && starts ? 'Ara la barra la prepara.' : undefined}
  />
{/if}

<style>
  .left-note {
    margin: -4px 4px 0;
  }

  .first-note {
    margin: 0 4px;
    font-weight: 800;
    text-wrap: pretty;
  }

  .back {
    padding: 0 16px 0 12px;
  }

  .small-title {
    font-size: 1.5rem;
  }

  .spacer {
    width: 44px;
  }

  .missing {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 24px 18px;
    text-align: center;
  }

  .missing h2 {
    font-size: 1.625rem;
    font-weight: 800;
  }

  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 18px 16px 20px;
    color: var(--text);
    text-align: center;
    transition: background 0.3s;
  }

  .tone-neutral {
    background: var(--surface);
    color: var(--text);
  }

  .number {
    font-size: 9.375rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    line-height: 0.9;
  }

  .struck {
    color: var(--text-2);
    text-decoration: line-through;
    text-decoration-thickness: 6px;
  }

  .name {
    font-size: 0.9375rem;
    font-weight: 800;
  }

  /* «Ara passem a cobrar-te» breaks between words, never at «cobrar-|te». */
  .headline {
    margin-top: 6px;
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.05;
    text-wrap: balance;
  }

  /* The bank's reference, while the payment is late: a manager finds it by this in the bank's panel. */
  .ref {
    color: var(--text-2);
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .detail {
    color: var(--text-2);
    font-size: 0.9375rem;
    font-weight: 700;
    line-height: 1.4;
    text-wrap: balance;
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .btn-row.on {
    background: var(--ok-bg);
  }

  /* "T'avisarem": done, so not a control any more, but not greyed out either. */
  .btn-row.on[aria-disabled='true'] {
    color: var(--text);
    cursor: default;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  .help {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 0;
    padding: 14px 16px 14px 36px;
    font-size: 0.9375rem;
  }

  .lines {
    padding: 4px 16px;
  }

  .lines-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 0 6px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-bottom: 2px dashed var(--line);
  }

  .removed {
    color: var(--text-2);
    text-decoration: line-through;
  }

  /* A part already in the customer's hands: quieter, so what's still coming stands out. */
  .brought .what .qty-name {
    color: var(--text-2);
  }

  .line-tag {
    align-self: flex-start;
    margin-top: 4px;
  }

  .part-note {
    margin-top: 4px;
    padding: 4px 12px;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
    color: var(--text);
    font-size: 0.875rem;
    font-weight: 800;
  }

  .brought-note {
    margin-top: 4px;
    padding: 4px 12px;
    border-radius: var(--radius-pill);
    background: var(--info-bg);
    color: var(--text);
    font-size: 0.875rem;
    font-weight: 800;
    text-wrap: balance;
    transition:
      box-shadow 0.3s,
      transform 0.3s;
  }

  /* Just switched: a ring that fades, so the change is seen. */
  .brought-note.fresh {
    box-shadow: 0 0 0 3px var(--primary);
    transform: scale(1.04);
  }

  @media (prefers-reduced-motion: reduce) {
    .brought-note {
      transition: none;
    }

    .brought-note.fresh {
      transform: none;
    }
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

  .qty-name .disp {
    font-weight: 700;
  }

  .line-total {
    font-size: 1rem;
    font-weight: 700;
  }

  .total-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0 4px;
  }

  .total-label {
    font-size: 1.125rem;
    font-weight: 700;
  }

  .total {
    font-size: 1.625rem;
    font-weight: 800;
  }

  .handover {
    display: block;
    padding-bottom: 12px;
  }

  .confirm {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    background: var(--bad-bg);
  }

  .two {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .two .btn {
    padding: 0 12px;
  }

  .cancel {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .pay-now {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .pay-note {
    margin: 0;
    padding: 10px 14px;
    border-radius: var(--radius-tile);
    color: var(--text);
    font-weight: 800;
  }

  .pay {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .later {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .later p {
    margin: 0;
    padding: 0 8px;
    text-align: center;
    text-wrap: balance;
  }

  /* Waiting for the approval in the bank's app: the phone rings, the clock counts down. */
  .bizum-wait {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 18px 16px;
    text-align: center;
  }

  .bizum-ring {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 84px;
    height: 84px;
    border-radius: 50%;
    background: var(--primary-soft);
    color: var(--primary);
    animation: ring 1.6s ease-in-out infinite;
  }

  .bizum-clock {
    margin: 0;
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
    text-align: left;
  }

  .not-arrived > .sub {
    margin: 0;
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

  .tiny {
    font-size: 0.75rem;
  }

  .center {
    margin: 0;
    text-align: center;
  }
</style>
