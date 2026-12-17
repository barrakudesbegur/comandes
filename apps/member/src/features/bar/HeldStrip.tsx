import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type MemberId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { arrival, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { fontFamily, useTheme } from '@/theme';
import { Button, Glyph, Pill, Text } from '@/ui';

import { useNow } from './clock.ts';
import { ageMinutes, heldTooLong, type HeldItem } from './model.ts';
import { tb } from './strings.ts';
import { handoverPill, ticketLabel } from './TicketCard.tsx';

/**
 * «Esperen el cobrament» (ADR 0018), above the queue: orders on hold, apart from what's to prepare, so nobody starts
 * them by mistake and nobody forgets them. Each says who goes to collect it, or that its customer comes to the bar; one
 * nobody goes for turns red after four minutes. «Cobrar» takes the money here and sends it to the queue; «Preparar
 * igualment» trusts the customer.
 */
export function HeldStrip({
  items,
  memberName,
  onCharge,
  onPrepare,
  onOpen,
}: {
  readonly items: readonly HeldItem[];
  readonly memberName: (memberId: MemberId) => string | undefined;
  readonly onCharge: (item: HeldItem) => void;
  readonly onPrepare: (item: HeldItem) => void;
  readonly onOpen: (item: HeldItem) => void;
}): ReactNode {
  if (items.length === 0) return null;
  return (
    <Animated.View
      entering={arrival.entering}
      exiting={listItem.exiting}
      layout={listItem.layout}
      style={{ gap: 10, paddingBottom: 18 }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
        <Text variant="h" accessibilityRole="header">
          {`${tb.held.title} · ${String(items.length)}`}
        </Text>
        <Text variant="sub">{tb.held.detail}</Text>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {items.map((item) => (
          <Animated.View
            key={item.key}
            entering={arrival.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
            style={{ flexGrow: 1, flexBasis: 300, maxWidth: 460 }}
          >
            <HeldCard item={item} memberName={memberName} onCharge={onCharge} onPrepare={onPrepare} onOpen={onOpen} />
          </Animated.View>
        ))}
      </View>
    </Animated.View>
  );
}

function paymentText(item: HeldItem): string | undefined {
  if (item.payment === undefined) return undefined;
  if (item.payment.method === 'card') return tb.held.card;
  if (item.payment.cashCents === undefined) return tb.held.cash;
  return item.changeCents === 0 ? tb.held.exact : tb.held.cashWith(item.payment.cashCents);
}

function HeldCard({
  item,
  memberName,
  onCharge,
  onPrepare,
  onOpen,
}: {
  readonly item: HeldItem;
  readonly memberName: (memberId: MemberId) => string | undefined;
  readonly onCharge: (item: HeldItem) => void;
  readonly onPrepare: (item: HeldItem) => void;
  readonly onOpen: (item: HeldItem) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const now = useNow();
  const minutes = ageMinutes(item.heldAt, now);
  const late = heldTooLong(item, now) && !item.paysHere;
  const label = ticketLabel(item.number);
  const where = handoverPill(item.handover, undefined);
  const state =
    item.collector !== undefined
      ? tb.held.going(memberName(item.collector))
      : item.paysHere
        ? tb.held.paysHere
        : late
          ? tb.held.nobody(minutes)
          : tb.held.waiting(minutes);
  const paying = paymentText(item);
  return (
    <View
      style={{
        gap: 10,
        padding: 14,
        borderRadius: theme.radii.card,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: late ? colors.badText : colors.text3,
        backgroundColor: colors.surface,
        boxShadow: boxShadow(theme.shadows.small),
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={tb.held.aria(label, where.label, item.owedCents, state)}
        onPress={() => {
          haptics.selection();
          onOpen(item);
        }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          minHeight: 48,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text
          variant="number"
          size={40}
          style={{ fontFamily: fontFamily('display', 800), lineHeight: 44, flexShrink: 0 }}
          numberOfLines={1}
        >
          {item.number === undefined ? tb.ticket.onTheSpot : String(item.number)}
        </Text>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <Pill label={where.label} tone={where.tone} glyph={where.glyph} style={{ maxWidth: '100%' }} />
            {paying === undefined ? null : <Pill label={paying} tone="neutral" glyph="cash" />}
          </View>
          <Text variant="sub" numberOfLines={1}>
            {item.summary}
          </Text>
          <Text variant="bodyStrong" size={14} color={late ? colors.badText : colors.text2} numberOfLines={1}>
            {state}
          </Text>
        </View>
        <Glyph name="chevronRight" color={colors.text3} size={20} />
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button
          label={tb.held.charge}
          variant="primary"
          size="sm"
          trailing={
            <Text variant="amount" size={16} color={colors.onPrimary}>
              {formatEur(item.owedCents)}
            </Text>
          }
          accessibilityLabel={tb.held.chargeAria(label, item.owedCents)}
          onPress={() => {
            onCharge(item);
          }}
          style={{ flexGrow: 1 }}
        />
        <Button
          label={tb.held.prepare}
          variant="soft"
          size="sm"
          accessibilityLabel={tb.held.prepareAria(label)}
          onPress={() => {
            onPrepare(item);
          }}
          style={{ flexGrow: 1 }}
        />
      </View>
    </View>
  );
}
