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
  import type { Snippet } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';

  import { haptics } from '../../lib/feedback.ts';
  import { isLater, whenLabel } from '../../lib/pay-method.ts';
  import Icon, { type IconName } from '../Icon.svelte';
  import BizumMark from './BizumMark.svelte';

  /**
   * «Com pagues?» (the user, 18 Dec): the ways to pay as picture cards side by side, a name and no sub-line, native
   * radios underneath so screen readers and keyboards work as with any radio group. Two groups, each with a short
   * label: paid now on the phone, and paid when they get it, so the card online and the terminal can't be mixed up.
   * `describedby` points at the line that says what the picked one means.
   *
   * What the picked one needs (Bizum's phone, the notes and coins for cash, a pay button) goes in `children`, on a
   * panel right under its group, in the picked card's colour, with a notch pointing at it: it belongs to that card.
   */
  interface Props {
    methods: readonly PayMethod[];
    /** None picked yet: an order that never said how. */
    picked: PayMethod | undefined;
    name: string;
    labelledby: string;
    describedby?: string | undefined;
    /** A member brings it: the later group says «Quan te la portem», else «Quan la recullis». */
    comesToYou: boolean;
    onpick: (method: PayMethod) => void;
    children?: Snippet | undefined;
  }

  const { methods, picked, name, labelledby, describedby, comesToYou, onpick, children }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const groups = $derived(
    [false, true]
      .map((later) => ({ later, methods: methods.filter((method) => isLater(method) === later) }))
      .filter((group) => group.methods.length > 0),
  );
  /** Where the notch points: the middle of the picked card's column, two to a row. */
  function notchAt(group: readonly PayMethod[]): string | undefined {
    const index = picked === undefined ? -1 : group.indexOf(picked);
    return index < 0 ? undefined : `${String(((index % 2) + 0.5) * 50)}%`;
  }

  const ICONS: Readonly<Record<Exclude<PayMethod, 'bizum'>, IconName>> = {
    card: 'card',
    phone: 'card',
    cash: 'banknote',
    terminal: 'terminal',
  };
</script>

<div class="methods" role="radiogroup" aria-labelledby={labelledby} aria-describedby={describedby}>
  {#each groups as group (group.later)}
    {@const notch = notchAt(group.methods)}
    <!-- No role: a radiogroup owns only radios. Each radio is described by its group's label instead. -->
    <div class="group">
      <p class="when" id="{id}-{String(group.later)}">{whenLabel(group.later, comesToYou)}</p>
      <div class="cards">
        {#each group.methods as method (method)}
          <label class="pay-card">
            <input
              type="radio"
              {name}
              value={method}
              aria-describedby="{id}-{String(group.later)}"
              checked={method === picked}
              onchange={() => {
                haptics.tick();
                onpick(method);
              }}
            />
            {#if method === 'bizum'}
              <!-- Bizum's own wordmark says its name: written once more, it would read twice. -->
              <span class="picture logo" aria-hidden="true"><BizumMark height={30} /></span>
              <span class="visually-hidden">{METHOD_NAMES[method]}</span>
            {:else}
              <span class="picture" aria-hidden="true"><Icon name={ICONS[method]} size={30} stroke={2.2} /></span>
              <span class="name">{METHOD_NAMES[method]}</span>
            {/if}
          </label>
        {/each}
      </div>
      {#if children !== undefined && notch !== undefined}
        <div class="detail" style:--notch={notch} transition:slide={{ duration: reduced ? 0 : 220 }}>
          {@render children()}
        </div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .methods {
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

  /* The picked card's own panel: its colour, and a notch pointing up at it. */
  .detail {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 6px;
    padding: 14px 14px 16px;
    border-radius: var(--radius-tile);
    background: var(--primary-soft);
  }

  .detail::before {
    content: '';
    position: absolute;
    top: -7px;
    left: calc(var(--notch) - 8px);
    width: 16px;
    height: 16px;
    border-radius: 3px;
    background: var(--primary-soft);
    transform: rotate(45deg);
    transition: left 0.25s var(--ease-spring);
  }

  .picture {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 32px;
    color: var(--primary);
  }

  .logo {
    height: 100%;
  }

  .name {
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 800;
    line-height: 1.1;
    text-align: center;
  }

  @media (prefers-reduced-motion: reduce) {
    .pay-card,
    .detail::before {
      transition: none;
    }
  }
</style>
