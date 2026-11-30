<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';

  import Icon from './Icon.svelte';

  /** "Sense connexió" while the phone is offline or the live updates can't get through (ADR 0007). */
  interface Props {
    reconnecting: boolean;
  }

  const { reconnecting }: Props = $props();
  let online = $state(navigator.onLine);

  $effect(() => {
    const update = () => {
      online = navigator.onLine;
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  });
</script>

<!-- The live region is always there, so the banner's text is read when it appears. -->
<div class="region" role="status">
  {#if !online || reconnecting}
    <div class="offline" transition:slide={{ duration: prefersReducedMotion.current ? 0 : 200 }}>
      <Icon name="offline" size={18} />
      {online ? 'Reconnectant…' : 'Sense connexió. Ho tornarem a provar.'}
    </div>
  {/if}
</div>

<style>
  .region {
    position: sticky;
    top: 0;
    z-index: 40;
  }

  .offline {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: calc(8px + env(safe-area-inset-top)) 16px 8px;
    background: var(--text);
    color: var(--bg);
    font-size: 0.875rem;
    font-weight: 800;
  }
</style>
