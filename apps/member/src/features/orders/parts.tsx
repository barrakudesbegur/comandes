import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import { formatEur } from '@comandes/domain';

import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Glyph, Pill, Sticker, stickerSource, Text, type GlyphName, type PillTone } from '@/ui';

import { destinationOf, lineDetail, lineName, type Destination, type OrderLine } from './model.ts';
import { s } from './strings.ts';

/** The pieces the orders screens share: where an order goes, its big number, a line, the stickers of its lines. */

function destinationGlyph(destination: Destination): GlyphName {
  switch (destination.kind) {
    case 'table':
    case 'place':
      return 'pin';
    case 'pickup':
      return 'pickup';
    case 'onTheSpot':
      return 'onTheSpot';
  }
}

/** «📍 Taula 7», «🛍 Recollida», «⚡ Ara» (`.pa-where`). */
export function WhereLabel({
  order,
  size = 14,
}: {
  readonly order: Parameters<typeof destinationOf>[0];
  readonly size?: number;
}): ReactNode {
  const { colors } = useTheme();
  const destination = destinationOf(order);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 }}>
      <Glyph name={destinationGlyph(destination)} color={colors.text} size={size + 1} />
      <Text variant="bodyStrong" size={size} numberOfLines={1} style={{ flexShrink: 1 }}>
        {s.where(destination)}
      </Text>
    </View>
  );
}

/** The order number, big (`.pa-onum`). On the spot orders have none: «—». */
export function OrderNumber({
  number,
  size = 38,
  minWidth = 52,
}: {
  readonly number: number | undefined;
  readonly size?: number;
  readonly minWidth?: number;
}): ReactNode {
  return (
    <Text variant="number" size={size} align="center" style={{ minWidth }} accessibilityElementsHidden>
      {s.number(number)}
    </Text>
  );
}

/** A section's title with its line under it («Les meves taules» / «Tens assignades…»). */
export function SectionTitle({
  title,
  detail,
  count,
}: {
  readonly title: string;
  readonly detail?: string;
  readonly count?: number;
}): ReactNode {
  return (
    <View style={{ gap: 2, paddingHorizontal: 4, paddingTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="section" accessibilityRole="header">
          {title}
        </Text>
        {count === undefined ? null : <Pill label={String(count)} tone="count" size="md" />}
      </View>
      {detail === undefined ? null : <Text variant="sub">{detail}</Text>}
    </View>
  );
}

/** The little stickers of an order's lines (`.pa-thumbs`). */
export function Thumbs({ lines }: { readonly lines: readonly OrderLine[] }): ReactNode {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }} aria-hidden>
      {lines.slice(0, 5).map((line) => (
        <Sticker
          key={line.id}
          source={line.kind === 'menuEntry' ? stickerSource(line.illustration) : undefined}
          size={32}
        />
      ))}
    </View>
  );
}

export interface LineRowProps {
  readonly line: OrderLine;
  /** Struck through and greyed, with its tag: removed or given away. */
  readonly tag?: { readonly label: string; readonly tone: PillTone } | undefined;
  /** Show the «+18» pill on alcohol still to hand over. */
  readonly showAlcohol?: boolean;
  readonly divider?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

/** One line (`.pa-line`): sticker, «2 ×» name · variant and options, its pills (its state, removed or given away), its price. */
export function LineRow({ line, tag, showAlcohol = true, divider = true, style }: LineRowProps): ReactNode {
  const { colors } = useTheme();
  const removed = line.removed !== undefined;
  const off = removed || line.giveAway !== undefined;
  const detail = lineDetail(line);
  const alcohol = showAlcohol && line.alcohol && !off;
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 10,
          borderBottomWidth: divider ? 2 : 0,
          borderStyle: 'dashed',
          borderColor: colors.line,
        },
        style,
      ]}
    >
      <Sticker
        source={line.kind === 'menuEntry' ? stickerSource(line.illustration) : undefined}
        size={40}
        dimmed={removed}
      />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text variant="body" strike={removed} tone={removed ? 'secondary' : 'default'}>
          <Text variant="bodyStrong" strike={removed} tone={removed ? 'secondary' : 'default'}>
            {`${String(line.quantity)} × `}
          </Text>
          <Text variant="name" size={16} strike={removed} tone={removed ? 'secondary' : 'default'}>
            {lineName(line)}
          </Text>
          {detail === '' ? null : <Text tone="secondary">{` · ${detail}`}</Text>}
        </Text>
        {alcohol || tag !== undefined ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {alcohol ? <Pill label={t.orders.alcohol} accessibilityLabel={t.orders.alcoholA11y} tone="info" /> : null}
            {tag === undefined ? null : <Pill label={tag.label} tone={tag.tone} />}
          </View>
        ) : null}
      </View>
      <Text variant="amount" size={17} strike={off} tone={off ? 'secondary' : 'default'}>
        {formatEur(line.totalCents)}
      </Text>
    </View>
  );
}

/** A tick box for picking an order (`boxStyle` in MemberDeliver). */
export function TickBox({ on }: { readonly on: boolean }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      aria-hidden
      style={{
        width: 28,
        height: 28,
        borderRadius: 9,
        borderWidth: 2,
        borderColor: on ? colors.primary : colors.text3,
        backgroundColor: on ? colors.primary : colors.surface,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 6,
      }}
    >
      {on ? <Glyph name="check" color={colors.onPrimary} size={18} /> : null}
    </View>
  );
}

/** The tag of a removed or given-away line: «Treta · sense DNI», «Invitació · DJ Pau», «Invitació · Client». */
export function lineTag(line: OrderLine): LineRowProps['tag'] {
  if (line.removed !== undefined) {
    const reason =
      line.removed.reason === 'other'
        ? (line.removed.note ?? s.removalReasons.other)
        : s.removalReasons[line.removed.reason];
    return { label: s.detail.removedTag(reason), tone: 'bad' };
  }
  if (line.giveAway !== undefined) {
    const reason =
      line.giveAway.reason === 'other'
        ? (line.giveAway.note ?? s.giveAwayReasons.other)
        : (line.giveAway.collaboratorName ?? s.giveAwayReasons[line.giveAway.reason]);
    return { label: s.detail.giveAwayTag(reason), tone: 'ok' };
  }
  return undefined;
}
