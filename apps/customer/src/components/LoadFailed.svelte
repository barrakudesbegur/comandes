<script lang="ts">
  import { PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import Sticker from './Sticker.svelte';

  /**
   * A page loaded on demand that didn't arrive: a dropped connection, or a tab still on a build a deploy replaced,
   * whose files are gone. Reloading asks for the page again, from the build deployed now.
   */
</script>

<main class="page center">
  <Sticker src={PLACEHOLDER_ILLUSTRATION} size={120} eager />
  <h1>No s'ha pogut carregar</h1>
  <p class="sub">Revisa la connexió i torna-ho a provar.</p>
  <button
    type="button"
    class="btn btn-primary"
    onclick={() => {
      location.reload();
    }}
  >
    Tornar-ho a provar
  </button>
</main>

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
</style>
