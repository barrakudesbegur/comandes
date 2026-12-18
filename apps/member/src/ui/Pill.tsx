import type { ReactNode } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { Cents, OrderStatus, PaymentState } from '@comandes/domain';
import { boxShadow, light, type Colors } from '@comandes/theme';

import { useBump } from '@/motion';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { Text } from './Text.tsx';

/**
 * Small labels:
 * - `Pill`: a status, in the theme's status pairs (`ok`, `warn`, `bad`, `info`), on any surface;
 * - `Tag`: a sticker on a product card ("Queden 8", "tria"): light in both themes, slightly tilted (alcohol's
 *   no-under-18 sign is `AgeSign`);
 * - `Badge`: a count on a tab or a list (`--count`), which bumps when it goes up;
 * - `MembersOnlyPill` and `MembersOnlyMark`: «Només membres» (ADR 0019), in words or as a struck eye.
 */
export type PillTone =
  'neutral' | 'info' | 'ok' | 'warn' | 'bad' | 'okStrong' | 'count' | 'surface' | 'pickup' | 'table' | 'place' | 'now';

function pillColors(colors: Colors, tone: PillTone): { readonly background: string; readonly foreground: string } {
  switch (tone) {
    case 'neutral':
      return { background: colors.surface2, foreground: colors.text2 };
    case 'info':
      return { background: colors.infoBg, foreground: colors.infoText };
    case 'ok':
      return { background: colors.okBg, foreground: colors.okText };
    case 'warn':
      return { background: colors.warnBg, foreground: colors.warnText };
    case 'bad':
      return { background: colors.badBg, foreground: colors.badText };
    case 'okStrong':
      return { background: colors.okStrong, foreground: colors.onOkStrong };
    case 'count':
      return { background: colors.count, foreground: colors.onCount };
    case 'surface':
      return { background: colors.surface, foreground: colors.text };
    // The bar view's handover kinds (`[data-kind]` in BarView): pickup mint, table butter, place lilac, now peach.
    case 'pickup':
      return { background: colors.catDrink, foreground: colors.text };
    case 'table':
      return { background: colors.catBeer, foreground: colors.text };
    case 'place':
      return { background: colors.catMix, foreground: colors.text };
    case 'now':
      return { background: colors.catFood, foreground: colors.text };
  }
}

export interface PillProps {
  readonly label: string;
  readonly tone?: PillTone;
  readonly glyph?: GlyphName;
  readonly size?: 'sm' | 'md';
  readonly style?: StyleProp<ViewStyle>;
  /** What screen readers say instead of `label`, when the label is a symbol or says too little. */
  readonly accessibilityLabel?: string;
}

export function Pill({ label, tone = 'neutral', glyph, size = 'sm', style, accessibilityLabel }: PillProps): ReactNode {
  const { colors } = useTheme();
  const { background, foreground } = pillColors(colors, tone);
  // A spoken label replaces the text: one element on native; on the web a labelled image, since a plain element
  // can't carry a label there.
  const spoken =
    accessibilityLabel === undefined
      ? {}
      : Platform.OS === 'web'
        ? { role: 'img' as const, accessibilityLabel }
        : { accessible: true, accessibilityLabel };
  return (
    <View
      {...spoken}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          alignSelf: 'flex-start',
          gap: 5,
          paddingHorizontal: size === 'md' ? 12 : 10,
          paddingVertical: size === 'md' ? 5 : 3,
          borderRadius: 999,
          backgroundColor: background,
        },
        style,
      ]}
    >
      {glyph === undefined ? null : <Glyph name={glyph} color={foreground} size={size === 'md' ? 15 : 13} />}
      <Text variant="label" size={size === 'md' ? 14 : 12} color={foreground} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/**
 * A price's label (ADR 0013), quiet, next to the price: «Des de la Quina 3». Shown as it was set; it shrinks and
 * ellipsises rather than push the price away.
 */
