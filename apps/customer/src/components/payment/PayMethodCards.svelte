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
   * it, the notes and coins. The cart always starts there (on the way this phone used last, Bizum on a first order); the
   * first step shows only where nothing is known, such as the page of an order that never said how it'd be paid.
   *
   * The same native radios in both steps, so screen readers and keyboards meet one radio group, and the focus stays on
   * the card it was on while the cards shrink. `describedby` points at the line that says what the picked one means.
   */
  interface Props {
    methods: readonly PayMethod[];
    /** None picked yet (an order that never said how): the first step, the big cards. */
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
   * What a pick moves, for a view transition: the big cards to their small places (`cards`), or the picked one's
   * highlight to the new one (`thumb`, each card's face drawn above it). The names are on only then, so a page change
   * never takes them for its own.
   */
  let morph = $state<'cards' | 'thumb'>();

  function choose(method: PayMethod): void {
    haptics.tick();
    if (reduced || typeof document.startViewTransition !== 'function') {
      onpick(method);
      return;
    }
    morph = chosen ? 'thumb' : 'cards';
    flushSync();
    const root = document.documentElement;
    root.dataset['vt'] = 'pay';
    const transition = document.startViewTransition(() => {
      onpick(method);
      flushSync();
    });
    void transition.finished.finally(() => {
      morph = undefined;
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
            <label class="pay-card" style:view-transition-name={morph === 'cards' ? `pay-${id}-${method}` : undefined}>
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
              {#if method === picked}
                <span class="thumb" style:view-transition-name={morph === 'thumb' ? `pay-${id}-thumb` : undefined}
                ></span>
              {/if}
              <span
                class="face"
                style:view-transition-name={morph === 'thumb' ? `pay-${id}-face-${method}` : undefined}
              >
                <span class="picture" aria-hidden="true">
                  {#if method === 'bizum'}
                    <BizumMark symbol height={chosen ? 20 : 28} />
                  {:else}
                    <Icon name={ICONS[method]} size={chosen ? 22 : 30} stroke={2.2} />
                  {/if}
                </span>
                <span class="name">{METHOD_NAMES[method]}</span>
              </span>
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

  /* The first step: big picture cards. */
  .pay-card {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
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

  .pay-card:has(input:focus-visible) {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .pay-card input {
    position: absolute;
    inset: 0;
    z-index: 2;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .face {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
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

  .thumb {
    display: none;
  }

  /*
   * The second step (the user, 18 Dec): one card, the ways to pay as a row of tabs on top, now and later split by a
   * hairline, the picked one on a soft highlight that slides to the next; what it needs under them, on the same card.
   */
  .chosen {
    gap: 0;
    padding: 4px;
    border-radius: var(--radius-tile);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
  }

  .chosen .groups {
    flex-direction: row;
    gap: 0;
  }

  .chosen .group {
    flex: 1;
    min-width: 0;
  }

  .chosen .group + .group {
    margin-left: 4px;
    padding-left: 4px;
    border-left: 1px solid var(--line);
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
    gap: 4px;
  }

  .chosen .pay-card,
  .chosen .pay-card:has(input:checked) {
    min-height: 52px;
    padding: 6px 2px 5px;
    border-radius: calc(var(--radius-tile) - 4px);
    background: none;
    box-shadow: none;
    color: var(--text-2);
  }

  .chosen .pay-card:has(input:checked) {
    color: var(--primary);
  }

  .chosen .pay-card:has(input:focus-visible) {
    outline-offset: -3px;
  }

  .chosen .thumb {
    position: absolute;
    inset: 0;
    display: block;
    border-radius: inherit;
    background: var(--primary-soft);
  }

  .chosen .face {
    gap: 3px;
  }

  .chosen .picture {
    height: 22px;
    color: inherit;
  }

  .chosen .name {
    font-size: 0.8125rem;
  }

  /* Larger text: two rows of two, so no name is cut. */
  @container pay (width < 17.5em) {
    .chosen .groups {
      flex-direction: column;
    }

    .chosen .group + .group {
      margin: 4px 0 0;
      padding: 4px 0 0;
      border-top: 1px solid var(--line);
      border-left: 0;
    }
  }

  /* What the picked one needs, on the same card under the tabs. */
  .panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 4px;
    padding: 12px 10px 12px;
    border-top: 1px solid var(--line);
  }

  .panel:not(:has(*)) {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .pay-card {
      transition: none;
    }
  }
</style>
