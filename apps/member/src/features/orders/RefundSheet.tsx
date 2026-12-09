import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type Cents, type LineId, type MemberId, type RefundRoute } from '@comandes/domain';

import { useOnline, useOptimisticMutation, type Order } from '@/api';
import { requestApproval } from '@/features/bar/Approval';
import { arrival, fade } from '@/motion';
import { useDeviceCashBox } from '@/shell/cash-box';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Chip,
  Glyph,
  Keypad,
  PressableScale,
  SegmentedControl,
  Sheet,
  Stepper,
  stateProps,
  Sticker,
  stickerSource,
  SuccessCheck,
  Text,
  TextField,
  useMoneyEntry,
  type GlyphName,
} from '@/ui';

import type { Acted } from './acting.ts';
import { useRoster, useViewer } from './hooks.ts';
import { lineDetail, lineTitle, namedLine, type OrderLine, type RefundRouteTotal } from './model.ts';
import { refundOrder } from './mutations.ts';
import { TickBox } from './parts.tsx';
import {
  checkPick,
  pickedCents,
  pickedSummary,
  REFUND_CHOICES,
  REFUND_NOTE_MAX,
  refundableCents,
  refundableLines,
  refundBody,
  refundRoutesFor,
  type RefundChoice,
  type RefundPick,
} from './refund.ts';
import { s } from './strings.ts';

/**
 * «Retornar» (domain.md › Refund; SharedDevice › (b)): pick lines (some of a line's units, too) or type an amount, say
 * why, see how it goes back (cash out of this device's box, card through Stripe, the datàfon by hand), and confirm.
 * A manager's action: a manager on their own phone confirms; on a shared tablet, or for a member who isn't one, the
 * PIN pad asks a manager first and shows who approves. Then «Retorn fet», with what to do with the money.
 *
 * Optimistic (mutations.ts › refundOrder): the order and the box change at once; a card refund shows as pending until
 * Stripe's webhook confirms it.
 */
export interface RefundSheetProps {
  readonly order: Order;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Who does it, on a shared device: the member picked at the tap that opened this (useWithActor), kept with the
   * change. Left out, nobody is named (a personal device).
   */
  readonly actor?: Acted;
}

type Mode = 'lines' | 'amount';

interface Done {
  readonly amountCents: Cents;
  readonly what: string;
  readonly routes: readonly RefundRouteTotal[];
  readonly approver: string | undefined;
  readonly queued: boolean;
}

/**
 * Stripe's refunds keep the contactless waves (a Tap to Pay payment goes back that way too). The banks (PAYCOMET,
 * Redsys) only take payments on the customer's phone, so their refunds show a card, never Tap to Pay's symbol.
 */
const ROUTE_GLYPH: Readonly<Record<RefundRoute, GlyphName>> = {
  cashBox: 'cash',
  stripe: 'tapToPay',
  paycomet: 'card',
  redsys: 'card',
  externalTerminal: 'terminal',
};

