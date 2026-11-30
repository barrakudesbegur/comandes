<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, scale } from 'svelte/transition';

  import { announce } from '../lib/toasts.svelte.ts';
  import Icon from './Icon.svelte';

  /** The moment after paying: a check that springs in with a burst of confetti, then gets out of the way. */
  interface Props {
    title: string;
    detail?: string | undefined;
  }

  const { title, detail }: Props = $props();
  const reduced = $derived(prefersReducedMotion.current);
  // An overlay added with its text isn't read reliably as a live region: the page's announcer says it instead.
  $effect(() => {
    announce(detail === undefined ? title : `${title} ${detail}`);
  });
  const bits = ['drink', 'beer', 'mix', 'food', 'card', 'drink', 'beer', 'mix', 'food', 'card', 'mix', 'beer'];
</script>

<div class="success" aria-hidden="true" transition:fade|global={{ duration: reduced ? 0 : 200 }}>
  <div class="burst" aria-hidden="true">
    {#each bits as tone, i (i)}
      <span class="bit" style:--a="{(360 / bits.length) * i}deg" style:background="var(--cat-{tone})"></span>
    {/each}
  </div>
  <span class="check" in:scale|global={{ start: 0.3, duration: reduced ? 0 : 420, easing: backOut }}>
    <Icon name="check" size={64} stroke={3.4} />
  </span>
  <span class="title disp">{title}</span>
  {#if detail !== undefined}<span class="sub">{detail}</span>{/if}
</div>

<style>
  .success {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    background: color-mix(in srgb, var(--bg) 92%, transparent);
    text-align: center;
  }

  .check {
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 128px;
    height: 128px;
    border-radius: 50%;
    background: var(--ok-strong);
    box-shadow: var(--shadow);
    color: var(--on-ok-strong);
  }

  .title {
    font-size: 2rem;
    font-weight: 800;
  }

  .burst {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 0;
    height: 0;
    translate: 0 -40px;
  }

  .bit {
    position: absolute;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    box-shadow: var(--shadow-sm);
    opacity: 0;
    animation: fly 0.9s cubic-bezier(0.15, 0.7, 0.3, 1) 0.12s forwards;
  }

  .bit:nth-child(odd) {
    width: 10px;
    height: 18px;
    border-radius: 6px;
  }

  @keyframes fly {
    0% {
      opacity: 1;
      transform: rotate(var(--a)) translateY(0) scale(0.4);
    }

    70% {
      opacity: 1;
    }

    100% {
      opacity: 0;
      transform: rotate(var(--a)) translateY(-150px) scale(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .bit {
      display: none;
    }
  }
</style>
