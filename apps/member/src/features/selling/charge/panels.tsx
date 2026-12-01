import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Animated from 'react-native-reanimated';

import { formatEur, type Cents } from '@comandes/domain';
import { light } from '@comandes/theme';

import { arrival } from '@/motion';
import { useAnnounceChange } from '@/platform/announce';
import { useTheme } from '@/theme';
import { Button, Card, Glyph, Keypad, SuccessCheck, Text, type GlyphName, type KeypadKey } from '@/ui';

import { s } from '../strings.ts';
import { SetupProgress } from '../tap-to-pay/SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from '../tap-to-pay/tap-name.ts';
import {
  cashSummary,
  pieceLabel,
  QUICK_NOTES,
  type ChargeMethod,
  type ChargeView,
  type MethodState,
} from './charge-machine.ts';

/** The amount card (`A cobrar` + 60 px amount), with what's paid and left on a split. */
export function AmountCard({
  amountCents,
  balanceCents,
  paidCents,
}: {
  readonly amountCents: Cents;
  readonly balanceCents: Cents;
  readonly paidCents: Cents;
}): ReactNode {
  const split = amountCents < balanceCents;
  // Android and the web read the amount's live region; VoiceOver is told.
  useAnnounceChange(`${s.charge.toCharge} ${formatEur(amountCents)}`);
  return (
    <Card padding={18} style={{ alignItems: 'center', gap: 2 }}>
      <Text variant="label" size={14}>
        {s.charge.toCharge}
      </Text>
      <Text variant="amount" size={60} style={{ lineHeight: 63 }} accessibilityLiveRegion="polite">
        {formatEur(amountCents)}
      </Text>
      {split ? (
        <Text variant="sub">{s.charge.splitHint(formatEur(amountCents), formatEur(balanceCents))}</Text>
      ) : paidCents > 0 ? (
        <Text variant="sub">
          {s.charge.paid} {formatEur(paidCents)} · {s.charge.left} {formatEur(balanceCents)}
        </Text>
      ) : null}
    </Card>
  );
}

const METHOD_GLYPH: Readonly<Record<ChargeMethod, GlyphName>> = {
  tapToPay: 'tapToPay',
  stripeApp: 'tapToPay',
  cash: 'cash',
  externalTerminal: 'terminal',
  payLink: 'qr',
  giveAway: 'gift',
};

const METHOD_LABEL: Readonly<Record<ChargeMethod, string>> = {
  // Apple's label on iPhone, «Tap to Pay a l’iPhone» (HIG › Tap to Pay on iPhone; review guide 5.4).
  tapToPay: TAP_TO_PAY_NAME,
  stripeApp: s.charge.stripeApp,
  cash: s.charge.cash,
  externalTerminal: s.charge.terminal,
  payLink: s.charge.qr,
  giveAway: s.charge.giveAway,
};

export function methodLabel(method: ChargeMethod): string {
  return METHOD_LABEL[method];
}

/**
 * The methods (Main mockup › CHARGE): Tap to Pay big and first (or, where it can't be used, Stripe's app in its
 * place), then a 2 × 2 grid, each with why it can't be used now. The Tap to Pay button is never greyed out (Apple's
 * review guide, 5.1–5.3): when it can't charge now, pressing it says why (`onBlocked`).
 */
