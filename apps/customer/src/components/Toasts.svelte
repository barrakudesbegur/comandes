<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  import { toasts } from '../lib/toasts.svelte.ts';
</script>

<div class="toasts" role="status" aria-live="polite">
  {#each toasts.list as item (item.id)}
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

<style>
  .toasts {
    position: fixed;
    right: 0;
    bottom: calc(96px + env(safe-area-inset-bottom));
    left: 0;
    z-index: 50;
    display: flex;
    justify-content: center;
    padding: 0 var(--gutter);
    pointer-events: none;
  }

  .toast {
    width: 100%;
    max-width: calc(var(--page-max) - 2 * var(--gutter));
    padding: 14px 18px;
    border-radius: var(--radius-tile);
    background: var(--text);
    box-shadow: var(--shadow);
    color: var(--bg);
    font-size: 15px;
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