export function PriceLabelPill({
  label,
  style,
}: {
  readonly label: string;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  return <Pill label={label} tone="surface" style={[{ flexShrink: 1, maxWidth: '100%' }, style]} />;
}

const statusTone: Readonly<Record<OrderStatus, PillTone>> = {
  awaitingPayment: 'warn',
  placed: 'info',
  ready: 'ok',
  handedOver: 'neutral',
  cancelled: 'bad',
  expired: 'neutral',
};

/** An order's progress, in its status pair (MemberOrders › status()). A taken delivery reads "De camí · Marc". */
export function OrderStatusPill({
  status,
  takenBy,
  size,
}: {
  readonly status: OrderStatus;
  readonly takenBy?: string | undefined;
  readonly size?: 'sm' | 'md';
}): ReactNode {
  const taken = status === 'ready' && takenBy !== undefined;
  const tone: PillTone = taken ? 'warn' : statusTone[status];
  const label = taken ? `${t.orders.status.taken} · ${takenBy}` : t.orders.status[status];
  return <Pill label={label} tone={tone} {...(size === undefined ? {} : { size })} />;
}

/** Paid or not, and how much is still owed (MemberOrders › badge()). */
export function PaymentPill({
  state,
  owed,
  refunded = false,
  size,
}: {
  readonly state: PaymentState;
  readonly owed: Cents;
  readonly refunded?: boolean;
  readonly size?: 'sm' | 'md';
}): ReactNode {
  const sized = size === undefined ? {} : { size };
  if (refunded && state !== 'partlyPaid' && state !== 'unpaid') {
    return <Pill label={t.orders.payment.refunded} tone="bad" {...sized} />;
  }
  switch (state) {
    case 'nothingDue':
      return <Pill label={t.orders.payment.nothingDue} tone="neutral" {...sized} />;
    case 'paid':
      return <Pill label={t.orders.payment.paid} tone="okStrong" {...sized} />;
    case 'unpaid':
      return <Pill label={t.orders.payment.unpaid(owed)} tone="warn" {...sized} />;
    case 'partlyPaid':
      return <Pill label={t.orders.payment.partlyPaid(owed)} tone="warn" {...sized} />;
  }
}

export type TagInk = 'default' | 'bad' | 'info' | 'warn' | 'card' | 'ok';

/**
 * A sticker label on a product card. It keeps the light theme's inks in dark too: the sticker itself stays light
 * (`--tag-bg`), as in the mockups. `off` is the dark "Esgotat" sticker.
 */
export function Tag({
  label,
  ink = 'default',
  tilt = 'left',
  off = false,
}: {
  readonly label: string;
  readonly ink?: TagInk;
  readonly tilt?: 'left' | 'right' | 'none';
  readonly off?: boolean;
}): ReactNode {
  const theme = useTheme();
  const inks: Readonly<Record<TagInk, string>> = {
    default: light.colors.text,
    bad: light.colors.badText,
    info: light.colors.infoText,
    warn: light.colors.warnText,
    card: light.colors.count,
    ok: light.colors.okText,
  };
  const degrees = tilt === 'none' ? 0 : theme.stickerTilt[tilt];
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: off ? theme.colors.text : theme.colors.tagBg,
        boxShadow: off ? undefined : boxShadow(theme.shadows.small),
        transform: [{ rotate: `${String(degrees)}deg` }],
      }}
    >
      <Text variant="label" size={11} color={off ? theme.colors.bg : inks[ink]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

/**
 * «Només membres» (ADR 0019): customers never see it, members sell it. The text form, on a surface: the sheet, a
 * manager's price rows, the catalog editor.
 */
export function MembersOnlyPill({ style }: { readonly style?: StyleProp<ViewStyle> }): ReactNode {
  return <Pill label={t.common.membersOnly} tone="info" glyph="eyeOff" {...(style === undefined ? {} : { style })} />;
}

export const MEMBERS_ONLY_MARK = 20;

/**
 * «Només membres» where there's no room for words: a struck eye in a small grape disc, ringed like the count badge,
 * on the corner of a board tile, a tray choice or a chip. Solid, so it shows on every tile colour (lilac is `infoBg`).
 * The control it sits on says it to screen readers, so it's hidden unless given a `label` (then it's a labelled image
 * of its own).
 */
export function MembersOnlyMark({
  label,
  style,
}: {
  readonly label?: string;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  const { colors } = useTheme();
  const spoken =
    label === undefined
      ? { 'aria-hidden': true as const }
      : Platform.OS === 'web'
        ? { role: 'img' as const, accessibilityLabel: label }
        : { accessible: true, accessibilityLabel: label };
  return (
    <View
      {...spoken}
      style={[
        {
          width: MEMBERS_ONLY_MARK,
          height: MEMBERS_ONLY_MARK,
          borderRadius: MEMBERS_ONLY_MARK / 2,
          borderWidth: 2,
          borderColor: colors.surface,
          backgroundColor: colors.primary,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Glyph name="eyeOff" color={colors.onPrimary} size={12} strokeWidth={2.6} />
    </View>
  );
}

/** A count badge (`.pa-count`): on the tab bar and on list headers. Hidden at 0. Bumps when the count goes up. */
export function Badge({ count, style }: { readonly count: number; readonly style?: StyleProp<ViewStyle> }): ReactNode {
  const theme = useTheme();
  const bump = useBump(count, 0.25);
  if (count <= 0) return null;
  return (
    <Animated.View
      style={[
        {
          minWidth: 20,
          minHeight: 20,
          paddingHorizontal: 5,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: theme.colors.surface,
          backgroundColor: theme.colors.count,
          alignItems: 'center',
          justifyContent: 'center',
        },
        bump,
        style,
      ]}
      aria-hidden
    >
      <Text
        variant="label"
        size={11}
        color={theme.colors.onCount}
        maxFontSizeMultiplier={1.2}
        style={{ lineHeight: 14 }}
      >
        {count > 99 ? '99+' : String(count)}
      </Text>
    </Animated.View>
  );
}
