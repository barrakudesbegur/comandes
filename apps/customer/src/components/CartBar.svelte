<script lang="ts">
  import { backOut } from 'svelte/easing';
  import { Spring, prefersReducedMotion } from 'svelte/motion';
  import { fly } from 'svelte/transition';

  import { eur, plural } from '../lib/format.ts';
  import Icon from './Icon.svelte';

  /** The floating "Veure la cistella" bar. It bumps on a spring each time something goes in. */
  interface Props {
    href: string;
    count: number;
    totalCents: number;
    bumps: number;
  }

  const { href, count, totalCents, bumps }: Props = $props();
  const size = new Spring(1, { stiffness: 0.25, damping: 0.35 });
  let seen = 0;

  $effect(() => {
    if (bumps === seen) return;
    seen = bumps;
    if (prefersReducedMotion.current) return;
    void size.set(1.07, { instant: true }).then(() => size.set(1));
  });
</script>

<div class="bar" transition:fly|global={{ y: 90, duration: prefersReducedMotion.current ? 0 : 280, easing: backOut }}>
  <a class="btn btn-primary" {href} style:scale={size.current}>
    <span class="left">
      <span class="title">Veure la cistella</span>
      <span class="count">{plural(count, 'producte', 'productes')}</span>
    </span>
    <span class="right">
      <span class="total disp">{eur(totalCents)}</span>
      <span class="arrow-disc"><Icon name="forward" size={20} /></span>
    </span>
  </a>
</div>

<style>
  .bar {
    position: fixed;
    right: 0;
    bottom: calc(16px + env(safe-area-inset-bottom));
    left: 0;
    z-index: 30;
    display: flex;
    justify-content: center;
    padding: 0 14px;
    pointer-events: none;
  }

  a {
    justify-content: space-between;
    width: 100%;
    max-width: calc(var(--page-max) - 28px);
    min-height: 62px;
    padding: 0 10px 0 22px;
    pointer-events: auto;
  }

  .left {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1px;
    text-align: left;
  }

  .title {
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.2;
  }

  .count {
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1.2;
  }

  .right {
    display: flex;
    align-items: center;
    gap: 12px;
  }

  .total {
    font-size: 1.375rem;
    font-weight: 800;
  }
</style>
