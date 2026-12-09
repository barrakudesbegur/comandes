<script lang="ts">
  import { router } from '../lib/router.svelte.ts';

  /**
   * Put where a page appears after its page change has run: a page loaded on demand, or an event's page once the event
   * has loaded. If the change couldn't move focus to a heading then, it moves now (lib/router.svelte.ts).
   */
  $effect(() => {
    router.pageShown();
  });
</script>
