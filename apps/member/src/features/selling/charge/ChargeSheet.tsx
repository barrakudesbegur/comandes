import { useQuery } from '@tanstack/react-query';
import { getRandomBytes } from 'expo-crypto';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';

import {
  cents,
  createIdFactory,
  formatEur,
  parseId,
  UNNAMED_MEMBER_ID,
  ZERO_CENTS,
  type Cents,
  type MemberId,
  type OrderId,
  type PaymentId,
} from '@comandes/domain';

import {
  errorMessage,
  getActingMember,
  isApiError,
  logApiError,
  meQuery,
  newIdempotencyKey,
  queryClient,
  useOnline,
  useOptimisticMutation,
  type Order,
} from '@/api';
import { saidTender } from '@/features/orders/paying';
import { PayingLine } from '@/features/orders/PayingLine';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { useDeviceCashBox } from '@/shell/cash-box';
import { t } from '@/strings';
import { Button, confirm, Sheet, Text } from '@/ui';
import { toast } from '@/ui/toast-store';

import { usePricing } from '../data/hooks.ts';
import { sellingCollaboratorsQuery, sellingOrderQuery, sellingRosterQuery } from '../data/queries.ts';
import {
  cancelCardIntent,
  cancelCardPayment,
  giveAwayOrder,
  issuePayLink,
  noteCardPaid,
  placeOrder,
  saleProblemMessage,
  startCardPayment,
  takePayment,
  type ChargeTarget,
  type StartCardPaymentResult,
} from '../mutations.ts';
import { s } from '../strings.ts';
import {
  progressPercent,
  stripeAppFallback,
  tapAvailability,
  TapError,
  useTapToPay,
  type TapCard,
} from '../tap-to-pay/context.ts';
import { EducationSteps } from '../tap-to-pay/EducationSteps.tsx';
import { permissionsToAsk } from '../tap-to-pay/intro.ts';
import { askLocationPermission, locationStatus } from '../tap-to-pay/location.ts';
import { LocationPreAlert } from '../tap-to-pay/LocationPreAlert.tsx';
import { appInForeground, notifyNotCharged } from '../tap-to-pay/notify.ts';
import {
  RECEIPT_MERCHANT,
  receiptLinesFromOrder,
  receiptLinesFromSale,
  receiptText,
  type Receipt,
  type ReceiptResult,
} from '../tap-to-pay/receipt.ts';
import { ReceiptPanel } from '../tap-to-pay/ReceiptPanel.tsx';
import { tapFailure } from '../tap-to-pay/tap-errors.ts';
import { TAP_TO_PAY_NAME } from '../tap-to-pay/tap-name.ts';
import {
  cashSummary,
  chargeAmount,
  chargeStep,
  chargeReducer,
  isBusy,
  tapInFlight,
  tapTeardown,
  methodStates,
  type ChargeEvent,
  type ChargeMethod,
  type ChargeState,
} from './charge-machine.ts';
import { giveAwayChoice, givenToLabel } from './give-away.ts';
import { GiveAwayPanel } from './GiveAwayPanel.tsx';
import { openStripeApp, STRIPE_APP_PLATFORM } from './open-stripe-app.ts';
import { giveAwayLines } from './order-patch.ts';
import {
  AmountCard,
  CashPanel,
  MethodsPanel,
  PartPanel,
  QrPanel,
  StripeAppPanel,
  SuccessPanel,
  TapPanel,
  TapPreparingPanel,
  TerminalPanel,
} from './panels.tsx';
import { ChargedNotRecorded, INITIALIZING_AFTER_MS, wantsPreparedCard, type PreparedCard } from './prepared-card.ts';
import { giveAwaySaleOrder, saleHandoff, saleOrder, type Sale } from './sale.ts';
import { stripeAppNote } from './stripe-app.ts';
import { usePreparedCard } from './use-prepared-card.ts';

export interface ChargeResult {
  /** Unknown while a sale's first payment waits offline. */
  readonly orderId: OrderId | undefined;
  /** The order as the cache has it after this payment (optimistic until the server answers). */
  readonly order: Order | undefined;
  readonly method: ChargeMethod;
  readonly amountCents: Cents;
  /** Nothing is left to pay. */
  readonly settled: boolean;
}

interface ChargeSheetBase {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Charge less than the balance (a split). Default: the whole balance. */
  readonly amountCents?: Cents;
  readonly title?: string;
  /** The success view's button; it closes the sheet. Default «Fet». */
  readonly doneLabel?: string;
  /** Shared devices: who's charging. Default: the acting member when the payment is tapped. */
  readonly actingMember?: MemberId;
  /** Methods to offer (default all, in the spec's order). */
  readonly methods?: readonly ChargeMethod[];
  /** After each payment: at once for cash, Datàfon and Invitació; once the card or the QR is really paid. */
  readonly onCharged?: (result: ChargeResult) => void;
  /**
   * A sale's order went, paid or not (a payment, the QR, Tap to Pay or Stripe's app asked for it): the cart can go,
   * since charging it again would place it again. It may come more than once.
   */
  readonly onSent?: () => void;
}

/** An unpaid order (W7's «Cobrar», the bar), or a checked-out cart whose order goes with its first payment. */
export type ChargeSheetProps = ChargeSheetBase &
  ({ readonly order: Order; readonly sale?: undefined } | { readonly sale: Sale; readonly order?: undefined });

