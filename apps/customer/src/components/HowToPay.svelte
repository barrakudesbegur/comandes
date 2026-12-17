<script lang="ts">
  import { prefersReducedMotion } from 'svelte/motion';
  import { slide } from 'svelte/transition';

  import type { Order } from '../lib/api/index.ts';
  import { customer } from '../lib/customer.svelte.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { haptics } from '../lib/feedback.ts';
  import {
    chosenKey,
    type HandoverPaymentChoice,
    handoverPaymentChoices,
    handoverPaymentNote,
  } from '../lib/handover-payment.ts';
  import { toast } from '../lib/toasts.svelte.ts';

  /** «Com pagaràs?» (lib/handover-payment.ts): one tap, saved at once, changed as often as they like until it's paid. */
  interface Props {
    order: Order;
  }

  const { order }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const balance = $derived(order.money.balanceCents);
  const choices = $derived(handoverPaymentChoices(balance));
  const chosen = $derived(chosenKey(choices, order.handoverPayment));
  const note = $derived(handoverPaymentNote(order.handoverPayment, balance));

  async function say(choice: HandoverPaymentChoice): Promise<void> {
    haptics.tick();
    try {
      await customer.sayHowToPay(order, choice.payment);
    } catch (error) {
      haptics.error();
      toast(errorMessage(error), 'error');
    }
  }
</script>

<fieldset class="card how">
  <legend class="h">Com pagaràs? <span class="soft">(opcional)</span></legend>
  <span class="sub" id="{id}-why">Així venim preparats.</span>
  <div class="chips">
    {#each choices as choice (choice.key)}
      <label class="pick">
        <!-- The order says which one: the tap shows it at once (customer.svelte.ts), and a refusal takes it back. -->
        <input
          type="radio"
          name="{id}-how"
          value={choice.key}
          aria-describedby="{id}-why"
          checked={choice.key === chosen}
          onchange={() => void say(choice)}
        />
        {choice.label}{#if choice.key !== 'card'}<span class="visually-hidden">, en efectiu</span>{/if}
      </label>
    {/each}
  </div>
  <div class="said" aria-live="polite">
    {#if note !== ''}
      <p class="note" transition:slide={{ duration: reduced ? 0 : 180 }}>{note}</p>
    {/if}
  </div>
</fieldset>

<style>
  .how {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    margin: 0;
    padding: 14px 16px 16px;
    border: 0;
  }

  /* In the card's flow, like any heading: a legend otherwise sits on the fieldset's edge. */
  legend {
    float: left;
    width: 100%;
    padding: 0;
  }

  .soft {
    color: var(--text-2);
    font-family: var(--font-body);
    font-size: 0.875rem;
    font-weight: 700;
  }

  .sub {
    margin-top: -6px;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .pick {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: var(--touch-target);
    min-height: var(--touch-target);
    padding: 0 16px;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
    color: var(--text);
    font-size: 0.9375rem;
    font-weight: 800;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background 0.15s,
      transform 0.2s var(--ease-spring);
  }

  .pick:active {
    transform: scale(0.96);
  }

  .pick:has(input:checked) {
    background: var(--primary);
    color: var(--on-primary);
  }

  .pick:has(input:focus-visible) {
    outline: 3px solid var(--focus);
    outline-offset: 3px;
  }

  .pick input {
    position: absolute;
    inset: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  /* Empty until they say: no gap for it then. */
  .said {
    margin-top: -10px;
  }

  .note {
    margin: 0;
    padding-top: 10px;
    font-weight: 800;
  }

  @media (prefers-reduced-motion: reduce) {
    .pick {
      transition: none;
    }
  }
</style>
