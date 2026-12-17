import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Animated from 'react-native-reanimated';

import { formatEur, type Cents } from '@comandes/domain';
import { light } from '@comandes/theme';

import { arrival, listItem } from '@/motion';
import { announce, useAnnounceChange } from '@/platform/announce';
import { useTheme } from '@/theme';
import {
  Button,
  Card,
  Glyph,
  Keypad,
  SuccessCheck,
  Text,
  type ButtonVariant,
  type GlyphName,
  type KeypadKey,
} from '@/ui';

import { s } from '../strings.ts';
import { SetupProgress } from '../tap-to-pay/SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from '../tap-to-pay/tap-name.ts';
import {
  cashSummary,
  pieceLabel,
  quickNotes,
  tapInFlight,
  type ChargeMethod,
  type ChargeView,
  type MethodState,
  type TapInline,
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
  // On iPhone the `tapToPay` glyph is Apple's `wave.3.right.circle`, which only Tap to Pay on iPhone may use (Apple's
  // review guide 5.5). This button opens Stripe's app, so there it shows that it leaves the app.
  stripeApp: Platform.OS === 'ios' ? 'external' : 'tapToPay',
  cash: 'cash',
  externalTerminal: 'terminal',
  payLink: 'qr',
  giveAway: 'gift',
};

const METHOD_LABEL: Readonly<Record<ChargeMethod, string>> = {
  // Apple's label on iPhone, «Tap to Pay en iPhone» (HIG › Tap to Pay on iPhone; review guide 5.4).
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
 * review guide, 5.1–5.3): when it can't charge now, pressing it says why, under it (`onBlocked`).
 *
 * A Tap to Pay attempt stays on this view until a card is read (`tap`): the button stays exactly as it is, Apple's
 * label and symbol (5.3), with «Preparant…» under it while the payment is made, and Apple's screen opens over the sheet
 * (5.6). Pressed while it still connects or Apple configures the phone, the sheet shows `TapPreparingPanel` instead
 * (5.7). A failure before a card was read shows under the button; pressing it again retries. The other methods stay
 * usable meanwhile: picking one drops the attempt.
 */
export function MethodsPanel({
  methods,
  tap,
  onChoose,
  onBlocked,
  onPart,
  partLabel,
}: {
  readonly methods: readonly MethodState[];
  /** Tap to Pay on this view, before a card is read. */
  readonly tap: TapInline | undefined;
  readonly onChoose: (method: ChargeMethod) => void;
  readonly onBlocked: (message: string) => void;
  readonly onPart: () => void;
  readonly partLabel: string;
}): ReactNode {
  const shown = methods.filter((method) => method.shown);
  const card = shown.find((method) => method.method === 'tapToPay' || method.method === 'stripeApp');
  const rest = shown.filter((method) => method.method !== 'tapToPay' && method.method !== 'stripeApp');
  const busy = card?.method === 'tapToPay' && tapInFlight(tap);
  return (
    <View style={{ gap: 10 }}>
      {card === undefined ? null : (
        <View style={{ gap: 6 }}>
          <Button
            // Apple 5.3: the button keeps Apple's label while it works; «Preparant…» goes under it (TapLine).
            label={METHOD_LABEL[card.method]}
            icon={METHOD_GLYPH[card.method]}
            variant="primary"
            size="lg"
            // Apple 5.3, 5.5: never altered, so no spinner on it (not `loading` either, which swaps the symbol for
            // one); a press while it works is ignored.
            disabled={!card.enabled}
            accessibilityLabel={busy ? `${METHOD_LABEL[card.method]}: ${s.tap.preparing}` : METHOD_LABEL[card.method]}
            {...(card.hint === undefined ? {} : { accessibilityHint: card.hint })}
            onPress={() => {
              if (busy) return;
              if (card.blocked === undefined) onChoose(card.method);
              else onBlocked(card.blocked);
            }}
          />
          {card.method === 'tapToPay' && tap !== undefined ? (
            <TapLine tap={tap} />
          ) : card.hint === undefined ? null : (
            <Text variant="sub" align="center">
              {card.hint}
            </Text>
          )}
        </View>
      )}
      <Animated.View layout={listItem.layout} style={{ gap: 10 }}>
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
      </Animated.View>
    </View>
  );
}

