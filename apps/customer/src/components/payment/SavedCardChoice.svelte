<script lang="ts">
  import { type Snippet, tick } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import type { SavedCard } from '../../lib/api/index.ts';
  import { customer } from '../../lib/customer.svelte.ts';
  import { errorMessage } from '../../lib/errors.ts';
  import { session } from '../../lib/event.svelte.ts';
  import { haptics } from '../../lib/feedback.ts';
  import { savedCards } from '../../lib/saved-card.svelte.ts';
  import { expiryShown, keptTitle } from '../../lib/saved-card.ts';
  import { announce, toast } from '../../lib/toasts.svelte.ts';
  import Icon from '../Icon.svelte';
  import CardArt from './CardArt.svelte';

  /**
   * The kept card, on «Targeta»'s panel on Redsys's events that keep cards (lib/saved-card.ts). With one kept, two rows
   * to choose from: the card (its brand's picture, «···4242», «Caduca 12/29», and a bin that forgets it), or «Una altra
   * targeta» on the bank's page (the user, 18 Dec: the link alone looked unfinished). With none: «Recorda-la per a la propera»,
   * one line, never ticked to start with, for this payment only. A box to tick, and not keeping every card: consent is
   * the only lawful ground to keep a card for later purchases (EDPB Recommendations 02/2021), and Visa's and
   * Mastercard's rules for stored cards ask the cardholder's express consent too (plan.md › 18 Dec · paying in two
   * steps). The pay button is the parent's: SavedCardPay with `useKept`, else RedirectPay with `save`. Reads the card
   * again each time it shows.
   */
  interface Props {
    /** As `savedCards.card()` has it: `undefined` while it's read. */
    card: SavedCard | null | undefined;
    /** Paying with the kept card, not on the bank's page. */
    useKept?: boolean;
    /** «Recorda-la per a la propera» is ticked. */
    save?: boolean;
    /** Where another card is typed on our own page (CardForm): under the rows, or over «Recorda-la». */
    form?: Snippet | undefined;
  }

  let { card, useKept = $bindable(true), save = $bindable(false), form }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const title = $derived(card === undefined || card === null ? undefined : keptTitle(card));
  let checkbox: HTMLInputElement | undefined = $state();

  const eventId = $derived(session.event?.id);
  $effect(() => {
    if (eventId !== undefined) void savedCards.refresh(eventId, customer.token);
  });

  /** «Oblida-la»: gone at once; back, with a toast, if the API refuses. */
  async function forget(): Promise<void> {
    const { token } = customer;
    if (eventId === undefined || token === undefined) return;
    haptics.tick();
    useKept = true;
    save = false;
    const done = savedCards.forget(eventId, token);
    // The line is gone with its button: the focus goes to the box that offers to keep the next one.
    void tick().then(() => checkbox?.focus());
    try {
      await done;
      announce('Targeta oblidada');
    } catch (error) {
      useKept = false;
      haptics.error();
      toast(errorMessage(error), 'error');
    }
  }
</script>