export function RefundSheet({ order, open, onClose, actor = {} }: RefundSheetProps): ReactNode {
  const viewer = useViewer();
  const who = actor.actingMember ?? viewer.memberId;
  const roster = useRoster();
  const online = useOnline();
  const cashBox = useDeviceCashBox(order.eventId);
  const refund = useOptimisticMutation(refundOrder);

  const lines = refundableLines(order);
  const [mode, setMode] = useState<Mode>(lines.length > 0 ? 'lines' : 'amount');
  const [units, setUnits] = useState<ReadonlyMap<LineId, number>>(() => new Map());
  const amount = useMoneyEntry();
  const [reason, setReason] = useState<RefundChoice | undefined>();
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState<Done | undefined>();

  const max = refundableCents(order);
  const pick: RefundPick =
    mode === 'lines' && lines.length > 0 ? { kind: 'lines', units } : { kind: 'amount', amountCents: amount.cents };
  const problem = checkPick(order, pick);
  const back = pickedCents(order, pick);
  const routes = problem === undefined ? refundRoutesFor(order, back) : [];
  const noteNeeded = reason === 'other' && note.trim() === '';
  const body = reason === undefined || noteNeeded ? undefined : refundBody(order, pick, reason, note);
  const pin = viewer.shared || !viewer.manager;
  const what = pickedSummary(order, pick);

  const setLine = (line: OrderLine, count: number): void => {
    setUnits((current) => {
      const next = new Map(current);
      if (count <= 0) next.delete(line.id);
      else next.set(line.id, Math.min(count, line.quantity));
      return next;
    });
  };

  const confirm = async (): Promise<void> => {
    if (body === undefined || who === undefined || asking) return;
    let approval: { readonly token: `apr_${string}`; readonly id: MemberId; readonly name: string } | undefined;
    if (pin) {
      const name = roster.name(who);
      setAsking(true);
      const outcome = await requestApproval({
        action: 'refund.create',
        eventId: order.eventId,
        targetId: order.id,
        title: s.refund.approvalTitle(back),
        detail: s.refund.approvalDetail(what, order.number),
        ...(viewer.shared && name !== undefined ? { askedBy: { memberId: who, shortName: name } } : {}),
      });
      setAsking(false);
      if (outcome === undefined) return;
      approval = { token: outcome.approval, id: outcome.approverId, name: outcome.approverName };
    }
    refund.mutate({
      eventId: order.eventId,
      orderId: order.id,
      version: order.version,
      memberId: who,
      ...actor,
      body,
      box: cashBox.box,
      ...(approval === undefined ? {} : { approval: approval.token, approverId: approval.id }),
    });
    setDone({ amountCents: back, what, routes, approver: approval?.name, queued: !online });
  };

  const footer =
    done === undefined ? (
      <View style={{ gap: 6 }}>
        {problem?.kind === 'tooHigh' ? (
          <Text variant="sub" tone="bad" align="center" accessibilityLiveRegion="polite">
            {s.refund.max(problem.maxCents)}
          </Text>
        ) : reason === 'other' && noteNeeded && problem === undefined ? (
          <Text variant="sub" tone="secondary" align="center">
            {s.refund.needsNote}
          </Text>
        ) : null}
        <Button
          label={problem?.kind === 'empty' ? s.refund.pick : s.refund.confirm(back)}
          icon={pin ? 'lock' : 'undo'}
          variant="primary"
          size="lg"
          haptic={false}
          loading={asking}
          disabled={body === undefined || who === undefined}
          onPress={() => {
            void confirm();
          }}
        />
      </View>
    ) : (
      <Button label={s.refund.finish} variant="primary" size="lg" haptic={false} onPress={onClose} />
    );

  return (
    <Sheet
      open={open}
      onClose={onClose}
      {...(done === undefined ? { title: s.refund.title(order.number) } : {})}
      dismissible={!asking}
      // «Fet» slides in as the next step; its way on is «Tancar», not back.
      step={{ key: done === undefined ? 'form' : 'done', depth: done === undefined ? 0 : 1 }}
      footer={footer}
    >
      {done !== undefined ? (
        <DoneView done={done} order={order} cashBox={cashBox.name} />
      ) : (
        <Animated.View entering={fade.entering} style={{ gap: 18 }}>
          <Text variant="sub">{s.refund.paid(max)}</Text>
          {lines.length > 0 ? (
            <SegmentedControl<Mode>
              accessibilityLabel={s.refund.mode}
              value={mode}
              onChange={setMode}
              segments={[
                { value: 'lines', label: s.refund.byLines },
                { value: 'amount', label: s.refund.byAmount },
              ]}
            />
          ) : null}

          {mode === 'lines' && lines.length > 0 ? (
            <View style={{ gap: 8 }}>
              <Text variant="h">{s.refund.linesHint}</Text>
              {lines.map((line) => (
                <LinePick
                  key={line.id}
                  line={line}
                  units={units.get(line.id) ?? 0}
                  onChange={(count) => {
                    setLine(line, count);
                  }}
                />
              ))}
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              <Card variant="well" padding={14} style={{ paddingHorizontal: 18, gap: 2 }}>
                <Text variant="label">{s.refund.amount}</Text>
                <Text variant="amount" size={44} accessibilityLiveRegion="polite">
                  {formatEur(amount.cents)}
                </Text>
                <Text variant="sub">{s.refund.max(max)}</Text>
              </Card>
              <Keypad onKey={amount.press} keyHeight={48} />
            </View>
          )}

          <View style={{ gap: 8 }}>
            <Text variant="h">{s.refund.why}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {REFUND_CHOICES.map((choice) => (
                <Chip
                  key={choice}
                  label={s.refund.reasons[choice]}
                  variant="soft"
                  selected={choice === reason}
                  onPress={() => {
                    setReason(choice);
                  }}
                />
              ))}
            </View>
            {reason === undefined ? null : (
              <TextField
                label={s.refund.note}
                placeholder={s.refund.notePlaceholder}
                value={note}
                onChangeText={setNote}
                maxLength={REFUND_NOTE_MAX}
                returnKeyType="done"
              />
            )}
          </View>

          {routes.length === 0 ? null : (
            <Animated.View entering={fade.entering} style={{ gap: 8 }}>
              <Text variant="h">{s.refund.howBack}</Text>
              {routes.map((route) => (
                <RouteRow key={route.route} route={route} cashBox={cashBox.name} />
              ))}
            </Animated.View>
          )}

          {pin ? <ManagerNote /> : null}
        </Animated.View>
      )}
    </Sheet>
  );
}

