<script lang="ts">
  import Sticker from '../components/Sticker.svelte';
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { paths } from '../lib/routes.ts';
  import { lastEvent } from '../lib/storage.ts';

  interface Props {
    message?: string;
  }

  const { message = 'Aquesta pàgina no existeix.' }: Props = $props();
  const last = lastEvent.get();
</script>

<main class="page center">
  <Sticker src={PLACEHOLDER_ILLUSTRATION} size={120} eager />
  <h1>Ui!</h1>
  <p class="sub">{message}</p>
  {#if last !== undefined}
    <a class="btn btn-primary" href={paths.home(last)}>Tornar a l'inici</a>
  {:else}
    <p class="sub">Escaneja el QR de la teva taula per demanar.</p>
  {/if}
</main>

<style>
  .center {
    align-items: center;
    justify-content: center;
    text-align: center;
  }

  h1 {
    font-size: 2.75rem;
    font-weight: 800;
  }
</style>
