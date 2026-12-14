<script lang="ts" module>
  import { z } from 'zod';

  /** The form, kept across an update reload (lib/updater.ts): the page comes back as it was left. */
  const Draft = z.object({
    handover: z.enum(['pickup', 'delivery']),
    destination: z.enum(['table', 'place']),
    place: z.string(),
    name: z.string(),
    choice: z.enum(['payNow', 'atHandover']),
    fellBack: z.boolean(),
  });
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, slide } from 'svelte/transition';

  import { canPayAtHandover, cents, sumCents } from '@comandes/domain';

  import AgeMark from '../components/AgeMark.svelte';
  import Icon from '../components/Icon.svelte';
  import PausedBanner from '../components/PausedBanner.svelte';
  import BizumPay from '../components/payment/BizumPay.svelte';
  import Payer from '../components/payment/Payer.svelte';
  import RedirectPay from '../components/payment/RedirectPay.svelte';
  import SaleTerms from '../components/SaleTerms.svelte';
  import Sticker from '../components/Sticker.svelte';
  import TableSheet from '../components/TableSheet.svelte';
  import { api, ApiProblem, newIdempotencyKey, type Order, type OrderCreateInput } from '../lib/api/index.ts';
  import { lineProblemText } from '../lib/availability.ts';
  import {
    BANK_METHODS,
    isBankProvider,
    type OnlineProvider,
    onlineProvider,
    providerFallback,
  } from '../lib/bank-page.ts';
  import { type BizumNext, bizumHere, bizumNext, bizumRefusal, rememberPhone } from '../lib/bizum.ts';
  import { cart } from '../lib/cart.svelte.ts';
  import { cartLineName, orderLines, priceCart, repricedLines } from '../lib/cart.ts';
  import {
    afterRefusedRetry,
    checkoutOrder,
    checkoutOutcome,
    type CheckoutStep,
    nextCheckoutStep,
    readCheckout,
    writeCheckout,
  } from '../lib/checkout.ts';
  import { customer } from '../lib/customer.svelte.ts';
  import { errorMessage } from '../lib/errors.ts';
  import { session } from '../lib/event.svelte.ts';
  import { haptics } from '../lib/feedback.ts';
  import { eur, onlyLeft } from '../lib/format.ts';
  import { handoverInput } from '../lib/handover.ts';
  import { illustrationUrl, PLACEHOLDER_ILLUSTRATION } from '../lib/illustration.ts';
  import { openUnpaidBalances, pickExtras } from '../lib/orders.ts';
  import { router } from '../lib/router.svelte.ts';
  import { paths } from '../lib/routes.ts';
  import { readItem, writeItem } from '../lib/storage.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { holdUpdatesWhile, keepForUpdate, takeKept } from '../lib/updater.ts';

  const event = $derived(session.event);
  const slug = $derived(session.slug ?? '');
  const reduced = $derived(prefersReducedMotion.current);
  const priced = $derived(priceCart(cart.lines, (id) => session.entry(id), event?.defaultVatRate));
  const vatCents = $derived(sumCents(priced.vat.map((row) => row.vatCents)));
  const tableLabel = $derived(session.tableLabel(session.tableId));

  const draft = Draft.safeParse(takeKept('cart')).data;
  let handover = $state<'pickup' | 'delivery'>(
    draft?.handover ?? (session.tableId === undefined ? 'pickup' : 'delivery'),
  );
  let destination = $state<'table' | 'place'>(
    draft?.destination ?? (session.tableId === undefined ? 'place' : 'table'),
  );
  let place = $state(draft?.place ?? '');
  let name = $state(draft?.name ?? readItem('name') ?? '');
  let choice = $state<'payNow' | 'atHandover'>(
    draft?.choice ?? (onlineProvider(session.event, false) === undefined ? 'atHandover' : 'payNow'),
  );
  let busy = $state(false);
  let tablesOpen = $state(false);
  let payer: { pay: () => Promise<void> } | undefined = $state();
  let placeInput: HTMLInputElement | undefined = $state();
  let orderButton: HTMLButtonElement | undefined = $state();
  let missingPlace = $state(false);

  /**
   * Lines whose price or price label changed while in the cart (ADR 0013): they take the new values in place, and are
   * highlighted for a moment. Then the cart remembers it showed them.
   */
  let repriced = $state<ReadonlySet<string>>(new Set());
  $effect(() => {
    const now = priced;
    untrack(() => {
      const moved = repricedLines(now);
      cart.acknowledge(now);
      if (moved.length === 0) return;
      repriced = new Set([...repriced, ...moved]);
      const names = now.lines.flatMap((item) =>
        moved.includes(item.line.key) && item.entry !== undefined ? [cartLineName(item.entry, item.line).one] : [],
      );
      announce(`Preu nou: ${names.join(', ')}`);
      setTimeout(() => {
        repriced = new Set([...repriced].filter((key) => !moved.includes(key)));
      }, 1400);
    });
  });

  // A table chosen in the sheet makes it the destination. Only a change: «No soc a cap taula» stays across a reload.
  let shownTable = session.tableId;
  $effect(() => {
    const table = session.tableId;
    if (table !== undefined && table !== shownTable) destination = 'table';
    shownTable = table;
  });

  const balances = $derived(openUnpaidBalances(customer.list));
  const laterAllowed = $derived(
    event !== undefined &&
      canPayAtHandover(
        event.unpaidOrderLimits,
        balances.map((b) => cents(b)),
        cents(priced.totalCents),
      ),
  );
  const laterReason = $derived.by(() => {
    if (laterAllowed || event === undefined) return 'En efectiu o amb targeta, quan te la donem';
    const { maxOpenOrders, maxTotalCents } = event.unpaidOrderLimits;
    if (maxOpenOrders === 0) return 'Avui cal pagar en demanar';
    if (balances.length >= maxOpenOrders) return 'Ja tens una comanda sense pagar';
    return `Passa de ${eur(maxTotalCents)}: cal pagar-la ara`;
  });
  /**
   * Set when the API said to pay with Stripe instead (`paymentProviderChanged`): this checkout stays on Stripe's form,
   * even while the event still offers a bank's page (it couldn't start a payment).
   */
  let fellBack = $state(draft?.fellBack ?? false);
  /** Who takes «Pagar ara» now (ADR 0015): it follows a manager's switch, read from the event as it is. */
  const liveProvider = $derived(onlineProvider(event, fellBack));
  /** The provider when paying started: a switch meanwhile can't swap the form out from under a payment. */
  let busyProvider = $state<OnlineProvider>();
  const provider = $derived(busy ? busyProvider : liveProvider);
  let fallbackNote: HTMLElement | undefined = $state();

  function setBusy(value: boolean): void {
    if (value) busyProvider = liveProvider;
    busy = value;
  }

  /** Paying on the phone is off when the event has no provider (no Stripe key, no bank): only paying at handover. */
  const cardsOn = $derived(liveProvider !== undefined);
  /** Bizum from our own page comes first while Redsys takes requests to pay (docs/plan-bizum-rtp.md). */
  const bizumFirst = $derived(provider === 'redsys' && bizumHere(event, fellBack));
  let cardButton: HTMLElement | undefined = $state();
  const payment = $derived.by((): 'payNow' | 'atHandover' | undefined => {
    if (choice === 'atHandover' && laterAllowed) return 'atHandover';
    if (cardsOn) return 'payNow';
    return laterAllowed ? 'atHandover' : undefined;
  });

  const placeText = $derived(place.trim());
  const destinationReady = $derived(
    handover === 'pickup' || (destination === 'table' ? session.tableId !== undefined : placeText !== ''),
  );
  const canOrder = $derived(
    session.orderingOpen &&
      event?.seller !== undefined &&
      payment !== undefined &&
      priced.count > 0 &&
      !priced.hasProblems &&
      destinationReady,
  );

  function body(paymentChoice: 'payNow' | 'atHandover'): OrderCreateInput {
    const trimmedName = name.trim();
    return {
      lines: orderLines(priced),
      // Where they are, for a pickup too when they said: if they don't come, a member brings it (ADR 0014).
      handover: handoverInput(handover, { destination, tableId: session.tableId, place }),
      paymentChoice,
      ...(trimmedName === '' ? {} : { customerName: trimmedName.slice(0, 40) }),
      expectedTotalCents: priced.totalCents,
    };
  }

  /**
   * The order being paid now. One idempotency key per version of the order, so retrying never places it twice; a
   * declined card retries on the same order and PaymentIntent. If the cart changes after a failed payment, the old
   * order (which holds stock) is cancelled and a new one placed. With a bank's page the signature carries
   * `paymentProvider`, so the two providers never share a key, and it's kept on the phone (lib/checkout.ts): the
   * customer leaves for the bank's page and may come back here.
   */
  let pending: { signature: string; key: string; orderId?: string; clientSecret?: string } | undefined = readCheckout(
    session.slug ?? '',
  );

  /**
   * No update reload in place while paying, nor after a declined card: Stripe's order and its PaymentIntent are only
   * in `pending`, and a reload would place a second order (the first would hold its stock until it expires). Leaving the
   * page drops them anyway, so a page change still reloads. A bank's are on the phone (lib/checkout.ts).
   */
  holdUpdatesWhile(() => busy || pending?.clientSecret !== undefined);
  keepForUpdate('cart', () => ({ handover, destination, place, name, choice, fellBack }));

  /** The pending order on a bank's page, also on the phone. */
  function keepRedirect(value: { signature: string; key: string; orderId?: string } | undefined): void {
    pending = value;
    writeCheckout(slug, value);
  }

  function remember(): void {
    writeItem('name', name.trim() === '' ? undefined : name.trim());
  }

  function placeFailed(error: unknown): void {
    haptics.error();
    toast(
      errorMessage(error, (id) => session.name(id)),
      'error',
    );
    if (error instanceof ApiProblem) {
      if (error.code === 'unpaidLimitReached') choice = 'payNow';
      // The saved table is gone from the venue map: forget it, so the cart asks where to bring the order.
      if (error.code === 'unknownTable') {
        session.chooseTable(undefined);
        destination = 'place';
        session.retry();
      }
      // The menu moved under us: fetch it again so the cart shows the new state.
      if (['priceChanged', 'soldOut', 'optionSoldOut', 'unavailable'].includes(error.code)) session.retry();
    }
  }

  async function createIntent(): Promise<string | undefined> {
    if (!canOrder) return undefined;
    remember();
    const input = body('payNow');
    const signature = JSON.stringify(input);
    if (pending?.signature === signature && pending.clientSecret !== undefined) return pending.clientSecret;
    let stale: Order | undefined;
    try {
      stale = await previousOrder();
    } catch (error) {
      // What became of the order placed before can't be told (offline): placing another could make two.
      placeFailed(error);
      return undefined;
    }
    // The cart's order on a bank's page, paid before Stripe's form took over: its page, never a second order for it.
    if (
      stale !== undefined &&
      checkoutOutcome(stale) === 'paid' &&
      (['paycomet', 'redsys'] as const).some(
        (bank) => pending?.signature === JSON.stringify({ ...input, paymentProvider: bank }),
      )
    ) {
      alreadyPaid(stale.id);
      return undefined;
    }
    if (stale?.status === 'awaitingPayment') void customer.cancel(stale).catch(() => undefined);
    const key = pending?.signature === signature ? pending.key : newIdempotencyKey();
    pending = { signature, key };
    try {
      const created = await customer.place(input, key);
      if (created === 'queued') return undefined;
      pending = {
        signature,
        key,
        orderId: created.order.id,
        ...(created.payment === undefined ? {} : { clientSecret: created.payment.clientSecret }),
      };
      return created.payment?.clientSecret;
    } catch (error) {
      placeFailed(error);
      return undefined;
    }
  }

  function paid(): void {
    const orderId = pending?.orderId;
    pending = undefined;
    writeCheckout(slug, undefined);
    cart.clear();
    haptics.success();
    router.navigate(orderId === undefined ? paths.home(slug) : `${paths.order(slug, orderId)}?pagat=1`, {
      replace: true,
    });
  }

  /**
   * The order the cart placed before, as it is now: from the customer's stream, or read from the API when the page
   * has just loaded (Back from the bank's page) and the stream hasn't brought it yet (lib/checkout.ts).
   */
  function previousOrder(): Promise<Order | undefined> {
    const eventId = session.event?.id;
    const token = customer.token;
    return checkoutOrder(
      pending?.orderId,
      (orderId) => customer.order(orderId),
      eventId === undefined || token === undefined
        ? undefined
        : async (orderId) => {
            const order = await api.getOrder(eventId, orderId, token);
            customer.receive(order);
            return order;
          },
    );
  }

  /** The cart's order was paid meanwhile (on the bank's page, before Back): its page, never a second order. */
  function alreadyPaid(orderId: string): void {
    keepRedirect(undefined);
    cart.clear();
    haptics.success();
    router.navigate(`${paths.order(slug, orderId)}?pagat=1`, { replace: true });
  }

  /**
   * «Pagar» on the bank's page, PAYCOMET's or Redsys's (ADR 0015, 0017): places the order with that
   * `paymentProvider` and returns the bank's page. A second «Pagar» for an order that still waits (Back from the bank's
   * page, or a reload) asks for another try on it, with a new key per try, instead of placing another; one that was
   * paid meanwhile shows its page. If the API says to pay with Stripe, nothing was created and Stripe's form takes over.
   */
  async function startRedirect(): Promise<string | undefined> {
    const current = session.event;
    const bank = onlineProvider(current, fellBack);
    // Switched to Stripe since the button showed: Stripe's form is there now.
    if (!canOrder || current === undefined || !isBankProvider(bank)) return undefined;
    remember();
    const input: OrderCreateInput = { ...body('payNow'), paymentProvider: bank };
    const signature = JSON.stringify(input);
    let step: CheckoutStep<Order>;
    try {
      step = nextCheckoutStep(pending, signature, await previousOrder(), newIdempotencyKey);
    } catch (error) {
      // What became of the order placed before can't be told (offline): placing another could make two.
      placeFailed(error);
      return undefined;
    }
    if (step.kind === 'paid') {
      alreadyPaid(step.order.id);
      return undefined;
    }
    const token = customer.token;
    if (step.kind === 'retry' && token !== undefined) {
      try {
        return (await api.paymentRedirect(current.id, step.order.id, newIdempotencyKey(), token)).url;
      } catch (error) {
        const next = afterRefusedRetry(error);
        if (next === 'paid') alreadyPaid(step.order.id);
        else if (next === 'stop') redirectFailed(error);
        // Expired or cancelled just now: a new order, below, with a new key.
        if (next !== 'place') return undefined;
      }
    }
    if (step.kind === 'place' && step.cancel !== undefined) void customer.cancel(step.cancel).catch(() => undefined);
    return placeRedirect(input, signature, step.kind === 'place' ? step.key : newIdempotencyKey());
  }

  /**
   * «Pagar amb Bizum» (docs/plan-bizum-rtp.md): places the order on Redsys as «Pagar» on the bank's page does (or takes
   * the one this cart placed before, still waiting), then sends the request to pay to `phone`. Sent: the order's page
   * waits for the approval. Otherwise BizumPay goes to Redsys's page, or says why here (no Bizum on that number); the
   * order stays, so the card, or another number, pays the same one.
   */
  async function startBizum(phone: string, again = true): Promise<BizumNext | undefined> {
    const current = session.event;
    if (!canOrder || current === undefined || !bizumHere(current, fellBack) || provider !== 'redsys') return undefined;
    remember();
    const input: OrderCreateInput = { ...body('payNow'), paymentProvider: 'redsys' };
    const signature = JSON.stringify(input);
    let step: CheckoutStep<Order>;
    try {
      step = nextCheckoutStep(pending, signature, await previousOrder(), newIdempotencyKey);
    } catch (error) {
      placeFailed(error);
      return undefined;
    }
    if (step.kind === 'paid') {
      alreadyPaid(step.order.id);
      return undefined;
    }
    let orderId: string;
    if (step.kind === 'retry') {
      orderId = step.order.id;
    } else {
      if (step.cancel !== undefined) void customer.cancel(step.cancel).catch(() => undefined);
      keepRedirect({ signature, key: step.key });
      try {
        const created = await customer.place(input, step.key);
        if (created === 'queued') return undefined;
        keepRedirect({ signature, key: step.key, orderId: created.order.id });
        orderId = created.order.id;
      } catch (error) {
        redirectFailed(error);
        return undefined;
      }
    }
    const token = customer.token;
    if (token === undefined) return undefined;
    let next: BizumNext;
    try {
      next = bizumNext(await api.bizumRequest(current.id, orderId, phone, newIdempotencyKey(), token));
    } catch (error) {
      const refusal = bizumRefusal(error);
      if (refusal !== undefined) return refusal;
      const after = step.kind === 'retry' ? afterRefusedRetry(error) : 'stop';
      if (after === 'paid') alreadyPaid(orderId);
      // Expired or cancelled just now: once more, on a new order.
      else if (after === 'place' && again) {
        keepRedirect(undefined);
        return startBizum(phone, false);
      } else redirectFailed(error);
      return undefined;
    }
    // In the bank's app now: the order's page waits for the approval, and the cart empties once it's paid. The stream
    // carries the order once it's paid, not the request itself: the page starts from the order as it is now.
    if (next.kind === 'wait') {
      // Kept before the order page reads it («Enviat al …»), as BizumPay keeps it once Bizum has it.
      rememberPhone(phone);
      await api
        .getOrder(current.id, orderId, token)
        .then((fresh) => {
          customer.receive(fresh);
        })
        .catch(() => undefined);
      router.navigate(paths.order(slug, orderId), { replace: true });
    }
    return next;
  }

  async function placeRedirect(input: OrderCreateInput, signature: string, key: string): Promise<string | undefined> {
    keepRedirect({ signature, key });
    try {
      const created = await customer.place(input, key);
      if (created === 'queued') return undefined;
      keepRedirect({ signature, key, orderId: created.order.id });
      if (created.redirect !== undefined) return created.redirect.url;
      // An API that answered with Stripe's payment instead: not this app's contract.
      haptics.error();
      toast(errorMessage(undefined, undefined, 'payment'), 'error');
      return undefined;
    } catch (error) {
      redirectFailed(error);
      return undefined;
    }
  }

  function redirectFailed(error: unknown): void {
    const fallback = providerFallback(error);
    if (fallback === undefined) {
      placeFailed(error);
      return;
    }
    // Nothing was created: the next placing gets a new key. A waiting order from before stays until Stripe's flow
    // replaces it (its signature differs, so it's cancelled there).
    if (pending?.orderId === undefined) keepRedirect(undefined);
    fellBack = true;
    if (fallback.reason === 'switched') void session.refresh();
    haptics.warning();
    announce('Paga aquí mateix');
    void tick().then(() => {
      fallbackNote?.scrollIntoView({ behavior: reduced ? 'instant' : 'smooth', block: 'center' });
      fallbackNote?.focus({ preventScroll: true });
    });
  }

  /** Why the order can't go yet, said when its button is tapped. */
  function blocked(): void {
    haptics.warning();
    // A line that sold out (or changed) since it was added: it has to go first.
    if (priced.hasProblems) toast('Treu el que ja no es pot demanar');
    else if (!destinationReady) {
      toast("Digues on ets perquè t'ho portem");
      missingPlace = true;
      placeInput?.focus();
    }
  }

  async function order(): Promise<void> {
    if (busy) return;
    if (!canOrder) {
      blocked();
      return;
    }
    if (payment === 'payNow') {
      await payer?.pay();
      return;
    }
    remember();
    setBusy(true);
    const input = body('atHandover');
    const signature = JSON.stringify(input);
    const key = pending?.signature === signature ? pending.key : newIdempotencyKey();
    pending = { signature, key };
    try {
      const result = await customer.place(input, key, { queueIfOffline: true });
      cart.clear();
      pending = undefined;
      if (result === 'queued') {
        toast("Sense connexió: l'enviarem quan tornis a tenir cobertura");
        router.navigate(paths.home(slug), { replace: true });
        return;
      }
      haptics.success();
      router.navigate(`${paths.order(slug, result.order.id)}?nova=1`, { replace: true });
    } catch (error) {
      placeFailed(error);
    } finally {
      setBusy(false);
    }
  }

  function change(key: string, delta: number, menuEntryId: string): void {
    const line = cart.lines.find((candidate) => candidate.key === key);
    const entry = session.entry(menuEntryId);
    const last = delta < 0 && line?.quantity === 1;
    const result = cart.change(key, delta, entry, (id) => session.entry(id));
    if (!result.ok) {
      haptics.warning();
      toast(`${onlyLeft(result.room)} més`);
      return;
    }
    haptics.tick();
    if (last) {
      // The line and its buttons are gone: say so, and keep the focus on the page.
      const gone = entry === undefined ? 'un producte' : cartLineName(entry, line).one;
      announce(`Tret de la cistella: ${gone}`);
      document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    }
  }

  const orderLabel = $derived.by(() => {
    if (!session.orderingOpen || payment === undefined) return 'Ara no es pot demanar';
    if (busy) return 'Enviant…';
    return payment === 'payNow'
      ? `Demanar i pagar ${eur(priced.totalCents)}`
      : `Demanar i pagar ${eur(priced.totalCents)} després`;
  });