{#if card !== undefined && card !== null && title !== undefined}
  <!-- Two rows to choose from: the kept card, or another on the bank's page. -->
  <fieldset class="cards" in:fade={{ duration: reduced ? 0 : 160 }}>
    <legend class="visually-hidden">Quina targeta?</legend>
    <div class="row" class:on={useKept}>
      <label class="option">
        <input
          type="radio"
          name="{id}-card"
          checked={useKept}
          onchange={() => {
            haptics.tick();
            useKept = true;
          }}
        />
        <span class="dot" aria-hidden="true"></span>
        <CardArt brand={card.brand} />
        <span class="stack">
          <span class="name disp">
            <span aria-hidden="true">{title.shown}</span><span class="visually-hidden">{title.spoken}</span>
          </span>
          <span class="sub">Caduca {expiryShown(card.expiry)}</span>
        </span>
      </label>
      <button type="button" class="forget" aria-label="Oblida la targeta: {title.spoken}" onclick={() => void forget()}>
        <Icon name="trash" size={20} stroke={2.2} />
      </button>
    </div>
    <label class="row option" class:on={!useKept}>
      <input
        type="radio"
        name="{id}-card"
        checked={!useKept}
        onchange={() => {
          haptics.tick();
          useKept = false;
        }}
      />
      <span class="dot" aria-hidden="true"></span>
      <span class="blank" aria-hidden="true"><Icon name="card" size={20} stroke={2.2} /></span>
      <span class="stack">
        <span class="name">Una altra targeta</span>
        <span class="sub">{form === undefined ? 'A la pàgina segura del banc' : 'Escriu-la aquí mateix'}</span>
      </span>
    </label>
  </fieldset>
{/if}
<!-- One place for it whatever the card says, so reading it again never empties what they're typing. -->
{#if form !== undefined && (card === undefined || card === null || !useKept)}
  {@render form()}
{/if}
{#if card === null}
  <label class="save" in:fade={{ duration: reduced ? 0 : 160 }}>
    <input
      type="checkbox"
      aria-labelledby="{id}-save"
      bind:this={checkbox}
      bind:checked={save}
      onchange={() => {
        haptics.tick();
      }}
    />
    <span class="box" aria-hidden="true"><Icon name="check" size={16} stroke={3.2} /></span>
    <span class="save-label" id="{id}-save">Recorda-la per a la propera</span>
  </label>
{/if}

<style>
  /* The two rows, on the panel: a hairline between them, the picked one's dot filled. */
  .cards {
    display: flex;
    flex-direction: column;
    margin: -6px 0;
    padding: 0;
    border: 0;
  }

  .row {
    display: flex;
    align-items: center;
    min-height: 60px;
  }

  .row + .row {
    border-top: 1px solid var(--line);
  }

  .option {
    position: relative;
    display: flex;
    flex: 1;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 60px;
    cursor: pointer;
  }

  .option input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .dot {
    flex: none;
    width: 22px;
    height: 22px;
    border: 2px solid var(--text-3);
    border-radius: 50%;
    transition:
      border-color 0.15s,
      border-width 0.2s var(--ease-spring);
  }

  .on .dot {
    border-width: 7px;
    border-color: var(--primary);
  }

  .option:has(input:focus-visible) .dot {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  /* Another card: a card's outline where the kept one has its picture. */
  .blank {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 46px;
    height: 30px;
    border: 1.5px dashed var(--text-3);
    border-radius: 5px;
    color: var(--text-2);
  }

  .stack {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
  }

  .name {
    font-weight: 800;
  }

  .name.disp {
    font-size: 1.0625rem;
    letter-spacing: 0.02em;
  }

  .stack .sub {
    font-size: 0.8125rem;
  }

  .forget {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: var(--touch-target);
    height: var(--touch-target);
    margin-right: -10px;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--text-2);
  }

  .forget:active {
    background: var(--surface-2);
  }

  /* «Recorda-la»: a box of the theme's, the native checkbox under it for keyboards and screen readers. */
  .save {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--touch-target);
    padding: 0 2px;
    color: var(--text);
    cursor: pointer;
  }

  .save input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .box {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 2px solid var(--text-3);
    border-radius: calc(var(--radius-field) / 2);
    background: var(--surface);
    color: transparent;
    transition:
      background 0.15s,
      border-color 0.15s,
      transform 0.2s var(--ease-spring);
  }

  .save:has(input:checked) .box {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--on-primary);
    transform: scale(1.06);
  }

  .save:active .box {
    transform: scale(0.92);
  }

  .save:has(input:focus-visible) .box {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .save-label {
    font-weight: 800;
  }

  @media (prefers-reduced-motion: reduce) {
    .box {
      transition: none;
    }

    .save:has(input:checked) .box,
    .save:active .box {
      transform: none;
    }
  }
</style>
