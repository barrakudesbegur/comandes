<script lang="ts">
  import type { Snippet } from 'svelte';
  import { onDestroy } from 'svelte';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade } from 'svelte/transition';

  import { asksCashAmount, type Cents, DEFAULT_ASK_CASH_AMOUNT, type HandoverPayment } from '@comandes/domain';

  import type { Order } from '../lib/api/index.ts';
  import { customer } from '../lib/customer.svelte.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { saidMethod } from '../lib/handover-payment.ts';
  import { isLater, methodNote, type PayMethod, rememberMethod } from '../lib/pay-method.ts';
  import { toast } from '../lib/toasts.svelte.ts';
  import BillsPicker from './payment/BillsPicker.svelte';
  import PayMethodCards from './payment/PayMethodCards.svelte';

  /**
   * «Com pagues?» on the page of an order that still owes (the user, 18 Dec): the cart's cards, with what they said
   * picked, and theirs to change until it's paid. Efectiu or Datàfon is saved as they tap it, for whoever brings it;
   * with cash, the notes and coins too, once they stop tapping, unless the managers turned that question off. Bizum or the card pays it here and now (`online`, the
   * page's own PayOrder). An order that never said has nothing picked.
   */
  interface Props {
    order: Order;
    /** The event's ways to pay, the cart's order. Paying later only while the order is paid at handover. */
    methods: readonly PayMethod[];
    /** A member brings it, so the notes say «quan te la portem». */
    comesToYou: boolean;
    /** A try from here that didn't go: picked again, ready for another. */
    tried?: PayMethod | undefined;
    /** Paying now, with the picked way. */
    online: Snippet<[PayMethod]>;
  }

  const { order, methods, comesToYou, tried, online }: Props = $props();
  const id = $props.id();
  const reduced = $derived(prefersReducedMotion.current);
  const offered = $derived(order.paymentChoice === 'atHandover' ? methods : methods.filter((way) => !isLater(way)));
  const said = $derived(saidMethod(order.handoverPayment));
  let choice = $state<PayMethod | undefined>();
  const picked = $derived([choice, tried, said].find((way) => way !== undefined && offered.includes(way)));
  /** «Amb què pagaràs?» until it's paid, unless the managers turned it off (`askCashAmount`). */
  const asksCash = $derived(asksCashAmount(session.event?.askCashAmount ?? DEFAULT_ASK_CASH_AMOUNT, 'afterOrdering'));
  const cashSaid = $derived(order.handoverPayment?.method === 'cash' ? order.handoverPayment.cashCents : undefined);

  async function say(handoverPayment: HandoverPayment): Promise<void> {
    try {
      await customer.sayHowToPay(order, handoverPayment);
    } catch (error) {
      haptics.error();
      toast(errorMessage(error), 'error');
    }
  }

  function pick(method: PayMethod): void {
    choice = method;
    if (!isLater(method)) return;
    // Said here, it's how they pay now: the next order starts on it (paying online is remembered as it starts).
    rememberMethod(method);
    if (method === said) return;
    clearTimeout(saving);
    void say(method === 'terminal' ? { method: 'card' } : { method: 'cash' });
  }

  /** The notes and coins: saved once they stop tapping, as one change. */
  let saving: ReturnType<typeof setTimeout> | undefined;
  function bills(cashCents: Cents | undefined): void {
    clearTimeout(saving);
    saving = setTimeout(() => {
      void say(cashCents === undefined ? { method: 'cash' } : { method: 'cash', cashCents });
    }, 700);
  }
  onDestroy(() => {
    clearTimeout(saving);
  });
</script>

<section class="how" aria-labelledby="{id}-title">
  <h2 class="h" id="{id}-title">Com pagues?</h2>
  <PayMethodCards methods={offered} {picked} name="{id}-how" labelledby="{id}-title" {comesToYou} onpick={pick}>
    {#if picked === 'cash' && asksCash}
      <BillsPicker owedCents={order.money.balanceCents} value={cashSaid} onchange={bills} />
    {:else if picked === 'terminal'}
      <p class="sub note" in:fade={{ duration: reduced ? 0 : 160 }}>{methodNote(picked, undefined, comesToYou)}</p>
    {:else if picked !== undefined}
      {@render online(picked)}
    {/if}
  </PayMethodCards>
</section>

<style>
  /* Like the cart's: the cards on the page, not on another card. */
  .how {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .how .h {
    margin: 0;
  }

  .note {
    margin: 0;
    font-weight: 700;
  }
</style>
