<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, slide } from 'svelte/transition';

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
  import { lineDetail, orderView } from '../lib/orders.ts';
  import { isStandalone, pushSupport, subscribeToPush } from '../lib/push.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { readItem, writeItem } from '../lib/storage.ts';
  import { toast } from '../lib/toasts.svelte.ts';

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

  // When it's ready (or on its way), it sounds and buzzes.
  let lastStatus: string | undefined;
  $effect(() => {
    const status = order === undefined ? undefined : `${order.status}${order.taken === undefined ? '' : ':taken'}`;
    untrack(() => {
      if (lastStatus !== undefined && status !== lastStatus && (status === 'ready' || status === 'ready:taken')) {
        if (sound) chime();
        haptics.success();
      }
      lastStatus = status;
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

  // "Cancel·lar": optimistic, with a confirmation first.
  let asking = $state(false);
  async function cancel(): Promise<void> {
    if (order === undefined) return;
    asking = false;
    haptics.tick();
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
    <h1 class="topbar-title small-title">La teva comanda</h1>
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
    <section class="card hero tone-{view.tone}" aria-live="polite">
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
    </section>

    {#if order.status !== 'cancelled' && order.status !== 'expired' && order.status !== 'awaitingPayment'}
      <Steps steps={view.steps} progress={view.progress} />
    {/if}

    {#if view.live}
      <div class="controls" transition:slide={{ duration: reduced ? 0 : 200 }}>
        <button
          type="button"
          class="btn btn-row"
          class:on={sound}
          aria-pressed={sound}
          onclick={() => void toggleSound()}
        >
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
            aria-pressed={notify}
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
              <li>Obre comandes des de la pantalla d'inici i toca <strong>Avisa'm</strong>.</li>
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
        <div class="line" class:removed={line.removed !== undefined}>
          <Sticker src={lineIllustrationUrl(line)} size={44} />
          <div class="what">
            <span class="qty-name">
              {line.quantity} ×
              <span class="disp">{line.kind === 'menuEntry' ? line.productName : line.description}</span>
            </span>
            {#if lineDetail(line) !== ''}<span class="sub">{lineDetail(line)}</span>{/if}
          </div>
          <span class="disp line-total">{eur(line.totalCents)}</span>
        </div>
      {/each}
      <div class="total-row">
        <span class="disp total-label">Total</span>
        <span class="disp total">{eur(order.money.itemsCents - order.money.giveAwayCents)}</span>
      </div>
      <span class="sub handover">{view.handoverLine}</span>
    </section>

    {#if view.canCancel}
      {#if asking}
        <div
          class="card confirm"
          role="alertdialog"
          aria-label="Cancel·lar la comanda"
          transition:slide={{ duration: reduced ? 0 : 180 }}
        >
          <h2 class="h">Segur que la vols cancel·lar?</h2>
          <span class="sub">{cancelNote}</span>
          <div class="two">
            <button type="button" class="btn" onclick={() => (asking = false)}>No, la vull</button>
            <button type="button" class="btn btn-danger" onclick={() => void cancel()}>Sí, cancel·la-la</button>
          </div>
        </div>
      {:else}
        <div class="cancel">
          <button type="button" class="btn btn-danger" onclick={() => (asking = true)}>Cancel·lar la comanda</button>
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
    font-size: 24px;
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
    font-size: 26px;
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
    font-size: 150px;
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
    font-size: 15px;
    font-weight: 800;
  }

  .headline {
    margin-top: 6px;
    font-size: 30px;
    font-weight: 800;
    line-height: 1.05;
  }

  .detail {
    color: var(--text-2);
    font-size: 15px;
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
    font-size: 15px;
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
    opacity: 0.5;
    text-decoration: line-through;
  }

  .what {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .qty-name {
    font-size: 16px;
    font-weight: 800;
  }

  .qty-name .disp {
    font-weight: 700;
  }

  .line-total {
    font-size: 16px;
    font-weight: 700;
  }

  .total-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0 4px;
  }

  .total-label {
    font-size: 18px;
    font-weight: 700;
  }

  .total {
    font-size: 26px;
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
    font-size: 12px;
  }

  .center {
    margin: 0;
    text-align: center;
  }
</style>
