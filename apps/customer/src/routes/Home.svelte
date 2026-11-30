<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  import Icon from '../components/Icon.svelte';
  import PausedBanner from '../components/PausedBanner.svelte';
  import Sticker from '../components/Sticker.svelte';
  import TableSheet from '../components/TableSheet.svelte';
  import { customer } from '../lib/customer.svelte.ts';
  import { session } from '../lib/event.svelte.ts';
  import { clock } from '../lib/format.ts';
  import { illustrationUrl } from '../lib/illustration.ts';
  import { isOpen, orderSummary, orderView } from '../lib/orders.ts';
  import { paths } from '../lib/routes.ts';

  const event = $derived(session.event);
  const slug = $derived(session.slug ?? '');
  const tableLabel = $derived(session.tableLabel(session.tableId));
  let tablesOpen = $state(false);

  const day = new Intl.DateTimeFormat('ca-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Madrid',
  });

  /** Three stickers from different categories, for the header. */
  const hero = $derived.by(() => {
    const seen: string[] = [];
    const picks: string[] = [];
    for (const entry of session.menu?.entries ?? []) {
      if (entry.illustration === undefined || seen.includes(entry.categoryId)) continue;
      seen.push(entry.categoryId);
      picks.push(illustrationUrl(entry));
      if (picks.length === 3) break;
    }
    return picks;
  });

  const closed = $derived(event?.status !== 'open');
  const paused = $derived(event?.status === 'open' && event.customerOrdering.paused);
</script>

