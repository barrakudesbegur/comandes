import { useQuery } from '@tanstack/react-query';
import { getRandomBytes } from 'expo-crypto';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  cents,
  createIdFactory,
  formatEur,
  parseId,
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
  meQuery,
  newIdempotencyKey,
  queryClient,
  useOnline,
  useOptimisticMutation,
  type Order,
} from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useDeviceCashBox } from '@/shell/cash-box';
import { t } from '@/strings';
import { BackChip, Button, confirm, Sheet, Text } from '@/ui';
import { toast } from '@/ui/toast-store';

import { usePricing } from '../data/hooks.ts';
import { sellingCollaboratorsQuery, sellingOrderQuery, sellingRosterQuery } from '../data/queries.ts';
import {
  cancelCardPayment,
  giveAwayOrder,
  issuePayLink,
  noteCardPaid,
  placeOrder,
  saleProblemMessage,
  startCardPayment,
  takePayment,
  type ChargeTarget,
} from '../mutations.ts';
import { s } from '../strings.ts';
import { stripeAppFallback, tapAvailability, TapError, useTapToPay } from '../tap-to-pay/context.ts';
import {
  cashSummary,
  chargeAmount,
  chargeReducer,
  isBusy,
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
  TerminalPanel,
} from './panels.tsx';
import { giveAwaySaleOrder, saleOrder, type Sale } from './sale.ts';
import { stripeAppNote } from './stripe-app.ts';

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
  const me = useQuery(meQuery()).data;
  const collaborators = useQuery(sellingCollaboratorsQuery(eventId)).data ?? [];
  const roster = useQuery(sellingRosterQuery(eventId)).data ?? [];

  const [orderId, setOrderId] = useState<OrderId | undefined>(order?.id);
  const [sent, setSent] = useState(false);
  const [localPaid, setLocalPaid] = useState<Cents>(ZERO_CENTS);
  const [card, setCard] = useState<{ orderId: OrderId; paymentId: PaymentId } | undefined>(undefined);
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

  const runTap = async (amountCents: Cents): Promise<void> => {
    if (target === undefined) return;
    let started: { orderId: OrderId; paymentId: PaymentId } | undefined;
    try {
      await tap.prepare();
      dispatch({ type: 'tap', phase: 'creating' });
      const result = await startCard.mutateAsync({ target, amountCents, ...actingInput });
      started = { orderId: result.orderId, paymentId: result.payment.id };
      setOrderId(result.orderId);
      markSent();
      setCard(started);
      dispatch({ type: 'tap', phase: 'waiting', paymentId: result.payment.id });
      await tap.collect(result.clientSecret);
      noteCardPaid(queryClient, eventId, result.orderId, result.payment.id);
      setCard(undefined);
      dispatch({ type: 'paid', method: 'tapToPay', amountCents });
      charged('tapToPay', amountCents);
    } catch (error) {
      if (started !== undefined) cancelCard.mutate({ eventId, ...started, ...actingInput });
      setCard(undefined);
      if (error instanceof TapError && error.info.kind === 'cancelled') {
        dispatch({ type: 'back' });
        return;
      }
      const message =
        error instanceof TapError
          ? error.info.message
          : isApiError(error)
            ? (saleProblemMessage(error, pricing.menu) ?? errorMessage(error))
            : t.errors.generic;
      dispatch({ type: 'tap', phase: 'failed', message });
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
        message: soldOut ?? (isApiError(error) ? errorMessage(error) : t.errors.generic),
      });
    }
  };

  const openStripe = async (): Promise<void> => {
    if (await openStripeApp()) return;
    haptics.error();
    toast.error(s.stripeApp.openFailed);
  };

  const choose = (method: ChargeMethod): void => {
    dispatch({ type: 'choose', method });
    if (method === 'payLink') void runQr();
    if (method === 'tapToPay') void runTap(amount);
    if (method === 'stripeApp') void runStripeApp();
  };

  const methods = methodStates({
    amountCents: amount,
    balanceCents: balance,
    paidCents: paid,
    online,
    cards: pricing.cards,
    tapToPay: tapAvailability(tap.status),
    orderPending,
    stripeApp:
      STRIPE_APP_PLATFORM === undefined || !stripeAppFallback(tap.status)
        ? 'absent'
        : numbered
          ? 'available'
          : 'noNumber',
    ...(props.methods === undefined ? {} : { allowed: props.methods }),
  });

  const screen = state.screen;
  const busy = isBusy(screen);

  const requestClose = async (): Promise<void> => {
    if (screen.view === 'tapToPay' && screen.phase === 'processing') return;
    if (screen.view === 'tapToPay' && card !== undefined) {
      await tap.cancel();
      return;
    }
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

  return (
    <Sheet
      open={open}
      onClose={() => void requestClose()}
      title={title}
      snapPoints={[0.94]}
      dismissible={!busy}
      footer={footer()}
    >
      {screen.view !== 'methods' &&
      screen.view !== 'success' &&
      !(screen.view === 'tapToPay' && screen.phase !== 'failed') ? (
        <BackChip
          label={s.charge.methods}
          onPress={() => {
            dispatch({ type: 'back' });
          }}
        />
      ) : null}
      <Animated.View key={screen.view} entering={fade.entering} style={{ gap: 12 }}>
        {screen.view === 'methods' ? (
          <>
            <AmountCard amountCents={amount} balanceCents={balance} paidCents={paid} />
            <MethodsPanel
              methods={methods}
              onChoose={choose}
              partLabel={state.partCents === undefined ? s.charge.part : s.charge.whole}
              onPart={() => {
                dispatch(state.partCents === undefined ? { type: 'editPart' } : { type: 'wholeBalance' });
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
        ) : screen.view === 'tapToPay' ? (
          <TapPanel screen={screen} />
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
          <SuccessPanel
            screen={screen}
            cashBox={cashBox.name}
            preparing={live?.handover.kind === 'onTheSpot' && (live.status === 'placed' || live.status === 'ready')}
          />
        )}
      </Animated.View>
    </Sheet>
  );

  function footer(): ReactNode {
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
                  choose('tapToPay');
                }}
                style={{ flex: 1 }}
              />
            </Row>
          );
        }
        return screen.phase === 'processing' ? undefined : (
          <Button
            label={s.tap.cancel}
            variant="danger"
            onPress={() => void tap.cancel()}
            disabled={card === undefined}
          />
        );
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

function Row({ children }: { readonly children: ReactNode }): ReactNode {
  return <View style={{ flexDirection: 'row', gap: 10 }}>{children}</View>;
}

function partEntry(entry: string): Cents {
  const [euros = '0', decimals = ''] = entry.split(',');
  const value = Number(euros === '' ? '0' : euros) * 100 + Number(decimals.padEnd(2, '0').slice(0, 2));
  return cents(Number.isSafeInteger(value) ? value : 0);
}
