<script lang="ts">
  import type { Step } from '../lib/orders.ts';
  import Icon from './Icon.svelte';

  /** The order's progress: Rebuda → Llesta → (De camí) → Lliurada, with a track that fills as it moves. */
  interface Props {
    steps: readonly Step[];
    progress: number;
  }

  const { steps, progress }: Props = $props();
</script>

<ol class="steps" aria-label="Estat de la comanda" style:--n={steps.length}>
  <span class="track" aria-hidden="true"><span class="fill" style:width="{Math.round(progress * 100)}%"></span></span>
  {#each steps as step, i (step.label)}
    <li aria-current={step.state === 'current' ? 'step' : undefined}>
      <span class="dot {step.state}" aria-hidden="true">
        {#if step.state === 'done'}<Icon name="check" size={18} stroke={3.2} />{:else}{i + 1}{/if}
      </span>
      <span class="label" class:on={step.state !== 'todo'}>
        {step.label}{#if step.state === 'done'}<span class="visually-hidden">: fet</span>{/if}
      </span>
    </li>
  {/each}
</ol>

<style>
  .steps {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--n), minmax(0, 1fr));
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .track {
    position: absolute;
    top: 17px;
    right: calc(50% / var(--n));
    left: calc(50% / var(--n));
    height: 4px;
    border-radius: 2px;
    background: var(--line);
  }

  .fill {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--primary);
    transition: width 0.45s var(--ease-spring);
  }

  li {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
  }

  .dot {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    font-size: 0.9375rem;
    font-weight: 800;
    transition:
      background 0.2s,
      box-shadow 0.3s,
      transform 0.3s var(--ease-spring);
  }

  .todo {
    background: var(--surface);
    box-shadow: inset 0 0 0 2px var(--line);
    color: var(--text-3);
  }

  .done,
  .current {
    background: var(--primary);
    color: var(--on-primary);
  }

  .current {
    box-shadow: 0 0 0 5px var(--primary-soft);
    transform: scale(1.08);
  }

  .label {
    color: var(--text-3);
    font-size: 0.8125rem;
    font-weight: 800;
    text-align: center;
  }

  .on {
    color: var(--text);
  }
</style>
