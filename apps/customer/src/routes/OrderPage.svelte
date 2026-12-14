<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale, slide } from 'svelte/transition';

  import { formatBizumPhone } from '@comandes/domain';

  import AgeMark from '../components/AgeMark.svelte';
  import Icon from '../components/Icon.svelte';
  import BizumPay from '../components/payment/BizumPay.svelte';
  import Payer from '../components/payment/Payer.svelte';
  import RedirectPay from '../components/payment/RedirectPay.svelte';
  import Steps from '../components/Steps.svelte';
  import Sticker from '../components/Sticker.svelte';
  import Success from '../components/Success.svelte';
  import { api, newIdempotencyKey } from '../lib/api/index.ts';
  import {
    CONFIRM_TIMEOUT_MS,
    forgetReturn,
    isBankProvider,
    onlineProvider,
    bankReference,
    paymentReturn,
    providerFallback,
    recallReturn,
    rememberReturn,
    returnIsFor,
    type ReturnRecord,
    type ReturnState,
    returnState,
    viewWithReturn,
    withoutReturn,
  } from '../lib/bank-page.ts';
  import {
    type BizumNext,
    bizumHere,
    bizumNext,
    bizumRefusal,
    type BizumState,
    bizumState,
    clock,
    latestRequest,
    rememberedPhone,
    secondsLeft,
    viewWithBizum,
  } from '../lib/bizum.ts';
  import { customer } from '../lib/customer.svelte.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { audioUnlocked, chime, haptics, keepScreenOn, unlockAudio } from '../lib/feedback.ts';
  import { eur } from '../lib/format.ts';
  import { lineIllustrationUrl } from '../lib/illustration.ts';
  import {
    lineDetail,
    lineProgress,
    lineProgressTag,
    lineTitle,
    onItsWayCount,
    orderView,
    readyCount,
  } from '../lib/orders.ts';
  import { isStandalone, pushSupport, subscribeToPush } from '../lib/push.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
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
   * «Confirmant el pagament…» count from the return.
   */
  function takeReturn(): ReturnRecord | undefined {
    const back = paymentReturn(router.search);
    if (back !== undefined) {
      history.replaceState(history.state, '', withoutReturn(location.href));
      if (returnIsFor(back, orderId)) rememberReturn(orderId, { outcome: back.outcome, at: Date.now() });
    }
    return recallReturn(orderId);
  }
  let record = $state(takeReturn());
  let now = $state(Date.now());
  /** Paid with Stripe's form here: the page has celebrated, and waits for the stream to say so. */
  let paidHere = $state(false);
  const back = $derived(order === undefined || paidHere ? undefined : returnState(record, order, now));

  /**
   * A Bizum request in the customer's bank app (docs/plan-bizum-rtp.md): the page counts down Bizum's 4 minutes while
   * it waits, and the stream says when it's paid or failed.
   */
  let tick = $state(Date.now());
  const bizum = $derived(order === undefined || paidHere ? undefined : bizumState(order, tick));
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

  // The stream says when the order is paid, but not when the request is rejected in the bank's app or lapses: while
  // it waits, the page asks every few seconds, and at once when it's shown again (back from the bank's app).
  $effect(() => {
    if (bizum !== 'waiting' && bizum !== 'lapsed') return;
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

  const view = $derived(order === undefined ? undefined : viewWithBizum(viewWithReturn(orderView(order), back), bizum));

  // After 60 s without the payment: «Encara no ens ha arribat».
  $effect(() => {
    const at = record?.outcome === 'ok' ? record.at : undefined;
    if (at === undefined) return;
    const timer = setTimeout(
      () => {
        now = Date.now();
      },
      Math.max(0, at + CONFIRM_TIMEOUT_MS - Date.now()),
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

  // Another try: on the bank's page while the event has `redsys` or `paycomet`, else with Stripe's form here.
  let fellBack = $state(false);
  const provider = $derived(onlineProvider(session.event, fellBack));
  const bizumFirst = $derived(provider === 'redsys' && bizumHere(session.event, fellBack));

  /** Bizum again for this order: another number, or the same once more. */
  async function retryBizum(phone: string): Promise<BizumNext | undefined> {
    const eventId = session.event?.id;
    const token = customer.token;
    if (eventId === undefined || token === undefined) return undefined;
    try {
      const next = bizumNext(await api.bizumRequest(eventId, orderId, phone, newIdempotencyKey(), token));
      if (next.kind === 'wait') refreshOrder();
      return next;
    } catch (error) {
      const refusal = bizumRefusal(error);
      if (refusal !== undefined) return refusal;
      const fallback = providerFallback(error);
      if (fallback === undefined) {
        haptics.error();
        toast(errorMessage(error, undefined, 'payment'), 'error');
        return undefined;
      }
      fellBack = true;
      if (fallback.reason === 'switched') void session.refresh();
      haptics.warning();
      announce('Paga aquí mateix');
      return undefined;
    }
  }
  let payer: { pay: () => Promise<void> } | undefined = $state();
  let paying = $state(false);
  const stripeKey = newIdempotencyKey();

  /** «Tornar-ho a provar»: a new try on the bank's page, with a new key each time. */
  async function retryRedirect(): Promise<string | undefined> {
    const eventId = session.event?.id;
    const token = customer.token;
    if (eventId === undefined || token === undefined) return undefined;
    try {
      return (await api.paymentRedirect(eventId, orderId, newIdempotencyKey(), token)).url;
    } catch (error) {
      const fallback = providerFallback(error);
      if (fallback === undefined) {
        haptics.error();
        toast(errorMessage(error, undefined, 'payment'), 'error');
        return undefined;
      }
      // Nothing was created: this order pays with Stripe's form, here.
      fellBack = true;
      if (fallback.reason === 'switched') void session.refresh();
      haptics.warning();
      announce('Paga aquí mateix');
      return undefined;
    }
  }

  /** Stripe for this order (`POST …/online-payment`): one key for the page, so a retry reuses its PaymentIntent. */
  async function stripeIntent(): Promise<string | undefined> {
    const eventId = session.event?.id;
    const token = customer.token;
    if (eventId === undefined || token === undefined) return undefined;
    try {
      return (await api.onlinePayment(eventId, orderId, stripeKey, token)).clientSecret;
    } catch (error) {
      haptics.error();
      toast(errorMessage(error, undefined, 'payment'), 'error');
      return undefined;
    }
  }

  function stripePaid(): void {
    forgetReturn(orderId);
    record = undefined;
    paidHere = true;
    paidNow = true;
    celebrating = true;
    haptics.success();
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
            <BizumPay amountCents={order.money.balanceCents} label="Tornar a enviar" start={retryBizum} />
            <RedirectPay
              bank="redsys"
              variant="secondary"
              label="Pagar amb targeta"
              how="A la pàgina segura del Banc Sabadell."
              amountCents={order.money.balanceCents}
              start={retryRedirect}
            />
          </div>
        {/if}
      </section>
    {/if}

    {#if (back === 'failed' || bizum === 'lapsed') && order.money.balanceCents > 0}
      <section class="retry" aria-label="Pagar la comanda" transition:slide={{ duration: reduced ? 0 : 220 }}>
        {#if bizumFirst}
          <div class="card bizum-again">
            <BizumPay amountCents={order.money.balanceCents} label="Tornar-ho a provar" start={retryBizum} />
          </div>
          <RedirectPay
            bank="redsys"
            variant="secondary"
            label="Pagar amb targeta"
            how="A la pàgina segura del Banc Sabadell."
            amountCents={order.money.balanceCents}
            start={retryRedirect}
          />
        {:else if isBankProvider(provider)}
          <RedirectPay
            bank={provider}
            amountCents={order.money.balanceCents}
            label="Tornar-ho a provar"
            start={retryRedirect}
          />
        {:else if provider === 'stripe' && session.event?.stripe !== undefined}
          <p class="fallback" in:fade={{ duration: reduced ? 0 : 180 }}>
            <Icon name="card" size={20} stroke={2.4} /> Paga aquí mateix.
          </p>
          <Payer
            bind:this={payer}
            publishableKey={session.event.stripe.publishableKey}
            captureMethod={session.event.stripe.captureMethod}
            paymentMethodConfiguration={session.event.stripe.paymentMethodConfiguration}
            amountCents={order.money.balanceCents}
            disabled={paying}
            createIntent={stripeIntent}
            returnUrl={() => location.href}
            onPaid={stripePaid}
            onError={(message: string) => {
              haptics.error();
              toast(message, 'error');
            }}
            onBusy={(value: boolean) => (paying = value)}
            sellerName={session.event.seller?.name ?? session.event.name}
          />
          <button type="button" class="btn btn-primary pay" aria-disabled={paying} onclick={() => void payer?.pay()}>
            {paying ? 'Pagant…' : `Pagar ${eur(order.money.balanceCents)}`}
          </button>
        {:else}
          <p class="card none">Ara no es pot pagar amb el mòbil.</p>
        {/if}
      </section>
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
  <Success title={paidNow ? 'Pagada!' : 'Comanda enviada!'} detail={paidNow ? 'Ara la barra la prepara.' : undefined} />
{/if}

<style>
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

  .headline {
    margin-top: 6px;
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.05;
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

  .retry {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .bizum-again {
    padding: 16px;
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
    padding: 16px;
    font-weight: 700;
  }

  .tiny {
    font-size: 0.75rem;
  }

  .center {
    margin: 0;
    text-align: center;
  }
</style>
