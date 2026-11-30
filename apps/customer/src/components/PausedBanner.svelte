<script lang="ts">
  import Icon from './Icon.svelte';

  interface Props {
    message?: string | undefined;
    detail?: string;
    compact?: boolean;
  }

  const {
    message,
    detail = "Pots mirar el menú, però ara mateix no s'accepten comandes.",
    compact = false,
  }: Props = $props();
</script>

<div role="status" class="warn" class:compact>
  {#if compact}
    <Icon name="pause" size={20} stroke={2.8} />
  {:else}
    <span class="warn-ico"><Icon name="pause" size={18} stroke={2.8} /></span>
  {/if}
  <span class="text">
    <span class="title">{message ?? 'La barra està plena, torna-ho a provar en uns minuts'}</span>
    {#if !compact}<span class="detail">{detail}</span>{/if}
  </span>
</div>

<style>
  .text {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .title {
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.25;
  }

  .detail {
    font-size: 0.8125rem;
    font-weight: 700;
    line-height: 1.38;
  }

  .compact {
    align-items: center;
    padding: 10px 14px;
  }

  .compact .title {
    font-size: 0.875rem;
  }
</style>
