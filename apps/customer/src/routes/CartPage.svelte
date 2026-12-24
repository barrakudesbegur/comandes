<script lang="ts" module>
  import { z } from 'zod';

  import {
    handoverPaymentFor,
    isLater,
    lastMethod,
    methodNote,
    PAY_METHODS,
    payFirstNote,
    type PayMethod,
    payMethods,
    pickMethod,
    rememberMethod,
  } from '../lib/pay-method.ts';

  /** The form, kept across an update reload (lib/updater.ts): the page comes back as it was left. */
  const Draft = z.object({
    handover: z.enum(['pickup', 'delivery']),
    destination: z.enum(['table', 'place']),
    place: z.string(),
    name: z.string(),
    // One kept by a build from before these methods: the rest of the form still counts.
    choice: z.enum(PAY_METHODS).optional().catch(undefined),
    cashCents: z.int().positive().optional().catch(undefined),
    fellBack: z.boolean(),
  });
</script>

<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { flip } from 'svelte/animate';
  import { prefersReducedMotion } from 'svelte/motion';
  import { fade, slide } from 'svelte/transition';

  import { asksCashAmount, cents, DEFAULT_ASK_CASH_AMOUNT, sumCents } from '@comandes/domain';

  import AgeMark from '../components/AgeMark.svelte';
  import Icon from '../components/Icon.svelte';
  import PausedBanner from '../components/PausedBanner.svelte';
  import BizumPay from '../components/payment/BizumPay.svelte';
  import CardForm from '../components/payment/CardForm.svelte';
  import Payer from '../components/payment/Payer.svelte';
  import PayMethodCards from '../components/payment/PayMethodCards.svelte';
  import RedirectPay from '../components/payment/RedirectPay.svelte';
  import SavedCardChoice from '../components/payment/SavedCardChoice.svelte';
  import SavedCardPay from '../components/payment/SavedCardPay.svelte';
  import SaleTerms from '../components/SaleTerms.svelte';
  import Sticker from '../components/Sticker.svelte';
  import TableSheet from '../components/TableSheet.svelte';
  import {
    api,
    ApiProblem,
    newIdempotencyKey,
    type Order,
    type OrderCreated,
    type OrderCreateInput,
  } from '../lib/api/index.ts';
  import { lineProblemText } from '../lib/availability.ts';
  import {
    BANKS,
    isBankProvider,
    type OnlineProvider,
    onlineProvider,
    providerFallback,
    rememberReturn,
  } from '../lib/bank-page.ts';
  import { type BizumNext, bizumHere, bizumNext, bizumRefusal, rememberPhone } from '../lib/bizum.ts';
  import { type CardFormRef, formRefusal, payOrderWithCard, type TypedCard } from '../lib/card-form.svelte.ts';
  import { cardFormHere, type CardFormNext, cardFormNext, REFUSED_TEXT } from '../lib/card-form.ts';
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
  import { keptCardFailed, savedCards } from '../lib/saved-card.svelte.ts';
  import { type SavedCardNext, savedCardNext, savedCardRefusal, savedCardsHere } from '../lib/saved-card.ts';
  import { readItem, writeItem } from '../lib/storage.ts';
  import { announce, toast } from '../lib/toasts.svelte.ts';
  import { holdUpdatesWhile, keepForUpdate, takeKept } from '../lib/updater.ts';

  const event = $derived(session.event);
  /** «Amb què pagaràs?» here too, as they pick cash: the managers' call (`askCashAmount`). */
  const asksCash = $derived(asksCashAmount(event?.askCashAmount ?? DEFAULT_ASK_CASH_AMOUNT, 'beforeOrdering'));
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
  /**
   * The way to pay they picked here, or the one this phone used last; none yet on a first order, which starts on the
   * first offered, Bizum where there is one: our preferred way (the user, 18 Dec), so the cart never shows «Com pagues?»'s
   * first step.
   */
  let choice = $state<PayMethod | undefined>(draft?.choice ?? lastMethod());
  /** «Amb què pagaràs?», with «Efectiu»: what they'll hand over, in all. */
  let cashCents = $state<number | undefined>(draft?.cashCents);
  let busy = $state(false);
  let tablesOpen = $state(false);
  /**
   * What the one button calls. A ref each: when a manager switches providers, the new form is there before the old one
   * goes, and a shared ref would be emptied by the one going.
   */
  let bizumForm: { pay: () => Promise<void> } | undefined = $state();
  let stripeForm: { pay: () => Promise<void> } | undefined = $state();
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

  /** Bizum from our own page while Redsys takes requests to pay (docs/plan-bizum-rtp.md). */
  const methods = $derived(payMethods(provider, bizumHere(event, fellBack)));
  const method = $derived(pickMethod(methods, choice));
  const payment = $derived<'payNow' | 'atHandover'>(isLater(method) ? 'atHandover' : 'payNow');
  /** A member brings it: a delivery, or a pickup that says where they'll be (the floor is told so). */
  const comesToYou = $derived(
    handover === 'delivery' || (destination === 'table' ? session.tableId !== undefined : place.trim() !== ''),
  );
  const pickedNote = $derived(methodNote(method, provider, comesToYou));
  /** The card on Redsys's events that keep cards (lib/saved-card.ts): the one kept before, or keeping this one. */
  const savedHere = $derived(provider === 'redsys' && savedCardsHere(event, fellBack));
  const cardHere = $derived(savedHere && (method === 'card' || method === 'phone'));
  const kept = $derived(savedHere ? savedCards.card(event?.id, customer.token) : undefined);
  let useKept = $state(true);
  /** «Recorda-la per a la propera»: for this payment only, so never kept with the form across an update. */
  let saveCard = $state(false);
  /** A card is kept: its two rows («···4242» or «Una altra targeta») say where each pays, so no line above them. */
  const hasKept = $derived(cardHere && kept !== undefined && kept !== null);
  /** Paying with the kept card, in one tap: its button instead of the bank's page. */
  const keptCard = $derived(cardHere && useKept && kept !== undefined && kept !== null ? kept : undefined);
  /**
   * «Targeta» typed here, in Redsys's frame (lib/card-form.ts), unless the kept card pays. If the frame can't work here it
   * says so (`failed`), and everything goes back to the bank's page.
   */
  let cardForm: CardFormRef | undefined = $state();
  let formPhase = $state<'loading' | 'ready' | 'failed'>('loading');
  const formHere = $derived(
    provider === 'redsys' && method === 'card' && cardFormHere(event, fellBack) && formPhase !== 'failed',
  );
  const typesHere = $derived(formHere && keptCard === undefined);
  /** The card is to be kept: by the bank's page, or typed here. */
  const savesCard = $derived(cardHere && kept === null && saveCard);
  /** Paid later, and collected before it's prepared (ADR 0018): said before they order. */
  const firstNote = $derived(
    event === undefined
      ? undefined
      : payFirstNote(
          event.payFirst,
          { totalCents: cents(priced.totalCents), openUnpaidBalances: openUnpaidBalances(customer.list) },
          comesToYou,
        ),
  );

  const placeText = $derived(place.trim());
  const destinationReady = $derived(
    handover === 'pickup' || (destination === 'table' ? session.tableId !== undefined : placeText !== ''),
  );
  const canOrder = $derived(
    session.orderingOpen && event?.seller !== undefined && priced.count > 0 && !priced.hasProblems && destinationReady,
  );

  function body(paymentChoice: 'payNow' | 'atHandover'): OrderCreateInput {
    const trimmedName = name.trim();
    return {
      lines: orderLines(priced),
      // Where they are, for a pickup too when they said: if they don't come, a member brings it (ADR 0014).
      handover: handoverInput(handover, { destination, tableId: session.tableId, place }),
      paymentChoice,
      // How they'll pay at handover, said with the order: the member comes prepared.
      ...(paymentChoice === 'atHandover' && isLater(method)
        ? {
            handoverPayment: handoverPaymentFor(
              method,
              cashCents === undefined || !asksCash ? undefined : cents(cashCents),
            ),
          }
        : {}),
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
  let pending:
    { signature: string; key: string; orderId?: string; clientSecret?: string; saveCard?: boolean } | undefined =
    readCheckout(session.slug ?? '');

  /**
   * No update reload in place while paying, nor after a declined card: Stripe's order and its PaymentIntent are only
   * in `pending`, and a reload would place a second order (the first would hold its stock until it expires). Leaving the
   * page drops them anyway, so a page change still reloads. A bank's are on the phone (lib/checkout.ts).
   */
  holdUpdatesWhile(() => busy || pending?.clientSecret !== undefined);
  keepForUpdate('cart', () => ({ handover, destination, place, name, choice, cashCents, fellBack }));

  /** The pending order on a bank's page, also on the phone. */
  function keepRedirect(
    value: { signature: string; key: string; orderId?: string; saveCard?: boolean } | undefined,
  ): void {
    pending = value;
    writeCheckout(slug, value);
  }

  /**
   * The order input for a placing with `key`, asking to keep the card with `save`. The signature leaves `saveCard` out,
   * so ticking it never makes a new order; a key sent before says what it said then, or the API would refuse the key.
   */
  function placing(input: OrderCreateInput, key: string, save: boolean): OrderCreateInput {
    const saveIt = pending?.key === key ? pending.saveCard === true : save;
    return saveIt ? { ...input, saveCard: true } : input;
  }

  function remember(): void {
    writeItem('name', name.trim() === '' ? undefined : name.trim());
    rememberMethod(method);
  }

  function placeFailed(error: unknown): void {
    haptics.error();
    toast(
      errorMessage(error, (id) => session.name(id)),
      'error',
    );
    if (error instanceof ApiProblem) {
      if (error.code === 'unpaidLimitReached') choice = methods[0];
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
      BANKS.some((bank) => pending?.signature === JSON.stringify({ ...input, paymentProvider: bank }))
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
    // Until Stripe's word reaches the order, its page says «Confirmant el pagament…», never «Falta pagar-la».
    if (orderId !== undefined) rememberReturn(orderId, { outcome: 'ok', at: Date.now() });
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
    // «Recorda-la»: Redsys's page keeps the card it's paid with.
    const save = bank === 'redsys' && savesCard;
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
        return (await api.paymentRedirect(current.id, step.order.id, newIdempotencyKey(), token, save)).url;
      } catch (error) {
        const next = afterRefusedRetry(error);
        if (next === 'wait') waitFor(step.order.id);
        else if (next === 'paid') alreadyPaid(step.order.id);
        else if (next === 'stop') redirectFailed(error);
        // Expired or cancelled just now: a new order, below, with a new key.
        if (next !== 'place') return undefined;
      }
    }
    if (step.kind === 'place' && step.cancel !== undefined) void customer.cancel(step.cancel).catch(() => undefined);
    return placeRedirect(input, signature, step.kind === 'place' ? step.key : newIdempotencyKey(), save);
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
    const placed = await redsysOrder();
    const token = customer.token;
    if (placed === undefined || token === undefined) return undefined;
    const { orderId } = placed;
    let next: BizumNext;
    try {
      next = bizumNext(await api.bizumRequest(current.id, orderId, phone, newIdempotencyKey(), token));
    } catch (error) {
      const refusal = bizumRefusal(error);
      if (refusal !== undefined) return refusal;
      return againAfter(error, placed, again) ? startBizum(phone, false) : undefined;
    }
    // In the bank's app now: the order's page waits for the approval, and the cart empties once it's paid. The stream
    // carries the order once it's paid, not the request itself: the page starts from the order as it is now.
    if (next.kind === 'wait') {
      // Kept before the order page reads it («Enviat al …»), as BizumPay keeps it once Bizum has it.
      rememberPhone(phone, current.endsAt);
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

  /**
   * «Demanar i pagar … amb ···1234» (lib/saved-card.ts): places the order on Redsys as Bizum does (or takes the one
   * this cart placed before, still waiting), then pays it with the kept card. Paid: the order's page. On its way
   * (Redsys didn't answer in time): the order's page waits for it, and nothing charges again. The bank wants them to
   * confirm: Redsys's page, and back as from any bank's page. Refused: the bank's page is the way now, for the same
   * order.
   */
  async function startSavedCard(again = true): Promise<string | undefined> {
    const current = session.event;
    if (!canOrder || current === undefined || keptCard === undefined) return undefined;
    remember();
    const placed = await redsysOrder();
    const token = customer.token;
    if (placed === undefined || token === undefined) return undefined;
    let next: SavedCardNext;
    try {
      next = savedCardNext(await savedCards.pay(current.id, placed.orderId, token));
    } catch (error) {
      const refusal = savedCardRefusal(error);
      if (refusal !== undefined) {
        cardFailed(refusal, current.id, token);
        return undefined;
      }
      return againAfter(error, placed, again) ? startSavedCard(false) : undefined;
    }
    switch (next.kind) {
      case 'leave':
        return next.url;
      case 'paid':
        // Until the stream says so too, its page says «Confirmant el pagament…», never «Falta pagar-la».
        rememberReturn(placed.orderId, { outcome: 'ok', at: Date.now() });
        alreadyPaid(placed.orderId);
        return undefined;
      case 'wait':
        waitFor(placed.orderId);
        return undefined;
      case 'refused':
      case 'gone':
        cardFailed(next, current.id, token);
        return undefined;
    }
  }

  /** A card is being charged for the order, and nobody knows yet: its page says «Confirmant el pagament…» until it's settled. */
  function waitFor(orderId: string): void {
    rememberReturn(orderId, { outcome: 'ok', at: Date.now(), charge: true });
    router.navigate(paths.order(slug, orderId), { replace: true });
  }

  /** The card typed here, for the tap that's paying: asked for before the page is covered, since it may be incomplete. */
  let typedCard: TypedCard | undefined;
  let bankForm: { pay: () => Promise<void> } | undefined = $state();
  async function askForCard(): Promise<boolean> {
    const card = cardForm === undefined ? 'bank' : await cardForm.typed();
    typedCard = card === 'bank' ? undefined : card;
    if (card === 'bank') payOnBank();
    return typedCard !== undefined;
  }

  /** The frame can't take the card: its place is the bank's page's button now, and this tap goes on with it. */
  function payOnBank(): void {
    setTimeout(() => void bankForm?.pay());
  }

  /**
   * «Demanar i pagar …» with the card typed here (lib/card-form.ts): places the order on Redsys as the kept card does,
   * then pays it.
   */
  async function startTypedCard(again = true): Promise<string | undefined> {
    const current = session.event;
    if (!canOrder || current === undefined || typedCard === undefined) return undefined;
    remember();
    const save = savesCard;
    const placed = await redsysOrder();
    const token = customer.token;
    if (placed === undefined || token === undefined) return undefined;
    let next: CardFormNext;
    try {
      next = cardFormNext(await payOrderWithCard(current.id, placed.orderId, typedCard, save, token));
    } catch (error) {
      const refusal = formRefusal(error);
      if (refusal === undefined) return againAfter(error, placed, again) ? startTypedCard(false) : undefined;
      if (refusal === 'changed') {
        redirectFailed(error);
        cardForm?.renew();
        return undefined;
      }
      if (refusal === 'off') {
        cardForm?.fail();
        void session.refresh();
        payOnBank();
        return undefined;
      }
      haptics.error();
      cardForm?.renew('Torna a escriure la targeta.');
      return undefined;
    }
    switch (next.kind) {
      case 'leave':
        return next.url;
      case 'paid':
        rememberReturn(placed.orderId, { outcome: 'ok', at: Date.now() });
        alreadyPaid(placed.orderId);
        return undefined;
      case 'wait':
        waitFor(placed.orderId);
        return undefined;
      case 'refused':
        // The order waits for another card: the form is empty again, for the same one.
        haptics.warning();
        toast(REFUSED_TEXT);
        cardForm?.renew();
        return undefined;
    }
  }

  /** The kept card couldn't pay: the bank's page, with its button focused, for the same order. */
  function cardFailed(
    next: Extract<SavedCardNext, { kind: 'refused' | 'gone' }>,
    eventId: string,
    token: string,
  ): void {
    keptCardFailed(next, eventId, token);
    useKept = false;
    focusBank = true;
  }

  /** The bank's button takes the focus once the page wakes up from paying (it's inert meanwhile). */
  let focusBank = $state(false);
  $effect(() => {
    if (!focusBank || busy || orderButton === undefined) return;
    orderButton.focus();
    focusBank = false;
  });

  /**
   * The cart's order on Redsys, for Bizum from our own page or the kept card: the one this cart placed before and still
   * waiting (`retried`), or a new one, placed as «Pagar» on the bank's page does (the bank's page it comes with is left
   * unused: the payment that follows supersedes it). `undefined`: nothing to pay, and it said why (paid meanwhile, or
   * it failed).
   */
  async function redsysOrder(): Promise<{ readonly orderId: string; readonly retried: boolean } | undefined> {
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
    if (step.kind === 'retry') return { orderId: step.order.id, retried: true };
    if (step.cancel !== undefined) void customer.cancel(step.cancel).catch(() => undefined);
    const created = await placeForBank(input, signature, step.key, false);
    return created === undefined ? undefined : { orderId: created.order.id, retried: false };
  }

  /**
   * A payment on the cart's Redsys order refused: `true` to start once more on a new order (it expired or was cancelled
   * just now, and this is the first time); otherwise the paid order shows, or it says why.
   */
  function againAfter(error: unknown, placed: { readonly orderId: string; readonly retried: boolean }, again: boolean) {
    const after = placed.retried ? afterRefusedRetry(error) : 'stop';
    if (after === 'wait') waitFor(placed.orderId);
    else if (after === 'paid') alreadyPaid(placed.orderId);
    else if (after === 'place' && again) {
      keepRedirect(undefined);
      return true;
    } else redirectFailed(error);
    return false;
  }

  /** Places the cart's order to pay on a bank, kept on the phone as it goes. `undefined`: it said why. */
  async function placeForBank(
    input: OrderCreateInput,
    signature: string,
    key: string,
    save: boolean,
  ): Promise<OrderCreated | undefined> {
    const placed = placing(input, key, save);
    const saved = placed.saveCard === true ? { saveCard: true } : {};
    keepRedirect({ signature, key, ...saved });
    try {
      const created = await customer.place(placed, key);
      if (created === 'queued') return undefined;
      keepRedirect({ signature, key, orderId: created.order.id, ...saved });
      return created;
    } catch (error) {
      redirectFailed(error);
      return undefined;
    }
  }

  async function placeRedirect(
    input: OrderCreateInput,
    signature: string,
    key: string,
    save: boolean,
  ): Promise<string | undefined> {
    const created = await placeForBank(input, signature, key, save);
    if (created === undefined) return undefined;
    if (created.redirect !== undefined) return created.redirect.url;
    // An API that answered with Stripe's payment instead: not this app's contract.
    haptics.error();
    toast(errorMessage(undefined, undefined, 'payment'), 'error');
    return undefined;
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

  /**
   * This very cart's order, placed to pay on the phone and still waiting for it (they came back from the bank's page):
   * paying later is for that one, or there would be two. One from a cart that changed since is cancelled. Offline it
   * can't be told, so a new one is placed, as ever: the old one expires by itself.
   */
  async function waitingOrder(): Promise<Order | undefined> {
    const kept = pending;
    const previous = await previousOrder().catch(() => undefined);
    if (kept === undefined || previous === undefined || checkoutOutcome(previous) === 'closed') return undefined;
    const input = body('payNow');
    const same = [input, ...BANKS.map((paymentProvider) => ({ ...input, paymentProvider }))].some(
      (candidate) => JSON.stringify(candidate) === kept.signature,
    );
    if (same) return previous;
    if (previous.status === 'awaitingPayment') void customer.cancel(previous).catch(() => undefined);
    return undefined;
  }

  async function payWaitingLater(waiting: Order): Promise<void> {
    if (checkoutOutcome(waiting) === 'paid') {
      alreadyPaid(waiting.id);
      return;
    }
    try {
      const placed = await customer.payAtHandover(waiting);
      if (placed === undefined) return;
      const paidMeanwhile = placed.money.balanceCents === 0;
      keepRedirect(undefined);
      cart.clear();
      haptics.success();
      router.navigate(`${paths.order(slug, placed.id)}?${paidMeanwhile ? 'pagat' : 'nova'}=1`, { replace: true });
    } catch (error) {
      // It expired just now: the next tap places a new one.
      if (afterRefusedRetry(error) === 'place') keepRedirect(undefined);
      placeFailed(error);
    }
  }

  async function order(): Promise<void> {
    if (busy) return;
    if (!canOrder) {
      blocked();
      return;
    }
    if (payment === 'payNow') {
      await (method === 'bizum' ? bizumForm : stripeForm)?.pay();
      return;
    }
    remember();
    setBusy(true);
    const waiting = await waitingOrder();
    if (waiting !== undefined) {
      try {
        await payWaitingLater(waiting);
      } finally {
        setBusy(false);
      }
      return;
    }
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

  /** The one button says it: ordering means paying (domain.md, art. 98.2 LGDCU), how much and how. */
  const orderLabel = $derived.by(() => {
    if (!session.orderingOpen) return 'Ara no es pot demanar';
    if (busy) return 'Enviant…';
    const ordering = `Demanar i pagar ${eur(priced.totalCents)}`;
    switch (method) {
      case 'bizum':
        return `${ordering} amb Bizum`;
      case 'card':
        return `${ordering} amb targeta`;
      case 'phone':
        return ordering;
      case 'cash':
      case 'terminal':
        return `${ordering} ${handover === 'delivery' ? 'en rebre-la' : 'en recollir-la'}`;
    }
  });
</script>

<!-- The card typed here (ADR 0021): under the kept card's rows, or over «Recorda-la». -->
{#snippet typedHere()}
  {#if event !== undefined}
    <CardForm bind:this={cardForm} eventId={event.id} bind:phase={formPhase} />
  {/if}
{/snippet}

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

    <section class="group" aria-labelledby="pay-title">
      <h2 class="h" id="pay-title">Com pagues?</h2>
      <PayMethodCards
        {methods}
        picked={method}
        name="pay"
        labelledby="pay-title"
        describedby={pickedNote === '' || hasKept || formHere ? undefined : 'pay-note'}
        {comesToYou}
        onpick={(way: PayMethod) => {
          choice = way;
          if (isLater(way) && firstNote !== undefined) announce(firstNote);
        }}
      >
        {#if method === 'bizum'}
          <BizumPay
            bind:this={bizumForm}
            bare
            amountCents={priced.totalCents}
            disabled={!canOrder}
            start={(phone: string) => startBizum(phone)}
            onblocked={blocked}
            onbusy={setBusy}
            oncard={() => {
              haptics.tick();
              choice = 'card';
              void tick().then(() => orderButton?.focus());
            }}
          />
        {:else if pickedNote !== '' && !hasKept && !formHere}
          {#key method}
            <p class="pay-note" id="pay-note" in:fade={{ duration: reduced ? 0 : 160 }}>{pickedNote}</p>
          {/key}
        {/if}
        {#if cardHere}
          <SavedCardChoice card={kept} bind:useKept bind:save={saveCard} form={formHere ? typedHere : undefined} />
        {:else if formHere}
          {@render typedHere()}
        {/if}
        {#if isLater(method) && firstNote !== undefined}
          <p class="first-note" transition:slide={{ duration: reduced ? 0 : 200 }}>{firstNote}</p>
        {/if}
        {#if method === 'cash' && asksCash}
          <!-- Fetched when cash is picked: the first load stays under its budget. -->
          {#await import('../components/payment/BillsPicker.svelte') then { default: BillsPicker }}
            <div transition:slide={{ duration: reduced ? 0 : 220 }}>
              <BillsPicker
                owedCents={cents(priced.totalCents)}
                value={cashCents === undefined ? undefined : cents(cashCents)}
                onchange={(total: number | undefined) => (cashCents = total)}
              />
            </div>
          {/await}
        {/if}
      </PayMethodCards>
    </section>

    <!-- After the list, not inside it: a whole card form would push «Pagar quan m'ho portin» out of sight. -->
    {#if method === 'phone' && provider === 'stripe' && event?.stripe !== undefined}
      <div class="stripe" transition:slide={{ duration: reduced ? 0 : 220 }}>
        {#if fellBack}
          <p class="fallback" tabindex="-1" bind:this={fallbackNote} in:fade={{ duration: reduced ? 0 : 180 }}>
            <Icon name="card" size={20} stroke={2.4} /> Paga aquí mateix.
          </p>
        {/if}
        <Payer
          bind:this={stripeForm}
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

    <!-- The small print only, the last thing before the button: the total is under the lines, and the button says it. -->
    {#if event !== undefined}
      <SaleTerms {event} />
    {/if}

    {#if keptCard !== undefined || typesHere}
      <SavedCardPay
        bind:button={orderButton}
        card={keptCard}
        {...keptCard === undefined ? { ready: askForCard } : {}}
        amountCents={priced.totalCents}
        lead="Demanar i pagar {eur(priced.totalCents)}"
        label={session.orderingOpen ? undefined : 'Ara no es pot demanar'}
        disabled={!canOrder}
        start={() => (keptCard === undefined ? startTypedCard() : startSavedCard())}
        onblocked={blocked}
        onbusy={setBusy}
      />
    {:else if (method === 'card' || method === 'phone') && isBankProvider(provider)}
      <RedirectPay
        bind:this={bankForm}
        bind:button={orderButton}
        bank={provider}
        amountCents={priced.totalCents}
        label={session.orderingOpen ? orderLabel : 'Ara no es pot demanar'}
        how=""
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

  .order {
    min-height: 60px;
    font-size: 1.125rem;
    text-wrap: balance;
  }

  .pay-note {
    margin: 0;
    color: var(--text-2);
    font-weight: 700;
  }

  .first-note {
    margin: 0;
    font-weight: 800;
    text-wrap: pretty;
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