/**
 * What's under the Tap to Pay button during an attempt: «Preparant…» while it gets ready and creates the payment (the
 * button keeps Apple's label, 5.3), or why it can't charge or failed before a card was read, as an alert. While it
 * still connects or Apple configures the phone, the sheet shows `TapPreparingPanel` instead of the methods.
 */
function TapLine({ tap }: { readonly tap: TapInline }): ReactNode {
  switch (tap.phase) {
    case 'preparing':
    case 'creating':
    case 'waiting':
      return (
        <Animated.View entering={listItem.entering} exiting={listItem.exiting}>
          <Text variant="sub" align="center" accessibilityLiveRegion="polite">
            {s.tap.preparing}
          </Text>
        </Animated.View>
      );
    case 'blocked':
    case 'failed':
      return (
        <TapNotice
          key={`${tap.phase}:${tap.message}`}
          tone={tap.phase === 'failed' ? 'bad' : 'warn'}
          message={tap.message}
          {...(tap.title === undefined ? {} : { title: tap.title })}
        />
      );
  }
}

/** A reason under the Tap to Pay button, read out at once: «No s'ha cobrat» and why, or why it can't charge now. */
function TapNotice({
  tone,
  message,
  title: ownTitle,
}: {
  readonly tone: 'bad' | 'warn';
  readonly message: string;
  readonly title?: string;
}): ReactNode {
  const { colors } = useTheme();
  const title = ownTitle ?? (tone === 'bad' ? s.tap.failure.failed : undefined);
  const spoken = title === undefined ? message : `${title}. ${message}`;
  useEffect(() => {
    // Android and the web read the live region; VoiceOver is told.
    announce(spoken, { assertive: tone === 'bad', liveRegion: true });
  }, [spoken, tone]);
  return (
    <Animated.View
      entering={listItem.entering}
      exiting={listItem.exiting}
      role="alert"
      accessible
      accessibilityLiveRegion={tone === 'bad' ? 'assertive' : 'polite'}
      accessibilityLabel={spoken}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 10,
        paddingHorizontal: 14,
        borderRadius: 18,
        backgroundColor: tone === 'bad' ? colors.badBg : colors.warnBg,
      }}
    >
      <Glyph name="warning" size={22} color={tone === 'bad' ? colors.badText : colors.warnText} />
      <View style={{ flex: 1, gap: 2 }}>
        {title === undefined ? null : (
          <Text variant="bodyStrong" tone="bad">
            {title}
          </Text>
        )}
        <Text variant="body" {...(tone === 'bad' ? { tone: 'bad' as const } : { tone: 'warn' as const })}>
          {message}
        </Text>
      </View>
    </Animated.View>
  );
}

/**
 * Apple's review guide, 5.7: Tap to Pay pressed while it still connects, or while Apple configures the phone, shows an
 * "initializing" screen that says it will be ready soon: Apple's symbol, «Tap to Pay en iPhone s'està preparant»,
 * and the configuration's progress when the SDK reports it (3.9.1). Apple's screen then opens by itself; the sheet's
 * back chip returns to the methods, dropping the attempt.
 */