export function MethodsPanel({
  methods,
  onChoose,
  onBlocked,
  onPart,
  partLabel,
}: {
  readonly methods: readonly MethodState[];
  readonly onChoose: (method: ChargeMethod) => void;
  readonly onBlocked: (message: string) => void;
  readonly onPart: () => void;
  readonly partLabel: string;
}): ReactNode {
  const shown = methods.filter((method) => method.shown);
  const card = shown.find((method) => method.method === 'tapToPay' || method.method === 'stripeApp');
  const rest = shown.filter((method) => method.method !== 'tapToPay' && method.method !== 'stripeApp');
  return (
    <View style={{ gap: 10 }}>
      {card === undefined ? null : (
        <View style={{ gap: 4 }}>
          <Button
            label={METHOD_LABEL[card.method]}
            icon={METHOD_GLYPH[card.method]}
            variant="primary"
            size="lg"
            disabled={!card.enabled}
            {...(card.hint === undefined ? {} : { accessibilityHint: card.hint })}
            onPress={() => {
              if (card.blocked === undefined) onChoose(card.method);
              else onBlocked(card.blocked);
            }}
          />
          {card.hint === undefined ? null : (
            <Text variant="sub" align="center">
              {card.hint}
            </Text>
          )}
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {rest.map((method) => (
          <View key={method.method} style={{ width: '48%', flexGrow: 1, gap: 4 }}>
            <Button
              label={METHOD_LABEL[method.method]}
              icon={METHOD_GLYPH[method.method]}
              disabled={!method.enabled}
              style={{ minHeight: 60 }}
              {...(method.hint === undefined ? {} : { accessibilityHint: method.hint })}
              onPress={() => {
                onChoose(method.method);
              }}
            />
            {method.hint === undefined || method.enabled ? null : (
              <Text variant="caption" align="center" numberOfLines={2}>
                {method.hint}
              </Text>
            )}
          </View>
        ))}
      </View>
      <Button label={partLabel} variant="tint" size="sm" onPress={onPart} style={{ alignSelf: 'center' }} />
    </View>
  );
}

/** «Cobrar una part»: the keypad for the part. */
export function PartPanel({
  entryCents,
  balanceCents,
  onKey,
}: {
  readonly entryCents: Cents;
  readonly balanceCents: Cents;
  readonly onKey: (key: KeypadKey) => void;
}): ReactNode {
  const tooMuch = entryCents > balanceCents;
  useAnnounceChange(formatEur(entryCents));
  return (
    <View style={{ gap: 12 }}>
      <Text variant="section">{s.charge.partTitle}</Text>
      <Card padding={14} style={{ paddingHorizontal: 18 }}>
        <Text
          variant="amount"
          size={48}
          accessibilityLiveRegion="polite"
          {...(tooMuch ? { tone: 'bad' as const } : {})}
        >
          {formatEur(entryCents)}
        </Text>
        <Text variant="sub" {...(tooMuch ? { tone: 'bad' as const } : {})}>
          {s.charge.partTooMuch(formatEur(balanceCents))}
        </Text>
      </Card>
      <Keypad onKey={onKey} />
    </View>
  );
}

/** Cash (Main mockup › CASH): what's due, what they gave, the change big with its notes and coins. */
export function CashPanel({
  screen,
  onAdd,
  onExact,
  onClear,
  onKey,
}: {
  readonly screen: Extract<ChargeView, { view: 'cash' }>;
  readonly onAdd: (cents: Cents) => void;
  readonly onExact: () => void;
  readonly onClear: () => void;
  readonly onKey: (key: KeypadKey) => void;
}): ReactNode {
  const { colors } = useTheme();
  const summary = cashSummary(screen);
  // What they gave, then the change (or what's missing): read from the live regions on Android and the web, told to
  // VoiceOver.
  useAnnounceChange(
    !summary.enough
      ? screen.tenderedCents > 0
        ? s.cash.notEnough(formatEur(summary.missingCents))
        : undefined
      : summary.changeCents === undefined || summary.changeCents === 0
        ? s.cash.noChange
        : `${s.cash.change} ${formatEur(summary.changeCents)}`,
  );
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Card padding={12} style={{ flex: 1, paddingHorizontal: 16 }}>
          <Text variant="label">{s.charge.toCharge}</Text>
          <Text variant="amount" size={32} style={{ lineHeight: 40 }}>
            {formatEur(screen.amountCents)}
          </Text>
        </Card>
        <Card padding={12} style={{ flex: 1, paddingHorizontal: 16 }}>
          <Text variant="label">{s.cash.given}</Text>
          <Text variant="amount" size={32} style={{ lineHeight: 40 }} accessibilityLiveRegion="polite">
            {formatEur(screen.tenderedCents)}
          </Text>
        </Card>
      </View>
      <View
        accessible
        accessibilityLiveRegion="polite"
        style={{
          alignItems: 'center',
          gap: 8,
          padding: 16,
          borderRadius: 26,
          backgroundColor: summary.enough ? colors.okBg : colors.surface2,
        }}
      >
        <Text variant="h" color={summary.enough ? colors.okText : colors.text2}>
          {s.cash.change}
        </Text>
        <Text
          variant="amount"
          size={64}
          style={{ lineHeight: 66 }}
          color={summary.enough ? colors.okText : colors.text2}
        >
          {summary.changeCents === undefined ? '—' : formatEur(summary.changeCents)}
        </Text>
        {summary.enough ? (
          summary.pieces.length === 0 ? (
            <Text variant="bodyStrong" color={colors.okText}>
              {s.cash.noChange}
            </Text>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
              {summary.pieces.map((piece) => (
                <View
                  key={piece.valueCents}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                    borderRadius: 999,
                    backgroundColor: colors.surface,
                  }}
                >
                  <Text variant="label" size={14} color={colors.text}>
                    {pieceLabel(piece)}
                  </Text>
                </View>
              ))}
            </View>
          )
        ) : screen.tenderedCents > 0 ? (
          <Text variant="bodyStrong" tone="bad">
            {s.cash.notEnough(formatEur(summary.missingCents))}
          </Text>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <QuickKey label={s.cash.exact} onPress={onExact} />
        {QUICK_NOTES.map((note) => (
          <QuickKey
            key={note}
            label={formatEur(note, { decimals: 'whenNeeded' })}
            accessibilityLabel={s.cash.quick(formatEur(note, { decimals: 'whenNeeded' }))}
            onPress={() => {
              onAdd(note);
            }}
          />
        ))}
        <QuickKey label={s.cash.clear} onPress={onClear} />
      </View>
      <Keypad onKey={onKey} keyHeight={48} />
    </View>
  );
}

function QuickKey({
  label,
  onPress,
  accessibilityLabel,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}): ReactNode {
  return (
    <View style={{ width: '31.5%', flexGrow: 1 }}>
      <Button
        label={label}
        onPress={onPress}
        {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
        style={{ minHeight: 52 }}
      />
    </View>
  );
}

/** Datàfon: charge it on the bank's terminal, then confirm here. */
export function TerminalPanel({ amountCents }: { readonly amountCents: Cents }): ReactNode {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: 14, paddingVertical: 12 }}>
      <View
        style={{
          width: 120,
          height: 120,
          borderRadius: 60,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.primarySoft,
        }}
      >
        <Glyph name="terminal" size={64} color={colors.primary} />
      </View>
      <Text variant="amount" size={52}>
        {formatEur(amountCents)}
      </Text>
      <Text variant="section" align="center">
        {s.terminal.title}
      </Text>
      <Text variant="body" tone="secondary" align="center">
        {s.terminal.detail}
      </Text>
    </View>
  );
}

