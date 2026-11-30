<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  import { announcer, layers, type ToastTone, toasts } from '../lib/toasts.svelte.ts';

  interface Props {
    /** `sheet` inside an open sheet's dialog; the page's own instance steps aside while a sheet is open. */
    layer?: 'page' | 'sheet';
  }

  const { layer = 'page' }: Props = $props();
  const active = $derived(layer === 'sheet' || layers.sheets === 0);

  // Two live regions that are always there (a region added together with its text is often not read): errors
  // interrupt, the rest wait their turn.
  const regions: { role: 'status' | 'alert'; tones: readonly ToastTone[] }[] = [
    { role: 'status', tones: ['neutral', 'success'] },
    { role: 'alert', tones: ['error'] },
  ];
</script>

{#if active}
  <div class="toasts">
    {#each regions as region (region.role)}
      <div class="region" role={region.role}>
        {#each toasts.list.filter((item) => region.tones.includes(item.tone)) as item (item.id)}
          <div
            class="toast"
            class:error={item.tone === 'error'}
            class:success={item.tone === 'success'}
            transition:fly={{ y: 24, duration: prefersReducedMotion.current ? 0 : 220 }}
          >
            {item.message}
          </div>
        {/each}
      </div>
    {/each}
  </div>
  <div class="visually-hidden" role="status">{announcer.message}</div>
{/if}

<style>
  .toasts {
    position: fixed;
    right: 0;
    bottom: calc(96px + env(safe-area-inset-bottom));
    left: 0;
    z-index: 50;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 var(--gutter);
    pointer-events: none;
  }

  .region {
    display: flex;
    justify-content: center;
    width: 100%;
  }

  .toast {
    width: 100%;
    max-width: calc(var(--page-max) - 2 * var(--gutter));
    padding: 14px 18px;
    border-radius: var(--radius-tile);
    background: var(--text);
    box-shadow: var(--shadow);
    color: var(--bg);
    font-size: 0.9375rem;
    font-weight: 800;
    line-height: 1.3;
  }

  .error {
    background: var(--bad-text);
    color: var(--surface);
  }

  .success {
    background: var(--ok-strong);
    color: var(--on-ok-strong);
  }
</style>
