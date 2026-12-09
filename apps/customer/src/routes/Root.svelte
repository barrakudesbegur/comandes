<script lang="ts" module>
  let openedAtRoot = location.pathname === '/';

  /**
   * Whether this is the page the visit opened on, the first time it shows: only then does `/` send it on to the last
   * event. Going back to `/`, or following «Inici», shows the front page, or someone who tapped an event there could
   * never come back to it.
   */
  function visitOpensHere(): boolean {
    const opens = openedAtRoot;
    openedAtRoot = false;
    return opens;
  }
</script>

<script lang="ts">
  import Sticker from '../components/Sticker.svelte';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths, SITE_PAGE_TITLES, SITE_PAGES } from '../lib/routes.ts';
  import { lastEvent } from '../lib/storage.ts';

  // The bare domain (or a Home Screen app) goes back to the last event this phone opened.
  const last = visitOpensHere() ? lastEvent.get() : undefined;
  $effect(() => {
    if (last === undefined) return;
    queueMicrotask(() => {
      router.navigate(paths.home(last), { replace: true });
    });
  });
</script>

{#if last === undefined}
  <main class="page">
    <header class="intro">
      <Sticker src={PLACEHOLDER_ILLUSTRATION} size={112} eager />
      <h1>Comandes</h1>
      <p class="lead">Demana i paga des del mòbil als nostres esdeveniments, o escaneja el QR de la teva taula.</p>
    </header>

    <!-- What's sold and by whom: not on the order path, so loaded apart (scripts/size.ts). -->
    {#await import('../components/site/Front.svelte') then module}
      <module.default />
    {:catch}
      <div class="failed" role="alert">
        <p class="sub">No s'ha pogut carregar. Revisa la connexió i torna-ho a provar.</p>
        <button
          type="button"
          class="chip chip-soft"
          onclick={() => {
            location.reload();
          }}
        >
          Tornar-ho a provar
        </button>
      </div>
    {/await}

    <nav class="legal-nav" aria-label="Informació legal">
      {#each SITE_PAGES as page (page)}
        <a href={paths.site(page)}>{SITE_PAGE_TITLES[page]}</a>
      {/each}
    </nav>
  </main>
{/if}

<style>
  .intro {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding-top: 12px;
    text-align: center;
  }

  h1 {
    color: var(--primary);
    font-size: 2.75rem;
    font-weight: 800;
  }

  .lead {
    max-width: 22rem;
    margin: 0;
    color: var(--text-2);
    font-size: 1.0625rem;
    font-weight: 700;
  }

  .failed {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    text-align: center;
  }

  .failed p {
    margin: 0;
  }

  .legal-nav {
    margin-top: auto;
  }
</style>
