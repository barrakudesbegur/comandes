<script lang="ts">
  import { untrack } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { scale } from 'svelte/transition';

  import { type Cents, cents } from '@comandes/domain';

  import { billsFor, billsNote, billsTotal, COINS, MAX_OF_ONE, NOTES, pieceLabel, withPiece } from '../../lib/bills.ts';
  import { haptics } from '../../lib/feedback.ts';

  /**
   * «Amb què pagaràs?» (the user, 18 Dec): the notes and coins they'll hand over, drawn in their own colours (the
   * ECB's for the notes, gold and silver for the coins) with no tile around them. A tap adds one, with its count on a
   * badge, and «−» takes one off; «Ho tinc just» says the exact amount. Optional: nothing is picked to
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

{#snippet piece(value: Cents, kind: 'note' | 'coin')}
  {@const count = exact ? 0 : (bills[value] ?? 0)}
  <div class="piece {kind}" class:on={count > 0}>
    <button
      type="button"
      class="add"
      aria-label="{pieceLabel(value)}, {count === 0 ? 'cap' : String(count)}. Afegir-ne un"
      aria-disabled={count >= MAX_OF_ONE}
      onclick={() => {
        if (count < MAX_OF_ONE) change(value, 1);
      }}
    >
      <!-- A plain drawing in the piece's own colours, never a picture of a real note (Decision ECB/2013/10). -->
      <span class="art v{String(value)}" aria-hidden="true">
        {#if kind === 'note'}
          <span class="disp">{String(value / 100)}</span><span class="cur">€</span>
        {:else}
          <!-- As the coin says it: «2» over «€», and «50» over «cent», never «0,50». -->
          <span class="num disp">{String(value >= 100 ? value / 100 : value)}</span>
          <span class="unit">{value >= 100 ? '€' : 'cent'}</span>
        {/if}
      </span>
    </button>
    {#if count > 0}
      {#key count}
        <span class="count" aria-hidden="true" in:scale={{ duration: reduced ? 0 : 200, start: 0.5 }}>×{count}</span>
      {/key}
      <button
        type="button"
        class="less"
        aria-label="Treure'n un de {pieceLabel(value)}"
        onclick={() => {
          change(value, -1);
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
    {#each NOTES as value (value)}{@render piece(value, 'note')}{/each}
  </div>
  <div class="row coins">
    {#each COINS as value (value)}{@render piece(value, 'coin')}{/each}
    <button type="button" class="just" class:on={exact} aria-pressed={exact} onclick={justRight}>Ho tinc just</button>
  </div>
  <!-- Before a tap, why it's asked: so whoever brings it has the change. -->
  <p class="line" aria-live="polite" class:why={note === ''} class:short={note.startsWith('Falten')}>
    {note === '' ? 'Així et portem el canvi.' : note}
  </p>
</div>

<style>
  .bills {
    display: flex;
    flex-direction: column;
    gap: 12px;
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
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 0.75rem;
    font-weight: 800;
  }

  .row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    align-items: center;
  }

  /* Room for the coins' badges, which sit above their top edge. */
  .coins {
    margin-top: 8px;
  }

  .piece {
    position: relative;
    display: flex;
    justify-content: center;
  }

  /* The drawing is the button: no tile around it (the user, 18 Dec). */
  .add {
    display: flex;
    justify-content: center;
    width: 100%;
    min-height: var(--touch-target);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    transition: transform 0.2s var(--ease-spring);
  }

  .add:active {
    transform: scale(0.93);
  }

  .add:focus-visible {
    outline: none;
  }

  .add:focus-visible .art {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .art {
    position: relative;
    display: flex;
    align-items: center;
    overflow: hidden;
    box-shadow: var(--shadow-sm);
    font-weight: 800;
    transition: outline-color 0.15s;
  }

  .on .art {
    outline: 2.5px solid var(--primary);
    outline-offset: 2px;
  }

  /* A note: its colour, a bar down each side, and its value in the middle (the user, 18 Dec: symmetric). */
  .note .art {
    justify-content: center;
    width: 100%;
    max-width: 88px;
    aspect-ratio: 2 / 1;
    gap: 1px;
    border-radius: 6px;
    background: var(--ink);
    color: var(--on-note);
  }

  .note .art::before,
  .note .art::after {
    content: '';
    position: absolute;
    top: 4px;
    bottom: 4px;
    width: 11%;
    border-radius: 3px;
    background: color-mix(in srgb, var(--on-note) 28%, transparent);
  }

  .note .art::before {
    left: 5px;
  }

  .note .art::after {
    right: 5px;
  }

  .note .disp {
    position: relative;
    font-size: 1.375rem;
    line-height: 1;
  }

  .cur {
    position: relative;
    font-size: 0.875rem;
  }

  .v500 {
    --ink: var(--note-5);
  }

  .v1000 {
    --ink: var(--note-10);
  }

  .v2000 {
    --ink: var(--note-20);
  }

  .v5000 {
    --ink: var(--note-50);
  }

  /* A coin: round, gold and silver as each euro coin is, its value in dark ink. */
  .coin .art {
    flex-direction: column;
    justify-content: center;
    width: 52px;
    height: 52px;
    border-radius: 50%;
    box-shadow:
      var(--shadow-sm),
      inset 0 -2px 0 color-mix(in srgb, var(--on-coin) 18%, transparent);
    color: var(--on-coin);
    line-height: 1;
  }

  .num {
    font-size: 1.375rem;
  }

  .unit {
    font-size: 0.6875rem;
    font-weight: 800;
  }

  .v200 {
    background: radial-gradient(circle, var(--coin-gold) 0 55%, var(--coin-silver) 57% 100%);
  }

  .v100 {
    background: radial-gradient(circle, var(--coin-silver) 0 55%, var(--coin-gold) 57% 100%);
  }

  .v50 {
    background: radial-gradient(
      circle,
      var(--coin-gold) 0 78%,
      color-mix(in srgb, var(--coin-gold) 80%, var(--on-coin)) 80% 84%,
      var(--coin-gold) 86% 100%
    );
  }

  .count {
    position: absolute;
    top: -9px;
    right: -4px;
    padding: 2px 7px;
    border-radius: var(--radius-pill);
    background: var(--primary);
    color: var(--on-primary);
    font-size: 0.75rem;
    font-weight: 800;
    line-height: 1.2;
    pointer-events: none;
  }

  .less {
    position: absolute;
    top: -10px;
    left: -4px;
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
    min-height: var(--touch-target);
    padding: 0 8px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
    color: var(--primary);
    font-size: 0.8125rem;
    font-weight: 800;
    line-height: 1.15;
  }

  .just.on {
    background: var(--primary);
    color: var(--on-primary);
  }

  .line {
    min-height: 1.4em;
    margin: 0;
    font-weight: 800;
  }

  .line.why {
    color: var(--text-2);
    font-weight: 700;
  }

  .line.short {
    color: var(--warn-text);
  }

  @media (prefers-reduced-motion: reduce) {
    .add,
    .art {
      transition: none;
    }
  }
</style>