</script>

<!-- While the card is being confirmed, the overlay is all there is: the page behind can't be reached. -->
<main class="page" inert={busy && payment === 'payNow'}>
  <header class="topbar">
    <a class="chip back" href={paths.menu(slug)} data-direction="back">
      <Icon name="back" size={18} />
      Menú
    </a>
    <h1 class="topbar-title" tabindex="-1">La cistella</h1>
    <span class="pill table-pill">{tableLabel === undefined ? 'Sense taula' : `Taula ${tableLabel}`}</span>
  </header>

  {#if event?.customerOrdering.paused === true}
    <PausedBanner
      message={event.customerOrdering.message}
      detail="Et guardem la cistella. Quan torni a obrir, podràs demanar."
    />
  {/if}

  {#if priced.count === 0}
    <section class="card empty" in:fade={{ duration: reduced ? 0 : 160 }}>
      <h2 class="disp">La cistella és buida</h2>
      <span class="sub">Tria alguna cosa del menú.</span>
      <a class="btn btn-primary" href={paths.menu(slug)}>Veure el menú</a>
    </section>
  {:else}
    <section class="card lines" aria-label="Què demanes">
      {#each priced.lines as item (item.line.key)}
        {@const named = item.entry === undefined ? undefined : cartLineName(item.entry, item.line)}
        {@const label = named?.name ?? 'Producte retirat'}
        {@const detail = pickExtras(named?.otherPicks ?? [], item.line.note)}
        <div
          class="line"
          class:repriced={repriced.has(item.line.key)}
          animate:flip={{ duration: reduced ? 0 : 200 }}
          out:slide={{ duration: reduced ? 0 : 180 }}
        >
          <Sticker
            src={item.entry === undefined
              ? PLACEHOLDER_ILLUSTRATION
              : illustrationUrl(item.entry, { variantId: item.line.variantId, optionIds: item.line.optionIds })}
            size={52}
            eager
          />
          <div class="what">
            <span class="name disp">
              {label}{#if item.entry?.alcohol === true}<AgeMark size="inline" />{/if}
            </span>
            {#if item.snapshot?.priceLabel !== undefined}
              <span class="price-label">{item.snapshot.priceLabel}</span>
            {/if}
            {#if detail !== ''}
              <span class="sub">{detail}</span>
            {/if}
            {#if item.problem !== undefined}
              <span class="sub bad" in:fade={{ duration: reduced ? 0 : 180 }}>
                {lineProblemText(item.problem, item.entry)}
              </span>
            {:else if item.snapshot !== undefined}
              <span class="price disp">{eur(item.snapshot.totalCents)}</span>
            {/if}
          </div>
          <div class="stepper">
            <button
              type="button"
              class="chip chip-icon"
              aria-label="Treure'n: {named?.one ?? 'aquest producte'}"
              onclick={() => {
                change(item.line.key, -1, item.line.menuEntryId);
              }}
            >
              <Icon name="minus" size={18} stroke={2.8} />
            </button>
            <span class="qty disp" aria-live="polite">{item.line.quantity}</span>
            <button
              type="button"
              class="chip chip-icon"
              aria-label="Afegir-ne: {named?.one ?? 'aquest producte'}"
              disabled={item.problem !== undefined}
              onclick={() => {
                change(item.line.key, 1, item.line.menuEntryId);
              }}
            >
              <Icon name="plus" size={18} stroke={2.8} />
            </button>
          </div>
        </div>
      {/each}
      <div class="total-row">
        <span class="stack">
          <span class="disp total-label">Total</span>
          <span class="sub">
            {priced.vat.length === 1
              ? `IVA inclòs (${String(priced.vat[0]?.vatRate ?? 0)} %): ${eur(vatCents)}`
              : `IVA inclòs: ${eur(vatCents)}`}
          </span>
        </span>
        <span class="disp total">{eur(priced.totalCents)}</span>
      </div>
    </section>

    <fieldset class="group">
      <legend class="h">Com t'ho donem?</legend>
      <label class="opt">
        <input
          type="radio"
          name="handover"
          value="pickup"
          bind:group={handover}
          onchange={() => {
            haptics.tick();
          }}
        />
        <span class="radio"></span>
        <span class="stack">
          <strong>Recollir a la barra</strong><span class="sub">Et cridem pel número quan sigui llesta</span>
        </span>
      </label>
      <label class="opt">
        <input
          type="radio"
          name="handover"
          value="delivery"
          bind:group={handover}
          onchange={() => {
            haptics.tick();
          }}
        />
        <span class="radio"></span>
        <span class="stack">
          <strong>
            {tableLabel === undefined || destination === 'place'
              ? "Portar-m'ho"
              : `Portar-m'ho a la taula ${tableLabel}`}
          </strong>
          <span class="sub">Un membre de Barrakudes te la porta</span>
        </span>
      </label>
      <!-- Asked for both: a pickup's is optional, so a member can bring it if they don't come (ADR 0014). -->
      <div class="where">
        {#if destination === 'table' && tableLabel !== undefined}
          {#if handover === 'pickup'}
            <span class="sub why" transition:slide={{ duration: reduced ? 0 : 200 }}>
              Si no passes, t'ho portem a la taula {tableLabel}.
            </span>
          {/if}
          <div class="row-wrap">
            <button type="button" class="chip" onclick={() => (tablesOpen = true)}>
              No és la teva taula? Canviar taula
            </button>
            <button type="button" class="chip chip-soft" onclick={() => (destination = 'place')}>
              No soc a cap taula
            </button>
          </div>
        {:else}
          <label class="lbl">
            {#if handover === 'pickup'}
              <span>On seràs? <span class="soft">(opcional)</span></span>
            {:else}
              <span>On ets?</span>
            {/if}
            <input
              class="field"
              maxlength="80"
              placeholder="Al costat de l'escenari, amb samarreta groga…"
              aria-required={handover === 'delivery'}
              aria-invalid={handover === 'delivery' && missingPlace && placeText === ''}
              aria-describedby={handover === 'pickup' ? 'pickup-why' : undefined}
              bind:this={placeInput}
              bind:value={place}
            />
          </label>
          {#if handover === 'pickup'}
            <span class="sub why" id="pickup-why" transition:slide={{ duration: reduced ? 0 : 200 }}>
              Si no passes, t'ho portem.
            </span>
          {/if}
          <button type="button" class="chip" onclick={() => (tablesOpen = true)}>Triar taula</button>
        {/if}
      </div>
    </fieldset>

    <label class="lbl">
      <span>Com et cridem? <span class="soft">(opcional)</span></span>
      <input class="field" placeholder="El teu nom" autocomplete="given-name" maxlength="40" bind:value={name} />
    </label>

    <fieldset class="group">
      <legend class="h">Com pagues?</legend>
      <label class="opt">
        <input
          type="radio"
          name="pay"
          value="payNow"
          disabled={!cardsOn}
          bind:group={choice}
          onchange={() => {
            haptics.tick();
          }}
        />
        <span class="radio"></span>
        <span class="stack">
          <strong>Pagar ara</strong>
          <span class="sub" class:bad={!cardsOn}>
            {!cardsOn
              ? 'Ara no es pot pagar amb el mòbil'
              : liveProvider === 'redsys' && bizumHere(event, fellBack)
                ? 'Bizum o targeta'
                : isBankProvider(liveProvider)
                  ? BANK_METHODS[liveProvider]
                  : 'Apple Pay, Google Pay o targeta, aquí mateix'}
          </span>
        </span>
      </label>
      <label class="opt">
        <input
          type="radio"
          name="pay"
          value="atHandover"
          disabled={!laterAllowed}
          bind:group={choice}
          onchange={() => {
            haptics.tick();
          }}
        />
        <span class="radio"></span>
        <span class="stack">
          <strong>{handover === 'delivery' ? "Pagar quan m'ho portin" : 'Pagar en recollir-la'}</strong>
          <span class="sub" class:bad={!laterAllowed}>{laterReason}</span>
        </span>
      </label>
      {#if event !== undefined}
        <span class="sub tiny">
          Sense pagar, pots tenir {event.unpaidOrderLimits.maxOpenOrders === 1
            ? '1 comanda oberta'
            : `${String(event.unpaidOrderLimits.maxOpenOrders)} comandes obertes`}, de {eur(
            event.unpaidOrderLimits.maxTotalCents,
          )} com a màxim.
        </span>
      {/if}
    </fieldset>

    {#if payment === 'payNow' && provider === 'stripe' && event?.stripe !== undefined}
      <div class="stripe" transition:slide={{ duration: reduced ? 0 : 220 }}>
        {#if fellBack}
          <p class="fallback" tabindex="-1" bind:this={fallbackNote} in:fade={{ duration: reduced ? 0 : 180 }}>
            <Icon name="card" size={20} stroke={2.4} /> Paga aquí mateix.
          </p>
        {/if}
        <Payer
          bind:this={payer}
          publishableKey={event.stripe.publishableKey}
          captureMethod={event.stripe.captureMethod}
          paymentMethodConfiguration={event.stripe.paymentMethodConfiguration}
          amountCents={priced.totalCents}
          disabled={!canOrder}
          {createIntent}
          returnUrl={() =>
            `${location.origin}${pending?.orderId === undefined ? paths.home(slug) : paths.order(slug, pending.orderId)}`}
          onPaid={paid}
          onError={(message: string) => {
            haptics.error();
            toast(message, 'error');
          }}
          onBusy={(value: boolean) => {
            setBusy(value);
            if (value) announce('Confirmant el pagament…');
            // The page was inert while paying, so the focus fell off it: back to the order button.
            else if (document.activeElement === document.body) orderButton?.focus();
          }}
          sellerName={event.seller?.name ?? event.name}
        />
      </div>
    {/if}

    {#if event !== undefined}
      <SaleTerms {event} totalCents={priced.totalCents} {vatCents} />
    {/if}

    {#if payment === 'payNow' && bizumFirst}
      <section class="card bizum-first" aria-label="Pagar ara" transition:slide={{ duration: reduced ? 0 : 220 }}>
        <BizumPay
          amountCents={priced.totalCents}
          disabled={!canOrder}
          start={(phone: string) => startBizum(phone)}
          onblocked={blocked}
          onbusy={setBusy}
          oncard={() => {
            cardButton?.querySelector('button')?.focus();
          }}
        />
      </section>
      <div class="card-way" bind:this={cardButton}>
        <RedirectPay
          bank="redsys"
          variant="secondary"
          label="Pagar amb targeta"
          how="A la pàgina segura del Banc Sabadell."
          amountCents={priced.totalCents}
          disabled={!canOrder}
          start={startRedirect}
          onblocked={blocked}
          onbusy={setBusy}
        />
      </div>
    {:else if payment === 'payNow' && isBankProvider(provider)}
      <RedirectPay
        bank={provider}
        amountCents={priced.totalCents}
        disabled={!canOrder}
        start={startRedirect}
        onblocked={blocked}
        onbusy={setBusy}
      />
    {:else}
      <button
        type="button"
        class="btn btn-primary order"
        aria-disabled={!canOrder || busy}
        bind:this={orderButton}
        onclick={() => void order()}
      >
        {orderLabel}
      </button>
    {/if}
  {/if}
</main>

{#if busy && payment === 'payNow' && provider === 'stripe'}
  <div class="placing" transition:fade={{ duration: reduced ? 0 : 150 }}>
    <span class="placing-icon"><Icon name="card" size={50} stroke={2} /></span>
    <span class="disp placing-title">Confirmant el pagament…</span>
    <span class="sub">{eur(priced.totalCents)}</span>
  </div>
{/if}

{#if tablesOpen}
  <TableSheet onclose={() => (tablesOpen = false)} />
{/if}

<style>
  .back {
    padding: 0 16px 0 12px;
  }

  .table-pill {
    padding: 6px 12px;
    background: var(--cat-beer);
    color: var(--text);
    font-size: 0.875rem;
    line-height: 1.125rem;
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 22px 18px;
    text-align: center;
  }

  .empty h2 {
    font-size: 1.625rem;
    font-weight: 800;
  }

  .empty .btn {
    width: 100%;
  }

  .lines {
    padding: 4px 16px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 0;
    border-bottom: 2px dashed var(--line);
  }

  .what {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .name {
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.15;
  }

  .price {
    font-size: 0.9375rem;
    font-weight: 700;
  }

  .bad {
    color: var(--bad-text);
  }

  .stepper {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-pill);
    background: var(--surface-2);
  }

  .stepper .chip:disabled {
    text-decoration: none;
  }

  .qty {
    min-width: 26px;
    font-size: 1.25rem;
    font-weight: 800;
    text-align: center;
  }

  .total-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 0;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .stack strong {
    font-size: 1rem;
    font-weight: 800;
  }

  .total-label {
    font-size: 1.1875rem;
    font-weight: 700;
  }

  .total {
    font-size: 2rem;
    font-weight: 800;
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 10px;
    padding: 0;
  }

  .where {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 10px;
  }

  .where .lbl {
    width: 100%;
  }

  .why {
    font-weight: 700;
  }

  .row-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* These chips say more than a word, so they wrap instead of running off a narrow or zoomed screen. */
  .row-wrap .chip,
  .where > .chip {
    padding-block: 8px;
    font-size: 0.875rem;
    text-align: center;
    white-space: normal;
  }

  .soft {
    color: var(--text-2);
    font-weight: 700;
  }

  .tiny {
    font-size: 0.75rem;
  }

  .order {
    min-height: 60px;
    font-size: 1.125rem;
  }

  .bizum-first {
    padding: 16px;
  }

  .stripe {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  /* The bank couldn't take it: Stripe's form, here on the page, does. */
  .fallback {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
    padding: 10px 14px;
    border-radius: var(--radius-tile);
    background: var(--info-bg);
    color: var(--text);
    font-weight: 800;
  }

  .placing {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 0 24px;
    background: color-mix(in srgb, var(--bg) 94%, transparent);
    text-align: center;
  }

  .placing-icon {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 104px;
    height: 104px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: var(--shadow);
    color: var(--primary);
    animation: pulse 1.2s ease-in-out infinite;
  }

  .placing-title {
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.1;
  }

  @keyframes pulse {
    50% {
      transform: scale(1.06);
    }
  }
</style>