/**
 * One line to pick: tap it for all its units (a checkbox); a stepper under it picks fewer of a line with several. The
 * stepper sits outside the tappable row, so no button is nested in another.
 */
function LinePick({
  line,
  units,
  onChange,
}: {
  readonly line: OrderLine;
  readonly units: number;
  readonly onChange: (units: number) => void;
}): ReactNode {
  const { colors } = useTheme();
  const picked = units > 0;
  const detail = lineDetail(line);
  return (
    <Card
      selected={picked}
      padding={0}
      style={{ overflow: 'hidden', ...(picked ? { backgroundColor: colors.primarySoft } : {}) }}
    >
      <PressableScale
        onPress={() => {
          onChange(picked ? 0 : line.quantity);
        }}
        accessibilityRole="checkbox"
        {...stateProps('checkbox', { checked: picked })}
        accessibilityLabel={`${lineTitle(line)}${detail === '' ? '' : `, ${detail}`}, ${formatEur(line.totalCents)}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, paddingHorizontal: 14 }}
      >
        <TickBox on={picked} />
        <Sticker source={line.kind === 'menuEntry' ? stickerSource(line.illustration) : undefined} size={36} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {lineTitle(line)}
          </Text>
          {detail === '' ? null : (
            <Text variant="sub" numberOfLines={2}>
              {detail}
            </Text>
          )}
        </View>
        <Text variant="amount" size={17}>
          {formatEur(line.totalCents)}
        </Text>
      </PressableScale>
      {picked && line.quantity > 1 ? (
        <Animated.View
          entering={fade.entering}
          style={{ alignItems: 'flex-end', paddingHorizontal: 14, paddingBottom: 12 }}
        >
          <Stepper
            value={units}
            min={1}
            max={line.quantity}
            onChange={onChange}
            accessibilityLabel={s.refund.units(namedLine(line).lineName.other)}
          />
        </Animated.View>
      ) : null}
    </Card>
  );
}

function routeText(route: RefundRouteTotal, cashBox: string): { readonly title: string; readonly detail?: string } {
  switch (route.route) {
    case 'cashBox':
      return { title: s.refund.cash(route.amountCents, cashBox) };
    case 'stripe':
    case 'paycomet':
    case 'redsys':
      return { title: s.refund.card(route.amountCents), detail: s.refund.cardDetail(route.route) };
    case 'externalTerminal':
      return { title: s.refund.terminal(route.amountCents), detail: s.refund.terminalDetail };
  }
}

/** «Treu 2,50 € de la caixa de la Barra i torna'ls al client.» */
function RouteRow({ route, cashBox }: { readonly route: RefundRouteTotal; readonly cashBox: string }): ReactNode {
  const { colors } = useTheme();
  const text = routeText(route, cashBox);
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 20,
        backgroundColor: colors.surface2,
      }}
    >
      <Glyph name={ROUTE_GLYPH[route.route]} color={colors.text} size={26} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong">{text.title}</Text>
        {text.detail === undefined ? null : <Text variant="sub">{text.detail}</Text>}
      </View>
    </View>
  );
}

function ManagerNote(): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: 20,
        backgroundColor: colors.warnBg,
      }}
    >
      <Glyph name="lock" color={colors.warnText} size={22} />
      <Text variant="bodyStrong" size={14} color={colors.warnText} style={{ flex: 1 }}>
        {s.refund.managerOnly}
      </Text>
    </View>
  );
}

/** «Retorn fet: 2,50 € · Cervesa · comanda 21», what to do with the money, and who approved. */
function DoneView({
  done,
  order,
  cashBox,
}: {
  readonly done: Done;
  readonly order: Order;
  readonly cashBox: string;
}): ReactNode {
  return (
    <Animated.View entering={arrival.entering} style={{ alignItems: 'center', gap: 14, paddingTop: 8 }}>
      <SuccessCheck />
      <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ alignItems: 'center', gap: 6 }}>
        <Text variant="hero" align="center">
          {s.refund.done}
        </Text>
        <Text variant="lead" align="center">
          {s.refund.doneDetail(done.amountCents, done.what, order.number)}
        </Text>
        {done.approver === undefined ? null : (
          <Text variant="sub" align="center">
            {s.refund.approvedBy(done.approver)}
          </Text>
        )}
      </View>
      <View style={{ alignSelf: 'stretch', gap: 8 }}>
        {done.routes.map((route) => (
          <RouteRow key={route.route} route={route} cashBox={cashBox} />
        ))}
      </View>
      {done.queued ? <Text variant="sub">{s.refund.queued}</Text> : null}
    </Animated.View>
  );
}
