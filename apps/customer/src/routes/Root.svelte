<script lang="ts">
  import Sticker from '../components/Sticker.svelte';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { lastEvent } from '../lib/storage.ts';

  // The bare domain (or a Home Screen app) goes back to the last event this phone opened.
  const last = lastEvent.get();
  $effect(() => {
    if (last === undefined) return;
    queueMicrotask(() => {
      router.navigate(paths.home(last), { replace: true });
    });
  });
</script>

{#if last === undefined}
  <main class="page center">
    <Sticker src={PLACEHOLDER_ILLUSTRATION} size={140} eager />
    <h1>Comandes</h1>
    <p class="lead">Escaneja el QR de la teva taula per veure el menú i demanar des del mòbil.</p>
    <nav class="legal-nav" aria-label="Informació legal">
      <a href={paths.site('privadesa')}>Privadesa</a>
      <a href={paths.site('avis-legal')}>Avís legal</a>
      <a href={paths.site('galetes')}>Galetes</a>
    </nav>
  </main>
{/if}

<style>
  .center {
    align-items: center;
    justify-content: center;
    text-align: center;
  }

  h1 {
    color: var(--primary);
    font-size: 2.75rem;
    font-weight: 800;
  }

  .lead {
    max-width: 20rem;
    margin: 0;
    color: var(--text-2);
    font-size: 1.0625rem;
    font-weight: 700;
  }
</style>