const NO_ORDER = parseId('order', `ord_${'0'.repeat(26)}`);

/** Local ids for a collaborator added with a give-away, until the server answers with its own. */
const newId = createIdFactory({ now: () => Date.now(), randomBytes: (length) => getRandomBytes(length) });

/**
 * The charge sheet (screens.md › Charge sheet; Main mockup › CHARGE … DONE): the amount, then «Tap to Pay» (when
 * available, or else «Cobrar amb l'app de Stripe» on a phone that can run it), «Efectiu», «Datàfon», «QR per pagar»
 * and «Invitació». Cash, Datàfon and Invitació are optimistic: the success shows at once and the change rides out a
 * drop. Tap to Pay, Stripe's app and the QR need the connection and show honest pending states. After a partial
 * payment the rest stays shown, with «Cobrar la resta».
 */
export function ChargeSheet(props: ChargeSheetProps): ReactNode {
  const key = props.order?.id ?? props.sale?.draftId ?? 'none';
  return <ChargeSheetBody key={key} {...props} />;
}

function ChargeSheetBody(props: ChargeSheetProps): ReactNode {
  const { open, onClose, order, sale, onCharged, onSent } = props;
  const eventId = order?.eventId ?? sale?.eventId;
  if (eventId === undefined || NO_ORDER === undefined) throw new Error('A charge sheet needs an order or a sale');
  const online = useOnline();
  const pricing = usePricing(eventId);
  const cashBox = useDeviceCashBox(eventId);
  const tap = useTapToPay();
  // Apple 5.6 (its screen within 1 s of the press): a reader the SDK dropped reconnects while the member looks at the
  // amount, not after the press (1 Dec: a stale «ready» cost 7.5 s before Apple's screen).
  const warmTap = useEffectEvent(() => {
    void tap.warm();
  });
  useEffect(() => {
    if (open) warmTap();
  }, [open]);
  // Money is being taken (cash and its change, a card, Tap to Pay, Stripe's app, a QR): no update reloads the app
  // until the sheet closes. The Sheet holds too; this one stays whatever the Sheet does.
  useHoldUpdates(open);
  const me = useQuery(meQuery()).data;
  const collaborators = useQuery(sellingCollaboratorsQuery(eventId)).data ?? [];
  const roster = useQuery(sellingRosterQuery(eventId)).data ?? [];

  const [orderId, setOrderId] = useState<OrderId | undefined>(order?.id);
  const [sent, setSent] = useState(false);
  const [localPaid, setLocalPaid] = useState<Cents>(ZERO_CENTS);
  const [card, setCard] = useState<{ orderId: OrderId; paymentId: PaymentId } | undefined>(undefined);
  /** How the last Tap to Pay payment ended, for its receipt (Apple 5.10), and whether the receipt is on screen. */
  const [tapOutcome, setTapOutcome] = useState<TapOutcome | undefined>(undefined);
  const [showReceipt, setShowReceipt] = useState(false);
  /** Each Tap to Pay attempt's number: going back (or closing) while it gets ready drops the attempt. */
  const tapRunRef = useRef(0);
  /**
   * A step of the Tap to Pay attempt on screen, whose one button lets it go on:
   * - `location`: the location pre-alert, at a press when the setup that asks for it was skipped («Continuar», then
   *   iOS's question);
   * - `education`: our «How to Tap» steps right after Apple's terms were accepted at checkout, where Apple's screens
   *   can't show (before iOS 18; Apple 4.2), then the payment («Entesos»).
   */
  const [tapAsk, setTapAsk] = useState<
    { readonly kind: 'location' | 'education'; readonly carryOn: () => void } | undefined
  >(undefined);
  /**
   * Apple 5.7: the attempt's wait after the press passed INITIALIZING_AFTER_MS, so its "initializing" screen shows. A
   * quick press (the reader ready, a card intent held) goes to Apple's screen with nothing of ours in between (5.6).
   */
  const [tapSlow, setTapSlow] = useState(false);
  const [state, setState] = useState<ChargeState>(() =>
    props.amountCents === undefined
      ? { screen: { view: 'methods' } }
      : { screen: { view: 'methods' }, partCents: props.amountCents },
  );

  const awaitingPayment =
    (state.screen.view === 'qr' && state.screen.phase === 'showing') ||
    (state.screen.view === 'stripeApp' && state.screen.phase === 'ready');
  const orderQuery = useQuery({
    ...sellingOrderQuery(eventId, orderId ?? NO_ORDER),
    enabled: orderId !== undefined,
    // The socket brings the payment; polling is the fallback while the QR or Stripe's app waits.
    refetchInterval: awaitingPayment ? 4000 : false,
  });
  const live: Order | undefined =
    orderId === undefined ? undefined : (orderQuery.data ?? (order?.id === orderId ? order : undefined));
  const balance: Cents =
    live?.money.balanceCents ??
    (sale === undefined ? order.money.balanceCents : cents(Math.max(0, sale.totalCents - localPaid)));
  const paid: Cents = live?.money.paidCents ?? (sale === undefined ? order.money.paidCents : localPaid);
  const amount = chargeAmount(state, { balanceCents: balance });

  const dispatch = (event: ChargeEvent): void => {
    setState((current) => chargeReducer(current, event, { balanceCents: balance }));
  };

  // The QR (or a card settling by webhook) shows up as the balance dropping: state adjusted while rendering.
  const [seenBalance, setSeenBalance] = useState(balance);
  if (balance !== seenBalance) {
    setSeenBalance(balance);
    setState((current) => chargeReducer(current, { type: 'balance' }, { balanceCents: balance }));
  }

  const pay = useOptimisticMutation(takePayment);
  const gift = useOptimisticMutation(giveAwayOrder);
  const place = useOptimisticMutation(placeOrder);
  const startCard = useOptimisticMutation(startCardPayment);
  const cancelCard = useOptimisticMutation(cancelCardPayment);
  const link = useOptimisticMutation(issuePayLink);

  const acting = props.actingMember ?? getActingMember();
  const actingInput = acting === undefined ? {} : { actingMember: acting };
  const target: ChargeTarget | undefined =
    orderId !== undefined
      ? { kind: 'order', eventId, orderId }
      : sale === undefined
        ? undefined
        : { kind: 'sale', sale: saleOrder(sale) };
  const reserve = sale !== undefined && !sent;
  const orderPending = sale !== undefined && sent && orderId === undefined;
  // An order on the spot has no number, so a payment in Stripe's app couldn't name it.
  const numbered =
    live === undefined
      ? sale === undefined
        ? order.number !== undefined
        : sale.handoverKind !== 'onTheSpot'
      : live.number !== undefined;

  const markSent = (): void => {
    setSent(true);
    if (sale !== undefined && !sent) onSent?.();
  };

  const charged = (method: ChargeMethod, amountCents: Cents): void => {
    markSent();
    const left = Math.max(0, balance - amountCents);
    onCharged?.({
      orderId,
      order:
        orderId === undefined
          ? undefined
          : queryClient.getQueryData<Order>(sellingOrderQuery(eventId, orderId).queryKey),
      method,
      amountCents,
      settled: method === 'giveAway' || left === 0,
    });
  };

  const takeNow = (method: 'cash' | 'externalTerminal'): void => {
    if (target === undefined || state.screen.view === 'success') return;
    const screen = state.screen;
    const amountCents = amount;
    const summary = screen.view === 'cash' ? cashSummary(screen) : undefined;
    if (screen.view === 'cash' && summary?.enough !== true) return;
    const payment =
      method === 'cash' && screen.view === 'cash'
        ? { method, amountCents, tenderedCents: screen.tenderedCents }
        : { method: 'externalTerminal' as const, amountCents };
    pay.mutate(
      { target, payment, reserve, ...actingInput },
      {
        onSuccess: (result) => {
          setOrderId(result.orderId);
        },
      },
    );
    if (orderId === undefined) setLocalPaid((current) => cents(current + amountCents));
    dispatch({
      type: 'paid',
      method,
      amountCents,
      ...(summary?.changeCents === undefined ? {} : { changeCents: summary.changeCents, pieces: summary.pieces }),
      queued: !online,
    });
    charged(method, amountCents);
  };

  // The units an «Invitació» gives away, for the collaborator's allowance.
  const giveAwayUnits =
    sale !== undefined && orderId === undefined
      ? sale.count
      : giveAwayLines(live ?? order ?? { lines: [] }).reduce((total, line) => total + line.quantity, 0);

  const giveAway = (): void => {
    const screen = state.screen;
    if (screen.view !== 'giveAway') return;
    const { view: _view, ...draft } = screen;
    const choice = giveAwayChoice(draft, collaborators);
    if (choice === undefined) return;
    const adding =
      choice.newCollaborator === undefined
        ? undefined
        : { localId: newId('collaborator'), key: newIdempotencyKey(), ...choice.newCollaborator };
    const picked = collaborators.find((candidate) => candidate.id === choice.giveAway.collaboratorId);
    const collaboratorName = adding?.name ?? picked?.name;
    const memberName = roster.find((member) => member.id === choice.giveAway.recipientMemberId)?.shortName;
    const givenTo = givenToLabel(choice, {
      ...(collaboratorName === undefined ? {} : { collaborator: collaboratorName }),
      ...(memberName === undefined ? {} : { member: memberName }),
    });
    const { giveAway: input } = choice;
    if (orderId !== undefined) {
      if (me === undefined) return;
      gift.mutate({
        eventId,
        orderId,
        giveAway: input,
        ...(adding === undefined ? {} : { newCollaborator: adding }),
        ...(collaboratorName === undefined ? {} : { collaboratorName }),
        memberId: me.member.id,
        at: new Date().toISOString(),
        ...actingInput,
      });
    } else if (sale !== undefined) {
      place.mutate(
        {
          sale: giveAwaySaleOrder(sale, input),
          reserve,
          giveAway: input,
          ...(adding === undefined ? {} : { newCollaborator: adding }),
          ...actingInput,
        },
        {
          onSuccess: (created) => {
            setOrderId(created.id);
          },
        },
      );
    }
    dispatch({
      type: 'paid',
      method: 'giveAway',
      amountCents: balance,
      reason: input.reason,
      givenTo,
      queued: !online,
    });
    charged('giveAway', balance);
  };

  const runQr = async (): Promise<void> => {
    if (target === undefined) return;
    try {
      const result = await link.mutateAsync({ target, ...actingInput });
      setOrderId(result.orderId);
      markSent();
      dispatch({ type: 'qrIssued', url: result.url, expiresAt: result.expiresAt });
    } catch {
      dispatch({ type: 'qrFailed' });
    }
  };

  /**
   * What the customer's receipt says (receipt.ts), worked out when it's shown: the order as it is by then (with its
   * number, once a sale's order is back), or else the sale's cart.
   */
  const receiptFor = (outcome: TapOutcome): Receipt => {
    const source =
      live?.id === outcome.orderId
        ? live
        : outcome.orderId === undefined
          ? undefined
          : queryClient.getQueryData<Order>(sellingOrderQuery(eventId, outcome.orderId).queryKey);
    return {
      merchant: RECEIPT_MERCHANT,
      at: outcome.at,
      orderNumber: source?.number,
      lines:
        source !== undefined
          ? receiptLinesFromOrder(source)
          : sale === undefined
            ? []
            : receiptLinesFromSale(sale.lines),
      amountCents: outcome.amountCents,
      card: outcome.card,
      result: outcome.result,
    };
  };

  /**
   * Tap to Pay (Apple's review guide, 5.x), from its button on the methods view, which shows the attempt: get ready
   * (Apple's terms first for an admin, then its education), create the PaymentIntent, and Apple's screen over the
   * sheet with nothing in between (5.6). Then the bank, saying when the card was read (5.8), and how it ended (5.9),
   * with a receipt either way (5.10). A failure before a card was read shows under the button instead. A payment that
   * didn't go through while the member was away from the app is also a local notification (5.12).
   */
  const runTap = async (
    amountCents: Cents,
    heldAtPress: PreparedCard | undefined,
    claimedAtPress: Promise<PreparedCard | undefined> | undefined,
  ): Promise<void> => {
    /** The held intent: taken at the press, or the one on its way then, once it lands (prepared-card.ts). */
    let held = heldAtPress;
    /** The one on its way at the press, until it's awaited: if the attempt stops first, it's discarded when it lands. */
    let onItsWay = claimedAtPress;
    if (target === undefined) {
      if (held !== undefined) preparedCards.discard(held);
      if (onItsWay !== undefined) {
        void onItsWay.then((card) => {
          if (card !== undefined) preparedCards.discard(card);
        });
      }
      return;
    }
    tapRunRef.current += 1;
    const run = tapRunRef.current;
    const progress = { read: false };
    let started: { orderId: OrderId; paymentId: PaymentId } | undefined;
    /** The held intent went to Apple's screen: from then on its payment is what's cancelled, not the intent alone. */
    let heldUsed = false;
    setTapOutcome(undefined);
    setShowReceipt(false);
    setTapSlow(false);
    const slow = setTimeout(() => {
      if (tapRunRef.current === run) setTapSlow(true);
    }, INITIALIZING_AFTER_MS);
    try {
      // Ready already (the usual case: it warmed up): straight on, no «not ready yet» flash.
      if (tap.status.kind === 'ready') dispatch({ type: 'tap', phase: 'creating' });
      // iPhone, when the member skipped the setup that asks for it: our pre-alert says why, then iOS asks, before
      // Apple's screen rather than from Stripe's SDK after the PIN (Apple's guide: a pre-alert screen first). Nothing
      // once it's been answered (location.ts).
      if (permissionsToAsk(await locationStatus(), false).includes('location')) {
        if (tapRunRef.current !== run) return;
        await new Promise<void>((carryOn) => {
          setTapAsk({ kind: 'location', carryOn });
        });
        setTapAsk(undefined);
        if (tapRunRef.current !== run) return;
        await askLocationPermission();
      }
      if (tapRunRef.current !== run) return;
      const accepted = await tap.prepare();
      if (accepted) {
        // Apple 4.2: the education right after the terms, then it charges. Apple's «How to Tap» (iOS 18+; the module
        // hosts it in a layer of its own over the sheet, so swiping it away can't take the sheet down, and reports
        // when it's gone). Where it can't show, our steps in the sheet.
        haptics.success();
        if (!(await tap.showEducation())) {
          if (tapRunRef.current !== run) return;
          await new Promise<void>((carryOn) => {
            setTapAsk({ kind: 'education', carryOn });
          });
          setTapAsk(undefined);
        }
      }
      if (tapRunRef.current !== run) return;
      const hooks = {
        onRead: () => {
          progress.read = true;
          dispatch({ type: 'tap', phase: 'processing' });
        },
      };
      // Apple 5.6: pressed while the sheet's card intent was still on its way (the API making it, the SDK fetching it):
      // that one, not a new one from scratch (take 2 of the review videos, 2 Dec: about 7 s). The initializing panel
      // shows meanwhile past INITIALIZING_AFTER_MS.
      if (held === undefined && onItsWay !== undefined) {
        dispatch({ type: 'tap', phase: 'creating' });
        const landed = onItsWay;
        onItsWay = undefined;
        held = await landed;
        if (tapRunRef.current !== run) return;
      }
      let result: StartCardPaymentResult;
      let tapped: TapCard;
      // Apple 5.6: a card intent held already (prepared-card.ts, taken at the press) shows Apple's screen at once,
      // while the API attaches it. Without one (still preparing, offline a moment ago), the API makes the intent
      // first, as before.
      if (held === undefined) {
        dispatch({ type: 'tap', phase: 'creating' });
        result = await startCard.mutateAsync({ target, amountCents, ...actingInput });
        started = { orderId: result.orderId, paymentId: result.payment.id };
        setOrderId(result.orderId);
        markSent();
        if (tapRunRef.current !== run) {
          // Dropped while the payment was being made (the sheet closed, «Cancel·lar»): it goes at once.
          cancelCard.mutate({ eventId, ...started, ...actingInput });
          return;
        }
        setCard(started);
        dispatch({ type: 'tap', phase: 'waiting', paymentId: result.payment.id });
        tapped = await tap.collect(result.clientSecret, hooks);
      } else {
        // A const for the callbacks below (`held` is reassigned above, so they wouldn't see it narrowed).
        const prepared = held;
        heldUsed = true;
        dispatch({ type: 'tap', phase: 'waiting' });
        /** Whether the card failed first (its payment then goes), and what the attach failed with. */
        const flow: { cardFailed: boolean; attachError?: unknown } = { cardFailed: false };
        const attached = startCard
          .mutateAsync({ target, amountCents, paymentIntentId: prepared.paymentIntentId, ...actingInput })
          .then(
            (value) => {
              started = { orderId: value.orderId, paymentId: value.payment.id };
              setOrderId(value.orderId);
              markSent();
              // Dropped meanwhile, or the card failed before this landed: the payment goes too.
              if (tapRunRef.current !== run || flow.cardFailed) {
                cancelCard.mutate({ eventId, ...started, ...actingInput });
              } else {
                setCard(started);
              }
              return value;
            },
            (error: unknown) => {
              flow.attachError = error;
              // Not recorded: Apple's screen stops, and the intent goes. A customer who paid already is kept by the
              // API as an unmatched card payment, for a manager.
              if (tapRunRef.current === run && !flow.cardFailed) void tap.cancel();
              void cancelCardIntent({ eventId, paymentIntentId: prepared.paymentIntentId, ...actingInput }).catch(
                () => undefined,
              );
              throw error;
            },
          );
        // Settled below; never an unhandled rejection meanwhile.
        attached.catch(() => undefined);
        try {
          tapped = await tap.collectHeld(prepared.clientSecret, hooks);
        } catch (error) {
          flow.cardFailed = true;
          // The attach failing is what stopped Apple's screen: that's the reason to give.
          throw flow.attachError ?? error;
        }
        try {
          result = await attached;
        } catch (error) {
          throw new ChargedNotRecorded(error);
        }
      }
      noteCardPaid(queryClient, eventId, result.orderId, result.payment.id);
      // Charged although it was dropped meanwhile: the order counts it (just above), and the sheet has moved on.
      if (tapRunRef.current !== run) return;
      setCard(undefined);
      setTapOutcome({ result: 'approved', amountCents, card: tapped, at: new Date(), orderId: result.orderId });
      dispatch({ type: 'paid', method: 'tapToPay', amountCents });
      charged('tapToPay', amountCents);
    } catch (error) {
      // Dropped meanwhile (abandonTap): that cancelled our payment, and the sheet has moved on, maybe to a new attempt
      // whose card this mustn't clear.
      if (tapRunRef.current !== run) return;
      if (started !== undefined) cancelCard.mutate({ eventId, ...started, ...actingInput });
      setCard(undefined);
      const away = !appInForeground();
      const described = error instanceof TapError ? error.info : undefined;
      // The member or the customer cancelled on Apple's screen: back to the idle button. Cancelled by the app going
      // away isn't.
      if (described?.kind === 'cancelled' && !away) {
        dispatch({ type: 'back' });
        return;
      }
      const failure = described === undefined ? 'failed' : tapFailure(described);
      const notRecorded = error instanceof ChargedNotRecorded;
      const cause: unknown = notRecorded ? error.cause : error;
      if (isApiError(cause)) logApiError('Tap to Pay', cause);
      const message = notRecorded
        ? s.tap.notRecorded
        : described !== undefined
          ? described.message
          : isApiError(error)
            ? (saleProblemMessage(error, pricing.menu) ?? errorMessage(error, 'payment'))
            : t.errors.payment;
      const id = started?.orderId;
      if (progress.read || failure === 'declined') {
        const tapped = error instanceof TapError ? error.card : undefined;
        setTapOutcome({ result: failure, amountCents, card: tapped, at: new Date(), orderId: id });
      }
      if (away) {
        const number =
          id === undefined
            ? undefined
            : queryClient.getQueryData<Order>(sellingOrderQuery(eventId, id).queryKey)?.number;
        void notifyNotCharged(s.tap.notifyTitle, s.tap.notifyBody(formatEur(amountCents), number));
      }
      haptics.error();
      // Declined or timed out, or anything after a card was read: the outcome view (5.9). Else under the button.
      dispatch({
        type: 'tap',
        phase: 'failed',
        message,
        failure,
        ...(notRecorded ? { title: s.tap.notRecordedTitle } : {}),
      });
    } finally {
      clearTimeout(slow);
      // Taken at the press but dropped before Apple's screen (going back, the sheet closing, a failure on the way).
      if (held !== undefined && !heldUsed) preparedCards.discard(held);
      // Claimed at the press but never awaited: it goes when it lands.
      if (onItsWay !== undefined) {
        void onItsWay.then((card) => {
          if (card !== undefined) preparedCards.discard(card);
        });
      }
    }
  };

  /** Stripe's app names the order by its number: a sale's order goes first, as «Cobrar després» would send it. */
  const runStripeApp = async (): Promise<void> => {
    if (orderId !== undefined) {
      dispatch({ type: 'stripeAppReady' });
      return;
    }
    if (sale === undefined) return;
    try {
      const created = await place.mutateAsync({ sale: saleOrder(sale), reserve, ...actingInput });
      setOrderId(created.id);
      markSent();
      dispatch({ type: 'stripeAppReady' });
    } catch (error) {
      const soldOut = isApiError(error) ? saleProblemMessage(error, pricing.menu) : undefined;
      // A sold-out refusal already played its warning, with its toast (placeOrder).
      if (soldOut === undefined) haptics.error();
      dispatch({
        type: 'stripeAppFailed',
        message: soldOut ?? (isApiError(error) ? errorMessage(error, 'payment') : t.errors.payment),
      });
    }
  };

  const openStripe = async (): Promise<void> => {
    if (await openStripeApp()) return;
    haptics.error();
    toast.error(s.stripeApp.openFailed);
  };

  /** The Tap to Pay button when it can't charge now: it says why, under the button (Apple 5.3). */
  const tapBlocked = (message: string): void => {
    haptics.warning();
    dispatch({ type: 'tapBlocked', message });
  };

  /**
   * Drops a Tap to Pay attempt before a card was read (`tapTeardown`): its run ends, the SDK is told to stop, and our
   * pending payment is cancelled, without waiting on the SDK, which may never have started collecting.
   */
  const abandonTap = (): void => {
    tapRunRef.current += 1;
    void tap.cancel();
    if (card !== undefined) cancelCard.mutate({ eventId, ...card, ...actingInput });
    setCard(undefined);
  };

  /** Leaves Tap to Pay for the methods, dropping an attempt that hasn't read a card. */
  const leaveTap = (): void => {
    if (tapTeardown(state.screen) === 'abandon') abandonTap();
    else tapRunRef.current += 1;
    setShowReceipt(false);
    dispatch({ type: 'back' });
  };

  const choose = (method: ChargeMethod): void => {
    // Another method while Tap to Pay gets ready (the methods stay usable): that attempt is dropped.
    if (method !== 'tapToPay' && tapTeardown(state.screen) === 'abandon') abandonTap();
    // Apple 5.6: the held card intent, taken now, before the attempt's first state change stops wanting one (which
    // would release it): the press then goes straight to Apple's screen on it.
    // Nothing held yet but one on its way: claimed now too, for the same reason, and the attempt waits for it.
    const press = { amountCents: amount, actingMember: acting };
    const held = method === 'tapToPay' ? preparedCards.take(press) : undefined;
    const onItsWay = method === 'tapToPay' && held === undefined ? preparedCards.claim(press) : undefined;
    dispatch({ type: 'choose', method });
    if (method === 'payLink') void runQr();
    if (method === 'tapToPay') void runTap(amount, held, onItsWay);
    if (method === 'stripeApp') void runStripeApp();
  };

  // Unnamed counter sales and pickups use only station methods. Gifts and device card flows still need a member.
  const allowed: readonly ChargeMethod[] | undefined =
    acting === UNNAMED_MEMBER_ID ? ['cash', 'externalTerminal', 'payLink'] : props.methods;
  const methods = methodStates({
    amountCents: amount,
    balanceCents: balance,
    paidCents: paid,
    online,
    cards: pricing.cards,
    tapToPay: tapAvailability(tap.status, TAP_TO_PAY_NAME),
    orderPending,
    stripeApp:
      STRIPE_APP_PLATFORM === undefined || !stripeAppFallback(tap.status)
        ? 'absent'
        : numbered
          ? 'available'
          : 'noNumber',
    ...(allowed === undefined ? {} : { allowed }),
  });

  // Apple 5.6: a card intent held while the methods show, so pressing Tap to Pay goes straight to Apple's screen.
  const preparedCards = usePreparedCard({
    eventId,
    amountCents: amount,
    actingMember: acting,
    tap,
    wanted: wantsPreparedCard({
      open,
      screen: state.screen,
      tapToPay: methods.find((method) => method.method === 'tapToPay'),
      ready: tap.status.kind === 'ready',
      online,
      amountCents: amount,
      target: target !== undefined,
    }),
  });

  const screen = state.screen;
  const busy = isBusy(screen);
  // Apple 5.7: the attempt still on its way to Apple's screen past INITIALIZING_AFTER_MS (the reader connecting,
  // Apple configuring the phone, our API making the intent, a stale reader reconnecting): its "initializing" screen.
  const tapPreparing = tapSlow && screen.view === 'methods' && tapInFlight(screen.tap);
  // Our location pre-alert or education steps, over everything else of the attempt: its one button goes on.
  const asking = tapAsk !== undefined;
  // The receipt shows over a Tap to Pay result: approved («Fet!») or not (failed).
  const shownReceipt =
    showReceipt &&
    tapOutcome !== undefined &&
    ((screen.view === 'success' && screen.method === 'tapToPay') ||
      (screen.view === 'tapToPay' && screen.phase === 'failed'))
      ? receiptFor(tapOutcome)
      : undefined;
  const openReceipt = (): void => {
    setShowReceipt(true);
  };

  const requestClose = async (): Promise<void> => {
    const teardown = tapTeardown(screen);
    // A read card is with the bank: the SDK answers either way, and the sheet says how it ended.
    if (teardown === 'wait') return;
    if (teardown === 'abandon') leaveTap();
    if (sale !== undefined && sent && balance > 0 && screen.view !== 'success') {
      const leave = await confirm({
        title: s.charge.closeConfirm,
        message: s.charge.closeConfirmDetail,
        confirmLabel: s.charge.closeConfirmYes,
        cancelLabel: s.charge.keepCharging,
      });
      if (!leave) return;
    }
    onClose();
  };

  const title = props.title ?? (live?.number === undefined ? s.charge.title : s.charge.titleFor(live.number));

  const step = chargeStep(screen, {
    asking: tapAsk?.kind,
    receipt: shownReceipt !== undefined,
    tapPreparing,
  });
  const back =
    step.back === 'result'
      ? (): void => {
          setShowReceipt(false);
        }
      : step.back === 'methods'
        ? leaveTap
        : undefined;

  return (
    <Sheet
      open={open}
      onClose={() => void requestClose()}
      title={title}
      snapPoints={[0.94]}
      dismissible={!busy && !asking}
      step={step}
      onBack={back}
      backLabel={step.back === 'methods' ? s.charge.methods : undefined}
      footer={footer()}
    >
      <View style={{ gap: 12 }}>
        {tapAsk?.kind === 'location' ? (
          <LocationPreAlert />
        ) : tapAsk?.kind === 'education' ? (
          <View style={{ gap: 16, paddingTop: 8 }}>
            <Text variant="title" accessibilityRole="header">
              {s.tapSettings.stepsTitle(TAP_TO_PAY_NAME)}
            </Text>
            <EducationSteps />
          </View>
        ) : tapPreparing ? (
          <>
            <AmountCard amountCents={amount} balanceCents={balance} paidCents={paid} />
            <TapPreparingPanel progress={progressPercent(tap.status)} />
          </>
        ) : screen.view === 'methods' ? (
          <>
            <AmountCard amountCents={amount} balanceCents={balance} paidCents={paid} />
            {/* How the customer said they'd pay (ADR 0018): the methods keep their places, whatever they said. */}
            {live === undefined ? null : (
              <View style={{ alignItems: 'center' }}>
                <PayingLine order={live} />
              </View>
            )}
            <MethodsPanel
              methods={methods}
              tap={screen.tap}
              onChoose={choose}
              onBlocked={tapBlocked}
              partLabel={state.partCents === undefined ? s.charge.part : s.charge.whole}
              onPart={() => {
                if (state.partCents === undefined) {
                  // Picking a part drops a Tap to Pay attempt getting ready: it was for the whole amount.
                  if (tapTeardown(state.screen) === 'abandon') abandonTap();
                  dispatch({ type: 'editPart' });
                } else {
                  dispatch({ type: 'wholeBalance' });
                }
              }}
            />
          </>
        ) : screen.view === 'part' ? (
          <PartPanel
            entryCents={partEntry(screen.entry)}
            balanceCents={balance}
            onKey={(key) => {
              dispatch({ type: 'partKey', key });
            }}
          />
        ) : screen.view === 'cash' ? (
          <CashPanel
            screen={screen}
            said={saidTender(live?.handoverPayment, screen.amountCents)}
            onSaid={(value) => {
              dispatch({ type: 'cashSaid', cents: value });
            }}
            onAdd={(value) => {
              dispatch({ type: 'cashAdd', cents: value });
            }}
            onExact={() => {
              dispatch({ type: 'cashExact' });
            }}
            onClear={() => {
              dispatch({ type: 'cashClear' });
            }}
            onKey={(key) => {
              dispatch({ type: 'cashKey', key });
            }}
          />
        ) : screen.view === 'terminal' ? (
          <TerminalPanel amountCents={screen.amountCents} />
        ) : shownReceipt !== undefined ? (
          <ReceiptPanel text={receiptText(shownReceipt)} />
        ) : screen.view === 'tapToPay' ? (
          <>
            <TapPanel screen={screen} />
            {screen.phase === 'failed' && tapOutcome !== undefined ? <ReceiptButton onPress={openReceipt} /> : null}
          </>
        ) : screen.view === 'stripeApp' ? (
          <StripeAppPanel
            screen={screen}
            note={live === undefined ? undefined : (stripeAppNote(live.number) ?? null)}
          />
        ) : screen.view === 'qr' ? (
          <QrPanel screen={screen} onRetry={() => void runQr()} />
        ) : screen.view === 'giveAway' ? (
          <GiveAwayPanel
            screen={screen}
            collaborators={collaborators}
            roster={roster}
            me={acting ?? me?.member.id}
            units={giveAwayUnits}
            dispatch={dispatch}
          />
        ) : (
          <>
            <SuccessPanel
              screen={screen}
              cashBox={cashBox.name}
              preparing={live?.handover.kind === 'onTheSpot' && (live.status === 'placed' || live.status === 'ready')}
              handoff={sale === undefined ? undefined : saleHandoff(live)}
            />
            {screen.method === 'tapToPay' && tapOutcome !== undefined ? <ReceiptButton onPress={openReceipt} /> : null}
          </>
        )}
      </View>
    </Sheet>
  );

  function footer(): ReactNode {
    if (tapAsk !== undefined) {
      return (
        <Button
          label={tapAsk.kind === 'location' ? s.setup.continue : s.tapSettings.understood}
          variant="primary"
          size="lg"
          onPress={() => {
            tapAsk.carryOn();
          }}
        />
      );
    }
    switch (screen.view) {
      case 'methods':
        return undefined;
      case 'part': {
        const part = partEntry(screen.entry);
        return (
          <Row>
            <Button
              label={s.charge.whole}
              variant="soft"
              onPress={() => {
                dispatch({ type: 'wholeBalance' });
              }}
              style={{ flex: 1 }}
            />
            <Button
              label={s.charge.partConfirm(formatEur(part))}
              variant="primary"
              disabled={part <= 0 || part > balance}
              onPress={() => {
                dispatch({ type: 'partConfirm' });
              }}
              style={{ flex: 1 }}
            />
          </Row>
        );
      }
      case 'cash':
        return (
          <Button
            label={s.cash.confirm}
            variant="ok"
            size="lg"
            haptic={false}
            disabled={!cashSummary(screen).enough}
            onPress={() => {
              takeNow('cash');
            }}
          />
        );
      case 'terminal':
        return (
          <Button
            label={s.terminal.confirm(formatEur(screen.amountCents))}
            variant="ok"
            size="lg"
            haptic={false}
            onPress={() => {
              takeNow('externalTerminal');
            }}
          />
        );
      case 'tapToPay':
        if (screen.phase === 'failed') {
          return (
            <Row>
              <Button label={s.tap.useOther} variant="soft" onPress={leaveTap} style={{ flex: 1 }} />
              <Button
                label={s.tap.retry}
                variant="primary"
                onPress={() => {
                  leaveTap();
                  const again = methods.find((method) => method.method === 'tapToPay');
                  if (again?.blocked === undefined) choose('tapToPay');
                  else tapBlocked(again.blocked);
                }}
                style={{ flex: 1 }}
              />
            </Row>
          );
        }
        // A read card with the bank: nothing to do but wait for its answer (5.8).
        return undefined;
      case 'stripeApp':
        if (screen.phase === 'failed') {
          return (
            <Row>
              <Button
                label={s.tap.useOther}
                variant="soft"
                onPress={() => {
                  dispatch({ type: 'back' });
                }}
                style={{ flex: 1 }}
              />
              <Button
                label={s.tap.retry}
                variant="primary"
                onPress={() => {
                  dispatch({ type: 'back' });
                  choose('stripeApp');
                }}
                style={{ flex: 1 }}
              />
            </Row>
          );
        }
        return screen.phase === 'placing' ? undefined : (
          <View style={{ gap: 6 }}>
            <Button
              label={s.stripeApp.open}
              icon="external"
              variant="primary"
              size="lg"
              accessibilityHint={s.stripeApp.openHint}
              onPress={() => void openStripe()}
            />
            <Text variant="sub" align="center">
              {s.stripeApp.openHint}
            </Text>
          </View>
        );
      case 'qr':
        return undefined;
      case 'giveAway': {
        const { view: _view, ...draft } = screen;
        const ready = giveAwayChoice(draft, collaborators) !== undefined;
        return (
          <Button
            label={s.giveAway.confirm}
            variant="primary"
            size="lg"
            disabled={!ready}
            haptic={false}
            onPress={giveAway}
          />
        );
      }
      case 'success':
        return screen.leftCents > 0 ? (
          <Row>
            <Button label={s.done2.done} onPress={() => void requestClose()} style={{ flex: 1 }} />
            <Button
              label={s.done2.chargeRest}
              variant="primary"
              onPress={() => {
                dispatch({ type: 'chargeRest' });
              }}
              style={{ flex: 1 }}
            />
          </Row>
        ) : (
          <Button label={props.doneLabel ?? s.done2.done} variant="primary" size="lg" onPress={onClose} />
        );
    }
  }
}

/** «Rebut»: the customer's receipt for a Tap to Pay payment, approved or not (Apple 5.10). */
function ReceiptButton({ onPress }: { readonly onPress: () => void }): ReactNode {
  return (
    <Button
      label={s.receipt.open}
      icon="orders"
      variant="tint"
      accessibilityHint={s.receipt.openHint}
      onPress={onPress}
      style={{ alignSelf: 'center' }}
    />
  );
}

/** How a Tap to Pay payment ended, kept for its receipt. */
interface TapOutcome {
  readonly result: ReceiptResult;
  readonly amountCents: Cents;
  readonly card: TapCard | undefined;
  readonly at: Date;
  readonly orderId: OrderId | undefined;
}

function Row({ children }: { readonly children: ReactNode }): ReactNode {
  return <View style={{ flexDirection: 'row', gap: 10 }}>{children}</View>;
}

function partEntry(entry: string): Cents {
  const [euros = '0', decimals = ''] = entry.split(',');
  const value = Number(euros === '' ? '0' : euros) * 100 + Number(decimals.padEnd(2, '0').slice(0, 2));
  return cents(Number.isSafeInteger(value) ? value : 0);
}