/**
 * Stripe's own Terminal app (stripe-app.ts): no link can fill it in, so the amount and the note show big, with the
 * steps, until the payment reaches the order (the balance drops) and the sheet turns to «Cobrat».
 */
export function StripeAppPanel({
  screen,
  note,
}: {
  readonly screen: Extract<ChargeView, { view: 'stripeApp' }>;
  /** The order number for the note: undefined until the order is here, null if it has none (on the spot). */
  readonly note: string | null | undefined;
}): ReactNode {
  const { colors } = useTheme();
  const amount = formatEur(screen.amountCents);
  const ready = screen.phase === 'ready';
  const known = typeof note === 'string' ? note : undefined;
  return (
    <View style={{ gap: 14 }}>
      <Text variant="section" align="center" size={22}>
        {s.stripeApp.title}
      </Text>
      <View
        accessible
        accessibilityLabel={known === undefined ? `${s.stripeApp.amount} ${amount}` : s.stripeApp.a11y(amount, known)}
        style={{ flexDirection: 'row', gap: 10 }}
      >
        <Card padding={14} style={{ flex: 1, alignItems: 'center', gap: 2 }}>
          <Text variant="label" size={14}>
            {s.stripeApp.amount}
          </Text>
          <Text variant="amount" size={40} style={{ lineHeight: 46 }}>
            {amount}
          </Text>
        </Card>
        <Card padding={14} selected style={{ flex: 1, alignItems: 'center', gap: 2 }}>
          <Text variant="label" size={14} color={colors.primary}>
            {s.stripeApp.note}
          </Text>
          {ready ? (
            <Animated.View entering={arrival.entering}>
              <Text variant="amount" size={40} style={{ lineHeight: 46 }} color={colors.primary}>
                {known ?? '—'}
              </Text>
            </Animated.View>
          ) : screen.phase === 'placing' ? (
            <View style={{ height: 46, justifyContent: 'center' }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <View style={{ height: 46, justifyContent: 'center' }}>
              <Glyph name="warning" size={32} color={colors.badText} />
            </View>
          )}
        </Card>
      </View>
      {screen.phase === 'failed' ? (
        <Text variant="bodyStrong" tone="bad" align="center" accessibilityLiveRegion="polite">
          {screen.message}
        </Text>
      ) : (
        <View style={{ gap: 10 }}>
          {s.stripeApp.steps(known ?? s.stripeApp.theNumber).map((step, index) => (
            <View key={step} style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
              <View
                style={{
                  width: 30,
                  height: 30,
                  borderRadius: 15,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: colors.surface2,
                }}
              >
                <Text variant="bodyStrong">{String(index + 1)}</Text>
              </View>
              <Text variant="body" style={{ flex: 1 }}>
                {step}
              </Text>
            </View>
          ))}
          {ready && note === null ? (
            <Text variant="sub" tone="warn">
              {s.stripeApp.noNumberDetail}
            </Text>
          ) : null}
          <View
            accessibilityLiveRegion="polite"
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
          >
            <ActivityIndicator color={colors.text2} size="small" />
            <Text variant="sub" size={14}>
              {ready ? s.stripeApp.waiting : s.stripeApp.placing}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}

/** The pay QR (Main mockup › QR TO PAY), dark on light in both themes so phones can read it, until it's paid. */
export function QrPanel({
  screen,
  onRetry,
}: {
  readonly screen: Extract<ChargeView, { view: 'qr' }>;
  readonly onRetry: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const amount = formatEur(screen.amountCents);
  return (
    <View style={{ alignItems: 'center', gap: 14 }}>
      <Text variant="section" align="center" size={22}>
        {s.qr.title}
      </Text>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={s.qr.a11y(amount)}
        style={{
          width: 280,
          height: 280,
          borderRadius: 26,
          padding: 18,
          alignItems: 'center',
          justifyContent: 'center',
          // A QR stays dark on white in both themes, so any phone can read it.
          backgroundColor: light.colors.surface,
        }}
      >
        {screen.phase === 'showing' && screen.url !== undefined ? (
          <QRCode
            value={screen.url}
            size={244}
            color={light.colors.text}
            backgroundColor={light.colors.surface}
            ecl="M"
          />
        ) : screen.phase === 'creating' ? (
          <ActivityIndicator color={light.colors.primary} size="large" />
        ) : (
          <Glyph name="warning" size={48} color={light.colors.badText} />
        )}
      </View>
      <Text variant="amount" size={44}>
        {amount}
      </Text>
      {screen.phase === 'failed' ? (
        <View style={{ gap: 8, alignItems: 'center' }}>
          <Text variant="bodyStrong" tone="bad">
            {s.qr.failed}
          </Text>
          <Button label={s.qr.retry} variant="soft" onPress={onRetry} />
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <ActivityIndicator color={colors.text2} size="small" />
          <Text variant="sub" size={14}>
            {screen.phase === 'creating' ? s.qr.creating : s.qr.waiting}
          </Text>
        </View>
      )}
    </View>
  );
}

/**
 * Tap to Pay (Main mockup › TAP TO PAY): the big ring, the amount, and an honest line about where it's at (Apple's
 * review guide): still being set up, with the progress (3.9.1, 5.7); waiting for the card under Apple's screen; the
 * card read and the bank asked (5.8); and how it ended (5.9: declined, timed out). `blocked` says why it can't charge
 * now (5.3).
 */
export function TapPanel({
  screen,
  progress,
}: {
  readonly screen: Extract<ChargeView, { view: 'tapToPay' }>;
  /** The phone's setup progress (0–100) while it's still being set up, when known. */
  readonly progress: number | undefined;
}): ReactNode {
  const { colors } = useTheme();
  const failed = screen.phase === 'failed';
  const blocked = screen.phase === 'blocked';
  const bad = failed || blocked;
  const title =
    screen.phase === 'blocked'
      ? (screen.message ?? s.tap.blocked)
      : screen.phase === 'preparing'
        ? s.tap.notReady(TAP_TO_PAY_NAME)
        : screen.phase === 'creating'
          ? s.tap.creating
          : screen.phase === 'waiting'
            ? s.tap.present
            : screen.phase === 'processing'
              ? s.tap.processing
              : s.tap.failure[screen.failure ?? 'failed'];
  const hint =
    screen.phase === 'preparing'
      ? s.tap.notReadyHint
      : screen.phase === 'waiting'
        ? s.tap.presentHint
        : screen.phase === 'processing'
          ? s.tap.processingHint
          : failed
            ? `${screen.message ?? s.tap.unavailable} ${s.tap.fallback}`
            : undefined;
  // Still being set up: Apple's guide wants that said, with the progress when the SDK gives it.
  const settingUp = screen.phase === 'preparing' && progress !== undefined;
  return (
    <View
      accessible
      accessibilityLiveRegion="polite"
      style={{
        alignItems: 'center',
        gap: 16,
        padding: 20,
        borderRadius: 28,
        borderWidth: 3,
        borderStyle: 'dashed',
        borderColor: failed ? colors.badText : blocked ? colors.warnText : colors.primary,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{
          width: 150,
          height: 150,
          borderRadius: 75,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: failed ? colors.badBg : blocked ? colors.warnBg : colors.primarySoft,
        }}
      >
        {screen.phase === 'preparing' || screen.phase === 'creating' || screen.phase === 'processing' ? (
          <ActivityIndicator color={colors.primary} size="large" />
        ) : (
          <Animated.View key={screen.phase} entering={arrival.entering}>
            <Glyph
              name={bad ? 'warning' : 'tapToPay'}
              size={92}
              color={failed ? colors.badText : blocked ? colors.warnText : colors.primary}
            />
          </Animated.View>
        )}
      </View>
      <Text variant="amount" size={56} style={{ lineHeight: 58 }}>
        {formatEur(screen.amountCents)}
      </Text>
      {settingUp ? (
        <SetupProgress percent={progress} />
      ) : (
        <Text
          variant="section"
          size={22}
          align="center"
          {...(failed ? { tone: 'bad' as const } : blocked ? { tone: 'warn' as const } : {})}
        >
          {title}
        </Text>
      )}
      {hint === undefined || settingUp ? null : (
        <Text variant="sub" size={14} align="center">
          {hint}
        </Text>
      )}
    </View>
  );
}

/** «Fet!» (Main mockup › DONE): the check, what was taken, and what's still owed. */
export function SuccessPanel({
  screen,
  preparing = false,
  cashBox,
}: {
  readonly screen: Extract<ChargeView, { view: 'success' }>;
  /** An on-the-spot order the bar is still preparing (domain.md › Handover per kind). */
  readonly preparing?: boolean;
  /** Where the cash went: «la teva caixa», or the station's on a shared tablet («la caixa de la Barra»). */
  readonly cashBox: string;
}): ReactNode {
  const amount = formatEur(screen.amountCents);
  const title =
    screen.method === 'giveAway' ? s.done2.given : screen.method === 'payLink' ? s.done2.paid : s.done2.charged;
  const detail = successDetail(screen, amount, cashBox);
  return (
    <View style={{ alignItems: 'center', gap: 14, paddingTop: 8 }}>
      <SuccessCheck />
      <View accessibilityRole="alert" accessibilityLiveRegion="assertive" style={{ alignItems: 'center', gap: 8 }}>
        <Text variant="hero">{title}</Text>
        <Text variant="lead" tone="secondary" align="center">
          {detail}
        </Text>
        {screen.leftCents > 0 ? (
          <Text variant="amount" size={28} tone="warn">
            {s.done2.leftToPay(formatEur(screen.leftCents))}
          </Text>
        ) : null}
        {preparing ? (
          <View style={{ alignItems: 'center', gap: 2, marginTop: 4 }}>
            <Text variant="section" tone="info">
              {s.done.preparing}
            </Text>
            <Text variant="sub">{s.done.preparingDetail}</Text>
          </View>
        ) : null}
        {screen.queued ? <Text variant="sub">{s.done2.queued}</Text> : null}
      </View>
    </View>
  );
}

function successDetail(screen: Extract<ChargeView, { view: 'success' }>, amount: string, cashBox: string): string {
  switch (screen.method) {
    case 'cash':
      return screen.changeCents === undefined || screen.changeCents === 0
        ? s.done2.cashExact(cashBox)
        : s.done2.cashDetail(formatEur(screen.changeCents), cashBox);
    case 'externalTerminal':
      return s.done2.terminalDetail(amount);
    case 'payLink':
      return s.done2.qrDetail(amount);
    case 'tapToPay':
      return s.done2.chargedWith(amount, TAP_TO_PAY_NAME);
    case 'stripeApp':
      return s.done2.chargedWith(amount, s.stripeApp.via);
    case 'giveAway':
      return s.giveAway.detail(
        screen.givenTo ?? (screen.reason === undefined ? s.charge.giveAway : s.giveAway.reasons[screen.reason]),
      );
  }
}
