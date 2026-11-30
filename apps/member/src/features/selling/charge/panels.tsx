import type { ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { formatEur, GIVE_AWAY_REASONS, type Cents, type GiveAwayReason } from '@comandes/domain';
import { light } from '@comandes/theme';

import { useAnnounceChange } from '@/platform/announce';
import { useTheme } from '@/theme';
import { Button, Card, Glyph, Keypad, SuccessCheck, Text, TextField, type GlyphName, type KeypadKey } from '@/ui';

import { s } from '../strings.ts';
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
  cash: 'cash',
  externalTerminal: 'terminal',
  payLink: 'qr',
  giveAway: 'gift',
};

const METHOD_LABEL: Readonly<Record<ChargeMethod, string>> = {
  tapToPay: s.charge.tapToPay,
  cash: s.charge.cash,
  externalTerminal: s.charge.terminal,
  payLink: s.charge.qr,
  giveAway: s.charge.giveAway,
};

export function methodLabel(method: ChargeMethod): string {
  return METHOD_LABEL[method];
}

/** The methods (Main mockup › CHARGE): Tap to Pay big, then a 2 × 2 grid, each with why it can't be used now. */
export function MethodsPanel({
  methods,
  onChoose,
  onPart,
  partLabel,
}: {
  readonly methods: readonly MethodState[];
  readonly onChoose: (method: ChargeMethod) => void;
  readonly onPart: () => void;
  readonly partLabel: string;
}): ReactNode {
  const shown = methods.filter((method) => method.shown);
  const tap = shown.find((method) => method.method === 'tapToPay');
  const rest = shown.filter((method) => method.method !== 'tapToPay');
  return (
    <View style={{ gap: 10 }}>
      {tap === undefined ? null : (
        <View style={{ gap: 4 }}>
          <Button
            label={s.charge.tapToPay}
            icon="tapToPay"
            variant="primary"
            size="lg"
            disabled={!tap.enabled}
            onPress={() => {
              onChoose('tapToPay');
            }}
          />
          {tap.hint === undefined ? null : (
            <Text variant="sub" align="center">
              {tap.hint}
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

/** Tap to Pay (Main mockup › TAP TO PAY): the big ring, the amount, and an honest line about where it's at. */
export function TapPanel({ screen }: { readonly screen: Extract<ChargeView, { view: 'tapToPay' }> }): ReactNode {
  const { colors } = useTheme();
  const failed = screen.phase === 'failed';
  const title =
    screen.phase === 'preparing'
      ? s.tap.preparing
      : screen.phase === 'creating'
        ? s.tap.creating
        : screen.phase === 'waiting'
          ? s.tap.present
          : screen.phase === 'processing'
            ? s.tap.processing
            : (screen.message ?? s.tap.unavailable);
  const hint =
    screen.phase === 'waiting'
      ? s.tap.presentHint
      : screen.phase === 'processing'
        ? s.tap.processingHint
        : failed
          ? s.tap.fallback
          : undefined;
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
        {screen.phase === 'preparing' || screen.phase === 'creating' ? (
          <ActivityIndicator color={colors.primary} size="large" />
        ) : (
          <Glyph name={failed ? 'warning' : 'tapToPay'} size={92} color={failed ? colors.badText : colors.primary} />
        )}
      </View>
      <Text variant="amount" size={56} style={{ lineHeight: 58 }}>
        {formatEur(screen.amountCents)}
      </Text>
      <Text variant="section" size={22} align="center" {...(failed ? { tone: 'bad' as const } : {})}>
        {title}
      </Text>
      {hint === undefined ? null : (
        <Text variant="sub" size={14} align="center">
          {hint}
        </Text>
      )}
    </View>
  );
}

/** «Invitació»: the reason, and a note for «Una altra». */
export function GiveAwayPanel({
  screen,
  onReason,
  onNote,
}: {
  readonly screen: Extract<ChargeView, { view: 'giveAway' }>;
  readonly onReason: (reason: GiveAwayReason) => void;
  readonly onNote: (note: string) => void;
}): ReactNode {
  const { colors } = useTheme();
  return (
    <View style={{ gap: 12 }}>
      <Text variant="section" size={22}>
        {s.giveAway.title}
      </Text>
      {GIVE_AWAY_REASONS.map((reason) => {
        const picked = screen.reason === reason;
        return (
          <Button
            key={reason}
            label={s.giveAway.reasons[reason]}
            variant={picked ? 'primary' : 'plain'}
            style={{ minHeight: 60 }}
            trailing={
              <Glyph
                name={picked ? 'check' : 'chevronRight'}
                size={20}
                color={picked ? colors.onPrimary : colors.text3}
              />
            }
            onPress={() => {
              onReason(reason);
            }}
          />
        );
      })}
      {screen.reason === 'other' ? (
        <TextField
          label={s.giveAway.note}
          placeholder={s.giveAway.notePlaceholder}
          value={screen.note}
          onChangeText={onNote}
          maxLength={200}
          autoFocus
        />
      ) : null}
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
      return s.done2.chargedWith(amount, s.charge.tapToPay);
    case 'giveAway':
      return s.giveAway.detail(screen.reason === undefined ? s.charge.giveAway : s.giveAway.reasons[screen.reason]);
  }
}
