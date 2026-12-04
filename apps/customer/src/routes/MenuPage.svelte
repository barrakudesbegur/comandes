<script lang="ts">
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import AgeMark from '../components/AgeMark.svelte';
  import CartBar from '../components/CartBar.svelte';
  import CategoryIcon from '../components/CategoryIcon.svelte';
  import Icon from '../components/Icon.svelte';
  import PausedBanner from '../components/PausedBanner.svelte';
  import ProductCard from '../components/ProductCard.svelte';
  import ProductSheet from '../components/ProductSheet.svelte';
  import type { MenuEntry } from '../lib/api/index.ts';
  import { entryOnSale } from '../lib/availability.ts';
  import { cart } from '../lib/cart.svelte.ts';
  import { priceCart } from '../lib/cart.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { readItem, writeItem } from '../lib/storage.ts';
  import { toast } from '../lib/toasts.svelte.ts';

  const slug = $derived(session.slug ?? '');
  const categories = $derived([...(session.menu?.categories ?? [])].sort((a, b) => a.sortOrder - b.sortOrder));
  const entries = $derived(
    (session.menu?.entries ?? []).filter((entry) => entry.customerVisible).sort((a, b) => a.sortOrder - b.sortOrder),
  );
  const withEntries = $derived(
    categories.filter((category) => entries.some((entry) => entry.categoryId === category.id)),
  );

  let chosen = $state(readItem(`category:${session.slug ?? ''}`));
  const current = $derived(withEntries.find((category) => category.id === chosen) ?? withEntries[0]);
  const shown = $derived(entries.filter((entry) => entry.categoryId === current?.id));
  const anyAlcohol = $derived(shown.some((entry) => entry.alcohol));

  const sheetId = $derived(router.search.get('producte'));
  const sheetEntry = $derived(sheetId === null ? undefined : session.entry(sheetId));
  const priced = $derived(priceCart(cart.lines, (id) => session.entry(id), session.event?.defaultVatRate));
  const tableLabel = $derived(session.tableLabel(session.tableId));
  const paused = $derived(session.event?.status === 'open' && session.event.customerOrdering.paused);

  function pick(entry: MenuEntry): void {
    if (!entryOnSale(entry)) {
      haptics.warning();
      toast(entry.availability.kind === 'unavailable' ? `${entry.name}: ara no es ven` : `${entry.name}: s'ha esgotat`);
      return;
    }
    haptics.tick();
    router.navigate(`${paths.menu(slug)}?producte=${entry.id}`);
  }

  function choose(id: string): void {
    chosen = id;
    writeItem(`category:${slug}`, id);
    haptics.tick();
  }
</script>

<main class="page">
  <header class="topbar">
    <a class="chip back" href={paths.home(slug)} data-direction="back">
      <Icon name="back" size={18} />
      Inici
    </a>
    <h1 class="topbar-title">Menú</h1>
    <span class="pill table-pill">{tableLabel === undefined ? 'Sense taula' : `Taula ${tableLabel}`}</span>
  </header>

  {#if paused}
    <PausedBanner message={session.event?.customerOrdering.message} compact />
  {/if}

  <div class="cats" role="group" aria-label="Categories">
    {#each withEntries as category (category.id)}
      <button
        type="button"
        class="cchip"
        aria-pressed={category.id === current?.id}
        onclick={() => {
          choose(category.id);
        }}
      >
        <CategoryIcon {category} />
        {category.name}
      </button>
    {/each}
  </div>

  {#if anyAlcohol}
    <p class="note">
      Les marcades amb <AgeMark size="text" label="el senyal de majors d'edat" /> porten alcohol: no en venem a menors.
    </p>
  {/if}

  {#key current?.id}
    <div class="grid" in:fade={{ duration: prefersReducedMotion.current ? 0 : 160 }}>
      {#each shown as entry, i (entry.id)}
        <div animate:flip={{ duration: prefersReducedMotion.current ? 0 : 220 }}>
          <ProductCard {entry} category={session.categories.get(entry.categoryId)} eager={i < 4} onpick={pick} />
        </div>
      {/each}
    </div>
  {/key}
</main>

{#if priced.count > 0 && sheetEntry === undefined}
  <CartBar href={paths.cart(slug)} count={priced.count} totalCents={priced.totalCents} bumps={cart.bumps} />
{/if}

{#if sheetEntry !== undefined}
  {#key sheetEntry.id}
    <ProductSheet
      entry={sheetEntry}
      category={session.categories.get(sheetEntry.categoryId)}
      onclose={() => {
        router.back(paths.menu(slug));
      }}
    />
  {/key}
{/if}

<style>
  .page {
    padding-bottom: calc(112px + env(safe-area-inset-bottom));
  }

  .back {
    padding: 0 16px 0 12px;
  }

  .table-pill {
    padding: 6px 12px;
    background: var(--cat-beer);
    color: var(--text);
    font-size: 0.875rem;
    line-height: 1.125rem;
  }

  .cats {
    display: flex;
    gap: 9px;
    margin: 0 calc(-1 * var(--gutter));
    /* Room for the focus ring, which the scroller would clip. */
    padding: 8px var(--gutter);
    overflow-x: auto;
    scrollbar-width: none;
  }

  .cats::-webkit-scrollbar {
    display: none;
  }

  .cchip {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    min-height: 46px;
    padding: 0 18px 0 7px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    color: var(--text);
    font-family: var(--font-display);
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
  }

  .cchip[aria-pressed='true'] {
    background: var(--primary);
    box-shadow: var(--shadow);
    color: var(--on-primary);
  }

  .note {
    margin: -10px 2px 0;
    color: var(--text-2);
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1.5;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }

  /* The flip wrapper stretches to the row's height, and the card fills it, so a row's cards line up. */
  .grid > div {
    display: flex;
  }
</style>
