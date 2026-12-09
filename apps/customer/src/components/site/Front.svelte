<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  import { api, ApiProblem, type EventSummary, type Organization } from '../../lib/api/index.ts';
  import { clock } from '../../lib/format.ts';
  import { paths } from '../../lib/routes.ts';
  import Icon from '../Icon.svelte';
  import OrganizationFacts from '../legal/OrganizationFacts.svelte';

  /**
   * The front page's body, for someone who opens the site with no table QR (a bank's reviewer, say): the events to
   * order at (`GET /v1/events/upcoming`), who sells with their tax details (`GET /v1/organization`, never written here),
   * what's sold, that nothing is shipped, and the way to the sale terms. Loaded apart: it isn't on the order path.
   */

  type Loaded<T> =
    { readonly status: 'loading' } | { readonly status: 'error' } | { readonly status: 'ready'; readonly value: T };

  let events = $state<Loaded<readonly EventSummary[]>>({ status: 'loading' });
  let seller = $state<Loaded<Organization | undefined>>({ status: 'loading' });

  function loadEvents(): void {
    events = { status: 'loading' };
    api.upcomingEvents().then(
      (result) => {
        events = { status: 'ready', value: result.events };
      },
      () => {
        events = { status: 'error' };
      },
    );
  }

  function loadSeller(): void {
    seller = { status: 'loading' };
    api.organization().then(
      (organization) => {
        seller = { status: 'ready', value: organization };
      },
      (error: unknown) => {
        // `notFound` is an answer: the association isn't filled in yet. Anything else may work on a retry.
        seller =
          error instanceof ApiProblem && error.code === 'notFound'
            ? { status: 'ready', value: undefined }
            : { status: 'error' };
      },
    );
  }

  loadEvents();
  loadSeller();

  const day = new Intl.DateTimeFormat('ca-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Madrid',
  });

  /** «diumenge, 27 de desembre · 20:00», in the venue's time zone. */
  const when = (iso: string) => `${day.format(new Date(iso))} · ${clock(iso)}`;

  const duration = $derived(prefersReducedMotion.current ? 0 : 220);
</script>

{#snippet retry(message: string, again: () => void)}
  <div class="note retry" role="alert">
    <p>{message}</p>
    <button type="button" class="chip chip-soft" onclick={again}>Tornar-ho a provar</button>
  </div>
{/snippet}

<section class="events" aria-labelledby="events-title" aria-busy={events.status === 'loading'}>
  <h2 id="events-title">Esdeveniments</h2>
  {#if events.status === 'loading'}
    <p class="sub" role="status">Carregant…</p>
  {:else if events.status === 'error'}
    {@render retry("No s'han pogut carregar.", loadEvents)}
  {:else}
    {#each events.value as event, index (event.id)}
      <a
        class="card event"
        href={paths.home(event.slug)}
        in:fly={{ y: 12, duration, delay: prefersReducedMotion.current ? 0 : index * 60 }}
      >
        <span class="stack">
          <!-- Only an open event that isn't paused takes orders: the same as its home page says. -->
          {#if event.status !== 'open'}
            <span class="pill tone-info">Aviat</span>
          {:else if event.customerOrdering.paused}
            <span class="pill tone-warn"><Icon name="pause" size={14} stroke={2.8} />Comandes en pausa</span>
          {:else}
            <span class="pill tone-ok"><span class="dot"></span>Comandes obertes</span>
          {/if}
          <strong class="disp name">{event.name}</strong>
          {#if event.startsAt !== undefined}<span class="sub when">{when(event.startsAt)}</span>{/if}
        </span>
        <span class="go">Menú <Icon name="forward" size={18} /></span>
      </a>
    {:else}
      <p class="sub">Ara no n'hi ha cap a la vista. Torna-hi aviat.</p>
    {/each}
  {/if}
</section>

<section class="card seller" aria-labelledby="seller-title">
  <h2 id="seller-title" class="h">Qui ven</h2>
  {#if seller.status === 'loading'}
    <p class="sub" role="status">Carregant les dades de l'associació…</p>
  {:else if seller.status === 'error'}
    {@render retry("No s'han pogut carregar les dades de l'associació.", loadSeller)}
  {:else if seller.value === undefined}
    <p class="note">Les dades de l'associació encara no hi són. Torna-hi aviat.</p>
  {:else}
    <OrganizationFacts organization={seller.value} />
  {/if}
  <p>Venem begudes, menjar i altres productes per gaudir-ne allà mateix, a l'esdeveniment. Els preus inclouen l'IVA.</p>
  <p>No enviem res a domicili: la comanda la recculls a la barra o te la portem a la taula.</p>
  <a class="terms" href={paths.site('condicions')}>
    Condicions de venda i devolucions
    <Icon name="forward" size={18} />
  </a>
</section>

<style>
  .events {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  h2:not(.h) {
    font-size: 1.375rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .event {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 88px;
    padding: 14px 12px 14px 16px;
    color: var(--text);
    text-decoration: none;
    transition: transform 0.15s var(--ease-spring);
  }

  .event:active {
    transform: scale(0.98);
  }

  .stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    min-width: 0;
  }

  .name {
    font-size: 1.375rem;
    font-weight: 800;
    line-height: 1.15;
    overflow-wrap: anywhere;
  }

  .when::first-letter {
    text-transform: uppercase;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok-strong);
  }

  .go {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: 4px;
    min-height: var(--touch-target);
    padding: 0 12px 0 16px;
    border-radius: var(--radius-pill);
    background: var(--primary);
    color: var(--on-primary);
    font-weight: 800;
  }

  .seller {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 18px 18px 8px;
  }

  .seller p {
    margin: 0;
  }

  .note {
    padding: 12px 14px;
    border-radius: var(--radius-tile);
    background: var(--info-bg);
    color: var(--info-text);
    font-weight: 700;
  }

  .retry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .retry p {
    margin: 0;
  }

  .terms {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--touch-target);
  }

  @media (prefers-reduced-motion: reduce) {
    .event {
      transition: none;
    }
  }
</style>
