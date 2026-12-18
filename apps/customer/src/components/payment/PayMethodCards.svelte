<script lang="ts" module>
  import type { PayMethod } from '../../lib/pay-method.ts';

  /** Each way to pay's name on its card: one or two words, the picture says the rest. */
  export const METHOD_NAMES: Readonly<Record<PayMethod, string>> = {
    bizum: 'Bizum',
    card: 'Targeta',
    phone: 'Targeta',
    cash: 'Efectiu',
    terminal: 'Datàfon',
  };
</script>

<script lang="ts">
  import { flushSync, type Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';

  import { haptics } from '../../lib/feedback.ts';
  import { isLater, whenLabel } from '../../lib/pay-method.ts';
  import Icon, { type IconName } from '../Icon.svelte';
  import BizumMark from './BizumMark.svelte';

  /**
   * «Com pagues?» in two steps (the user, 18 Dec). First the ways to pay as picture cards, two to a row, in two groups
   * that say when it's paid (now on the phone, or when they get it), so the card online and the terminal can't be
   * mixed up. Once one is picked the cards shrink to one row of small ones, still there to switch with a tap, and what
   * the picked one needs shows under them on a plain panel: Bizum's number, the card kept before or the box to keep
   * it, the notes and coins. A later order starts there, on the way this phone used last, with what it kept.
   *
   * The same native radios in both steps, so screen readers and keyboards meet one radio group, and the focus stays on
   * the card it was on while the cards shrink. `describedby` points at the line that says what the picked one means.
   */
  interface Props {
    methods: readonly PayMethod[];
    /** None picked yet: the first step, the big cards. */
    picked: PayMethod | undefined;
    name: string;
    labelledby: string;
    describedby?: string | undefined;
    /** A member brings it: the later group says «Quan te la portem», else «Quan la recullis». */
    comesToYou: boolean;
    onpick: (method: PayMethod) => void;
    /** What the picked one needs, on the panel under the cards. Nothing there: no panel. */
    children?: Snippet | undefined;
  }

  const { methods, picked, name, labelledby, describedby, comesToYou, onpick, children }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const chosen = $derived(picked !== undefined);
  const groups = $derived(
    [false, true]
      .map((later) => ({ later, methods: methods.filter((method) => isLater(method) === later) }))
      .filter((group) => group.methods.length > 0),
  );

  const ICONS: Readonly<Record<Exclude<PayMethod, 'bizum'>, IconName>> = {
    card: 'card',
    phone: 'card',
    cash: 'banknote',
    terminal: 'terminal',
  };

  /**
   * While the cards shrink: each has a view-transition name only then, so they move to their small places, and a
   * page change never takes them for its own.
   */
  let morphing = $state(false);

  function choose(method: PayMethod): void {
    haptics.tick();
    if (chosen || reduced || typeof document.startViewTransition !== 'function') {
      onpick(method);
      return;
    }
    morphing = true;
    flushSync();
    const root = document.documentElement;
    root.dataset['vt'] = 'pay';
    const transition = document.startViewTransition(() => {
      onpick(method);
      flushSync();
    });
    void transition.finished.finally(() => {
      morphing = false;
      delete root.dataset['vt'];
    });
  }
</script>

<div class="methods" class:chosen role="radiogroup" aria-labelledby={labelledby} aria-describedby={describedby}>
  <div class="groups">
    {#each groups as group (group.later)}
      <!-- No role: a radiogroup owns only radios. Each radio is described by its group's label instead. -->
      <div class="group">
        <p class="when" id="{id}-{String(group.later)}">{whenLabel(group.later, comesToYou)}</p>
        <div class="cards">
          {#each group.methods as method (method)}
            <label class="pay-card" style:view-transition-name={morphing ? `pay-${id}-${method}` : undefined}>
              <input
                type="radio"
                {name}
                value={method}
                aria-describedby="{id}-{String(group.later)}"
                checked={method === picked}
                onchange={() => {
                  choose(method);
                }}
              />
              <span class="picture" aria-hidden="true">
                {#if method === 'bizum'}
                  <BizumMark symbol height={chosen ? 22 : 28} />
                {:else}
                  <Icon name={ICONS[method]} size={chosen ? 24 : 30} stroke={2.2} />
                {/if}
              </span>
              <span class="name">{METHOD_NAMES[method]}</span>
            </label>
          {/each}
        </div>
      </div>
    {/each}
  </div>
  {#if chosen && children !== undefined}
    <div class="panel" in:slide={{ duration: reduced ? 0 : 220 }}>
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .methods {
    container: pay / inline-size;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .groups {
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .when {
    margin: 0;
    padding: 0 2px;
    color: var(--text-2);
    font-size: 0.875rem;
    font-weight: 800;
  }

  .cards {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .pay-card {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 92px;
    padding: 14px 8px 12px;
    border-radius: var(--radius-tile);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    color: var(--text);
    cursor: pointer;
    transition:
      background 0.15s,
      box-shadow 0.15s,
      transform 0.2s var(--ease-spring);
  }

  .pay-card:active {
    transform: scale(0.97);
  }

  .pay-card:has(input:checked) {
    background: var(--primary-soft);
    box-shadow: inset 0 0 0 2px var(--primary);
  }

  .pay-card:has(input:checked) .picture {
    animation: picked 0.26s var(--ease-spring);
  }

  .pay-card:has(input:focus-visible) {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .pay-card input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .picture {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    color: var(--primary);
  }

  .name {
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.1;
    text-align: center;
  }

  /* The second step: one row of small cards, the two groups side by side, their labels for screen readers only. */
  .chosen .groups {
    flex-direction: row;
    gap: 10px;
  }

  .chosen .group {
    flex: 1;
    min-width: 0;
  }

  .chosen .when {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .chosen .cards {
    gap: 6px;
  }

  .chosen .pay-card {
    gap: 4px;
    min-height: var(--touch-target);
    padding: 8px 4px 7px;
  }

  .chosen .picture {
    height: 24px;
  }

  .chosen .name {
    font-size: 0.8125rem;
  }

  /* Larger text: two rows of two, so no name is cut. */
  @container pay (width < 17.5em) {
    .chosen .groups {
      flex-direction: column;
    }
  }

  /* What the picked one needs: a plain panel, nothing to make it look like a warning. */
  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 14px 14px 16px;
    border-radius: var(--radius-tile);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .panel:not(:has(*)) {
    display: none;
  }

  @keyframes picked {
    40% {
      transform: scale(1.14);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .pay-card {
      transition: none;
    }

    .pay-card:has(input:checked) .picture {
      animation: none;
    }
  }
</style>
