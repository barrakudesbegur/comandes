<script lang="ts">
  import type { Snippet } from 'svelte';

  import PageShown from '../components/PageShown.svelte';
  import Sticker from '../components/Sticker.svelte';
  import { session } from '../lib/event.svelte.ts';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import NotFound from './NotFound.svelte';

  /** Shows the page once the event is loaded, and says so while it loads, if it doesn't exist, or if it failed. */
  interface Props {
    children: Snippet;
  }

  const { children }: Props = $props();
</script>

{#if session.status === 'ready' && session.event !== undefined}
  {@render children()}
  <PageShown />
{:else if session.status === 'notFound'}
  <NotFound message="Aquest esdeveniment no existeix, o ja s'ha acabat." />
{:else if session.status === 'error'}
  <main class="page center">
    <Sticker src={PLACEHOLDER_ILLUSTRATION} size={120} eager />
    <h1>No s'ha pogut carregar</h1>
    <p class="sub">Torna-ho a provar d'aquí a un moment.</p>
    <button
      type="button"
      class="btn btn-primary"
      onclick={() => {
        session.retry();
      }}
    >
      Tornar-ho a provar
    </button>
  </main>
{:else}
  <main class="page center" aria-busy="true">
    <span class="bounce"><Sticker src={PLACEHOLDER_ILLUSTRATION} size={120} eager /></span>
    <p class="sub" role="status">Carregant el menú…</p>
  </main>
{/if}

<style>
  .center {
    align-items: center;
    justify-content: center;
    text-align: center;
  }

  h1 {
    font-size: 1.875rem;
    font-weight: 800;
  }

  .bounce {
    animation: bounce 0.9s var(--ease-spring) infinite alternate;
  }

  @keyframes bounce {
    from {
      transform: translateY(0) rotate(-4deg);
    }

    to {
      transform: translateY(-14px) rotate(4deg);
    }
  }
</style>