export function TapPreparingPanel({ progress }: { readonly progress: number | undefined }): ReactNode {
  const { colors } = useTheme();
  const title = s.tap.preparingTitle(TAP_TO_PAY_NAME);
  useEffect(() => {
    // Android and the web read the live region; VoiceOver is told.
    announce(`${title}. ${s.tap.preparingBody}`, { liveRegion: true });
  }, [title]);
  return (
    <Card padding={24} style={{ alignItems: 'center', gap: 12 }}>
      <View
        style={{
          width: 88,
          height: 88,
          borderRadius: 44,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.primarySoft,
        }}
      >
        <Glyph name="tapToPay" size={52} color={colors.primary} />
      </View>
      <Text variant="heading" align="center" accessibilityRole="header">
        {title}
      </Text>
      <Text variant="lead" tone="secondary" align="center" accessibilityLiveRegion="polite">
        {s.tap.preparingBody}
      </Text>
      <SetupProgress percent={progress} heading={false} label={progress !== undefined} />
    </Card>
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
  said,
  onSaid,
  onAdd,
  onExact,
  onClear,
  onKey,
}: {
  readonly screen: Extract<ChargeView, { view: 'cash' }>;
  /** What the customer said they'd pay with (orders/paying.ts › saidTender): the first quick amount after the exact one. */
  readonly said: Cents | undefined;
  readonly onSaid: (cents: Cents) => void;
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
        {said === undefined ? null : (
          <QuickKey
            label={formatEur(said, { decimals: 'whenNeeded' })}
            accessibilityLabel={s.cash.said(formatEur(said, { decimals: 'whenNeeded' }))}
            variant="tint"
            onPress={() => {
              onSaid(said);
            }}
          />
        )}
        {quickNotes(said).map((note) => (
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
  variant = 'plain',
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
  readonly variant?: ButtonVariant;
}): ReactNode {
  return (
    <View style={{ width: '31.5%', flexGrow: 1 }}>
      <Button
        label={label}
        variant={variant}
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
 * Tap to Pay once Apple's screen read a card (Main mockup › TAP TO PAY): the big ring, the amount, and an honest line
 * (Apple's review guide): the bank asked (5.8), then how it ended when it didn't go through (5.9: declined, timed
 * out, or failed). Everything before the card was read happens on the methods view.
 */
export function TapPanel({ screen }: { readonly screen: Extract<ChargeView, { view: 'tapToPay' }> }): ReactNode {
  const { colors } = useTheme();
  const failed = screen.phase === 'failed';
  const title = failed ? (screen.title ?? s.tap.failure[screen.failure ?? 'failed']) : s.tap.processing;
  // Another method only when it wasn't charged: a title of its own says it was.
  const hint = failed
    ? screen.title === undefined
      ? `${screen.message ?? s.tap.unavailable} ${s.tap.fallback}`
      : (screen.message ?? '')
    : s.tap.processingHint;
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
        borderColor: failed ? colors.badText : colors.primary,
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
          backgroundColor: failed ? colors.badBg : colors.primarySoft,
        }}
      >
        {failed ? (
          <Animated.View entering={arrival.entering}>
            <Glyph name="warning" size={92} color={colors.badText} />
          </Animated.View>
        ) : (
          <ActivityIndicator color={colors.primary} size="large" />
        )}
      </View>
      <Text variant="amount" size={56} style={{ lineHeight: 58 }}>
        {formatEur(screen.amountCents)}
      </Text>
      <Text variant="section" size={22} align="center" {...(failed ? { tone: 'bad' as const } : {})}>
        {title}
      </Text>
      <Text variant="sub" size={14} align="center">
        {hint}
      </Text>
    </View>
  );
}

/** «Fet!» (Main mockup › DONE): the check, what was taken, and what's still owed. */
export function SuccessPanel({
  screen,
  preparing = false,
  handoff,
  cashBox,
}: {
  readonly screen: Extract<ChargeView, { view: 'success' }>;
  /** A sale with something still to come: the number to call out, or the table it goes to. What to tell the customer. */
  readonly handoff?: { readonly label: string; readonly detail: string } | undefined;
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
        {handoff === undefined ? null : (
          <Animated.View entering={arrival.entering} style={{ alignItems: 'center', gap: 2, marginTop: 6 }}>
            <Text variant="amount" size={44} align="center" style={{ lineHeight: 50 }}>
              {handoff.label}
            </Text>
            <Text variant="sub" size={15} align="center">
              {handoff.detail}
            </Text>
          </Animated.View>
        )}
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