<main class="page">
  <span
    class="bubble"
    aria-hidden="true"
    style="top:-50px;right:-86px;width:220px;height:220px;background:var(--primary-soft)"
  ></span>
  <span
    class="bubble"
    aria-hidden="true"
    style="top:150px;right:168px;width:14px;height:14px;background:var(--cat-card)"
  ></span>
  <span class="bubble" aria-hidden="true" style="top:56px;right:150px;width:9px;height:9px;background:var(--cat-drink)"
  ></span>

  <header class="hero">
    <span class="eyebrow">{event?.startsAt === undefined ? 'Barrakudes' : day.format(new Date(event.startsAt))}</span>
    <h1>{event?.name}</h1>
    <span class="stickers" aria-hidden="true">
      {#each hero as src, i (src)}
        <span class="sticker s{i}"><Sticker {src} size={[96, 76, 70][i] ?? 70} eager /></span>
      {/each}
    </span>
  </header>

  {#if closed}
    <div role="status" class="warn">
      <span class="warn-ico"><Icon name="pause" size={18} stroke={2.8} /></span>
      <span class="stack">
        <strong>{event?.status === 'draft' ? 'Encara no hem obert' : 'Ja hem tancat'}</strong>
        <span class="small">Ara no s'accepten comandes des del mòbil.</span>
      </span>
    </div>
  {:else if paused}
    <PausedBanner message={event?.customerOrdering.message} />
  {:else}
    <span class="pill tone-ok open-pill"><span class="dot"></span>Comandes obertes</span>
  {/if}

  <section class="card table" aria-label="La teva taula">
    <div class="table-row">
      <span class="table-chip disp">
        <Icon name="table" size={20} stroke={2.4} />
        {tableLabel === undefined ? 'Sense taula' : `Taula ${tableLabel}`}
      </span>
      <button type="button" class="chip chip-soft" onclick={() => (tablesOpen = true)}>
        {tableLabel === undefined ? 'Triar taula' : 'Canviar taula'}
      </button>
    </div>
    <span class="sub">
      {tableLabel === undefined
        ? "Si vols que t'ho portin, tria la teva taula. L'etiqueta és al QR."
        : "Recordada en aquest mòbil des del QR de la taula. Si demanes que t'ho portin, venim aquí."}
    </span>
  </section>

  <section class="age">
    <span class="age-badge disp" aria-hidden="true">+18</span>
    <span class="stack">
      <strong>{event?.notices.ageRestriction}</strong>
      <span class="sub">Quan te'l donem, et podem demanar el DNI.</span>
    </span>
  </section>

  <a class="btn btn-primary cta" href={paths.menu(slug)}>
    {closed || paused ? 'Veure el menú' : 'Veure el menú i demanar'}
    <span class="arrow-disc"><Icon name="forward" size={20} /></span>
  </a>

  <section class="mine" aria-labelledby="mine-title">
    <h2 id="mine-title">Les meves comandes</h2>
    {#each customer.outbox as entry (entry.key)}
      <div class="order sending">
        <span class="num disp">…</span>
        <span class="stack grow">
          <strong>Enviant…</strong>
          <span class="sub">Sense connexió. L'enviarem quan tornis a tenir cobertura.</span>
        </span>
      </div>
    {/each}
    {#each customer.list as order (order.id)}
      {@const view = orderView(order)}
      {#if isOpen(order)}
        <a
          class="card order"
          href={paths.order(slug, order.id)}
          aria-label="Comanda {order.number ?? ''}, {view.headline}, {view.payment.label}"
          in:fly={{ y: 12, duration: prefersReducedMotion.current ? 0 : 220 }}
        >
          <span class="num disp" style:view-transition-name="order-{order.id}">{order.number ?? '…'}</span>
          <span class="stack grow">
            <strong>{view.headline}</strong>
            <span class="sub">{orderSummary(order)}</span>
          </span>
          <span class="pill tone-{view.payment.tone}">{view.payment.label}</span>
        </a>
      {:else}
        <a class="order past" href={paths.order(slug, order.id)}>
          <span class="num disp muted">{order.number ?? '–'}</span>
          <span class="stack grow">
            <strong>{view.headline}{order.closedAt === undefined ? '' : ` · ${clock(order.closedAt)}`}</strong>
            <span class="sub">{orderSummary(order)}</span>
          </span>
          <span class="pill tone-{view.payment.tone}">{view.payment.label}</span>
        </a>
      {/if}
    {:else}
      {#if customer.outbox.length === 0}
        <p class="sub empty">Encara no n'has fet cap.</p>
      {/if}
    {/each}
    <span class="sub tiny">Només hi surten les que has fet des d'aquest mòbil.</span>
  </section>

  <nav aria-label="Informació legal" class="legal">
    <a href={paths.legal(slug, 'qui-ven')}>Qui ven</a>
    <a href={paths.legal(slug, 'privadesa')}>Privadesa</a>
    <a href={paths.legal(slug, 'galetes')}>Galetes</a>
  </nav>
</main>

{#if tablesOpen}
  <TableSheet onclose={() => (tablesOpen = false)} />
{/if}

<style>
  .hero {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
    min-height: 156px;
    padding-right: 128px;
  }

  .eyebrow::first-letter {
    text-transform: uppercase;
  }

  h1 {
    font-size: 2.75rem;
    font-weight: 800;
    letter-spacing: -0.015em;
    line-height: 0.98;
  }

  .stickers {
    position: absolute;
    top: -4px;
    right: -6px;
    width: 140px;
    height: 162px;
  }

  .sticker {
    position: absolute;
  }

  .s0 {
    top: 0;
    right: 10px;
    transform: rotate(9deg);
  }

  .s1 {
    top: 72px;
    left: 0;
    transform: rotate(-12deg);
  }

  .s2 {
    top: 88px;
    right: 0;
    transform: rotate(7deg);
  }

  @media (prefers-reduced-motion: no-preference) {
    .sticker {
      animation: pop 0.5s var(--ease-spring) both;
    }

    .s1 {
      animation-delay: 0.08s;
    }

    .s2 {
      animation-delay: 0.16s;
    }
  }

  @keyframes pop {
    from {
      opacity: 0;
      scale: 0.4;
    }
  }

  .open-pill {
    align-self: flex-start;
    gap: 8px;
    padding: 6px 14px 6px 10px;
    font-size: 0.875rem;
    line-height: 1.125rem;
  }

  .dot {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--ok-strong);
    box-shadow: 0 0 0 3px var(--surface);
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .stack strong {
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.25;
  }

  .small {
    font-size: 0.8125rem;
    font-weight: 700;
  }

  .table {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
  }

  .table-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .table-chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: var(--touch-target);
    padding: 0 18px 0 14px;
    border-radius: var(--radius-pill);
    background: var(--primary-soft);
    font-size: 1.125rem;
    font-weight: 700;
  }

  .age {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 14px 16px;
    border-radius: var(--radius-card);
    background: var(--cat-mix);
  }

  .age-badge {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow:
      inset 0 0 0 3px var(--bad-text),
      var(--shadow-sm);
    color: var(--bad-text);
    font-size: 1.25rem;
    font-weight: 800;
    transform: rotate(-6deg);
  }

  .cta {
    justify-content: space-between;
    min-height: 60px;
    padding: 0 10px 0 24px;
    font-size: 1.125rem;
  }

  .mine {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  h2 {
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .order {
    display: flex;
    align-items: center;
    gap: 14px;
    min-height: 76px;
    padding: 12px 16px;
    color: var(--text);
    font-weight: 600;
    text-decoration: none;
  }

  .past,
  .sending {
    min-height: 68px;
    border: 2px dashed var(--line);
    border-radius: var(--radius-card);
  }

  .num {
    min-width: 54px;
    font-size: 2.5rem;
    font-weight: 800;
    line-height: 1;
  }

  .past .num {
    font-size: 2.125rem;
  }

  .muted {
    color: var(--text-2);
  }

  .grow {
    flex: 1;
  }

  .empty {
    margin: 0;
  }

  .tiny {
    font-size: 0.75rem;
  }

  .legal {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px;
    font-size: 0.8125rem;
  }

  .legal a {
    display: flex;
    align-items: center;
    min-height: var(--touch-target);
    padding: 0 8px;
  }
</style>
