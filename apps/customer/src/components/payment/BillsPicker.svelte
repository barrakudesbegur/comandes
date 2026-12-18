<script lang="ts">
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';

  import { type Cents, cents } from '@comandes/domain';

  import { billsFor, billsNote, billsTotal, COINS, MAX_OF_ONE, NOTES, pieceLabel, withPiece } from '../../lib/bills.ts';
  import { haptics } from '../../lib/feedback.ts';

  /**
   * «Amb què pagaràs?» (the user, 18 Dec): the notes and coins they'll hand over, as tiles. A tap adds one, with its
   * count on the tile, and «−» takes one off; «Ho tinc just» says the exact amount. Optional: nothing is picked to
   * start with. Each change sends only the total (`onchange`, undefined for none), since the member brings the change.
   */
  interface Props {
    owedCents: Cents;
    /** What they said before, if anything: shown as the fewest pieces. */
    value: Cents | undefined;
    onchange: (cashCents: Cents | undefined) => void;
  }

  const { owedCents, value, onchange }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);

  // What's on the tiles: from what they said before (once, as it mounts), then from their taps.
  const said = untrack(() => value);
  let bills = $state(billsFor(said));
  const exact = $derived(value !== undefined && value === owedCents && billsTotal(bills) === 0);
  const total = $derived(exact ? owedCents : billsTotal(bills));
  const note = $derived(billsNote(total, owedCents));

  function change(piece: Cents, delta: 1 | -1): void {
    haptics.tick();
    bills = withPiece(exact ? {} : bills, piece, delta);
    const sum = billsTotal(bills);
    onchange(sum === 0 ? undefined : sum);
  }

  function justRight(): void {
    haptics.tick();
    bills = {};
    onchange(exact ? undefined : cents(owedCents));
  }
</script>

{#snippet tile(piece: Cents, kind: 'note' | 'coin')}
  {@const count = exact ? 0 : (bills[piece] ?? 0)}
  <div class="tile {kind}" class:on={count > 0}>
    <button
      type="button"
      class="add"
      aria-label="{pieceLabel(piece)}, {count === 0 ? 'cap' : String(count)}. Afegir-ne un"
      aria-disabled={count >= MAX_OF_ONE}
      onclick={() => {
        if (count < MAX_OF_ONE) change(piece, 1);
      }}
    >
      <span class="value disp">{pieceLabel(piece)}</span>
      {#if count > 0}
        <span class="count" aria-hidden="true" in:scale={{ duration: reduced ? 0 : 200, start: 0.5 }}>×{count}</span>
      {/if}
    </button>
    {#if count > 0}
      <button
        type="button"
        class="less"
        aria-label="Treure'n un de {pieceLabel(piece)}"
        onclick={() => {
          change(piece, -1);
        }}
        in:scale={{ duration: reduced ? 0 : 200, start: 0.5 }}
      >
        −
      </button>
    {/if}
  </div>
{/snippet}

<div class="bills" role="group" aria-labelledby="{id}-title {id}-tag">
  <p class="title"><span id="{id}-title">Amb què pagaràs?</span> <span class="tag" id="{id}-tag">Opcional</span></p>
  <div class="row notes">
    {#each NOTES as piece (piece)}{@render tile(piece, 'note')}{/each}
  </div>
  <div class="row coins">
    {#each COINS as piece (piece)}{@render tile(piece, 'coin')}{/each}
    <button type="button" class="just" class:on={exact} aria-pressed={exact} onclick={justRight}>Ho tinc just</button>
  </div>
  <!-- Before a tap, why it's asked: so whoever brings it has the change. -->
  <p class="note" aria-live="polite" class:why={note === ''} class:short={note.startsWith('Falten')}>
    {note === '' ? 'Així et portem el canvi.' : note}
  </p>
</div>

<style>
  .bills {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .title {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 800;
  }

  .tag {
    padding: 2px 9px;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text-2);
    font-size: 0.75rem;
    font-weight: 800;
  }

  .row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .tile {
    position: relative;
  }

  .add {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0;
    width: 100%;
    min-height: 52px;
    border: 0;
    border-radius: var(--radius-field);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    color: var(--text);
    transition:
      background 0.15s,
      transform 0.2s var(--ease-spring);
  }

  .coin .add {
    border-radius: 999px;
  }

  .add:active {
    transform: scale(0.95);
  }

  .on .add {
    box-shadow:
      inset 0 0 0 2px var(--primary),
      var(--shadow-sm);
  }

  .value {
    font-size: 1.0625rem;
    font-weight: 800;
  }

  .count {
    color: var(--primary);
    font-size: 0.8125rem;
    font-weight: 800;
    line-height: 1;
  }

  .less {
    position: absolute;
    top: -9px;
    right: -7px;
    width: 26px;
    height: 26px;
    border: 0;
    border-radius: 50%;
    background: var(--surface-2);
    box-shadow: var(--shadow-sm);
    color: var(--text);
    font-size: 1rem;
    font-weight: 800;
    line-height: 1;
  }

  /* A bigger target than it looks: 44 px around the small «−». */
  .less::after {
    content: '';
    position: absolute;
    inset: -9px;
  }

  .just {
    min-height: 52px;
    padding: 0 6px;
    border: 0;
    border-radius: var(--radius-field);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
    color: var(--primary);
    font-size: 0.8125rem;
    font-weight: 800;
    line-height: 1.15;
  }

  .just.on {
    background: var(--primary);
    color: var(--on-primary);
  }

  .note {
    min-height: 1.4em;
    margin: 0;
    font-weight: 800;
  }

  .note.why {
    color: var(--text-2);
    font-weight: 700;
  }

  .note.short {
    color: var(--warn-text);
  }

  @media (prefers-reduced-motion: reduce) {
    .add {
      transition: none;
    }
  }
</style>
