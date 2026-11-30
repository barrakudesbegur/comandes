<script lang="ts">
  import type { Category } from '../lib/api/index.ts';
  import { categoryTone, toneVar } from '../lib/tone.ts';
  import Icon from './Icon.svelte';

  /** The token icon of a category, on its pastel disc. Categories without one get a drawn fallback. */
  interface Props {
    category: Category;
  }

  const { category }: Props = $props();
  const tone = $derived(categoryTone(category));
</script>

<span class="disc" style:background={toneVar(tone)}>
  {#if category.icon !== undefined}
    <img class="ico" src={category.icon.url} alt="" width="21" height="21" />
  {:else}
    <Icon name={tone === 'food' ? 'food' : tone === 'card' ? 'grid' : 'mug'} size={21} stroke={2} />
  {/if}
</span>

<style>
  .disc {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    color: var(--text);
  }

  .ico {
    display: block;
    width: 21px;
    height: 21px;
    filter: var(--icon-filter);
  }
</style>
