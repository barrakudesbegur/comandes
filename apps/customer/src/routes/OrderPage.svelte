<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale, slide } from 'svelte/transition';

  import AgeMark from '../components/AgeMark.svelte';
  import Icon from '../components/Icon.svelte';
  import Steps from '../components/Steps.svelte';
  import Sticker from '../components/Sticker.svelte';
  import Success from '../components/Success.svelte';
  import { api } from '../lib/api/index.ts';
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

  interface Props {
    orderId: string;
  }

  const { orderId }: Props = $props();
  const slug = $derived(session.slug ?? '');
  const order = $derived(customer.order(orderId));
  const view = $derived(order === undefined ? undefined : orderView(order));
  const reduced = $derived(prefersReducedMotion.current);

  // After paying (or placing), a moment of celebration, then the plain page.
  let celebrating = $state(router.search.has('pagat') || router.search.has('nova'));
  const paidNow = router.search.has('pagat');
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
        {#if session.event.seller !== undefined}Ven: {session.event.seller.name}, NIF {session.event.seller.taxId}.{/if}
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

  .tiny {
    font-size: 0.75rem;
  }

  .center {
    margin: 0;
    text-align: center;
  }
</style>
