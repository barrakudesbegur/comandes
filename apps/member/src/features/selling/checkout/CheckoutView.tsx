import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type EventId } from '@comandes/domain';

import { listItem } from '@/motion';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Card, Chip, IconButton, PressableScale, Sticker, Text, TextField } from '@/ui';

import type { Cart } from '../cart/cart-store.ts';
import type { CartLine, LineIssue, PricedCart } from '../cart/cart.ts';
import { s } from '../strings.ts';
import {
  destinationLabel,
  HANDOVER_CHOICES,
  issueMessage,
  MAX_CUSTOMER_NAME,
  type CheckoutIssue,
  type CheckoutState,
  type HandoverChoice,
} from './checkout.ts';
import { TablePicker } from './TablePicker.tsx';

const CHOICE_LABEL: Readonly<Record<HandoverChoice, string>> = {
  now: s.checkout.now,
  table: s.checkout.table,
  pickup: s.checkout.pickup,
};

function issueText(issue: LineIssue): string {
  switch (issue.kind) {
    case 'soldOut':
      return s.cart.lineSoldOut;
    case 'unavailable':
      return s.cart.lineUnavailable;
    case 'tooMany':
      return s.cart.lineTooMany(issue.remaining);
    case 'changed':
      return s.cart.lineChanged;
  }
}

export interface CheckoutViewProps {
  readonly eventId: EventId;
  readonly cart: Cart;
  readonly priced: PricedCart;
  readonly state: CheckoutState;
  readonly onChange: (state: CheckoutState) => void;
  readonly issue: CheckoutIssue | undefined;
  readonly onPayNow: () => void;
  readonly onPayLater: () => void;
  readonly busy?: boolean;
}

/**
 * Checkout (Main mockup › CHECKOUT): the lines (tap one to change how many), the total, the handover with «Ara» as
 * the default, the table or place for «A taula», an optional name, then «Cobrar després» or «Cobrar ara».
 */
export function CheckoutView({
  eventId,
  cart,
  priced,
  state,
  onChange,
  issue,
  onPayNow,
  onPayLater,
  busy = false,
}: CheckoutViewProps): ReactNode {
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const pricedByKey = new Map(priced.lines.map((line) => [line.key, line]));

  const choose = (handover: HandoverChoice): void => {
    onChange({ ...state, handover });
    if (handover === 'table' && state.destination === undefined) setPicking(true);
  };

  return (
    <View style={{ gap: 14 }}>
      <Card padding={0} style={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 8 }}>
        {cart.lines.map((line, index) => (
          <Animated.View
            key={line.key}
            entering={listItem.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
          >
            <LineRow
              line={line}
              totalLabel={formatEur(pricedByKey.get(line.key)?.totalCents ?? lineFallback(line))}
              issue={pricedByKey.get(line.key)?.issue}
              last={index === cart.lines.length - 1}
              editing={editing === line.key}
              onToggle={() => {
                setEditing((current) => (current === line.key ? undefined : line.key));
              }}
              onMore={() => {
                cart.increment(line.key);
              }}
              onLess={() => {
                cart.decrement(line.key);
              }}
              onRemove={() => {
                cart.remove(line.key);
              }}
            />
          </Animated.View>
        ))}
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingTop: 12,
            paddingBottom: 6,
          }}
        >
          <Text variant="h" size={18}>
            {s.checkout.total}
          </Text>
          <Text variant="amount" size={28} accessibilityLiveRegion="polite">
            {formatEur(priced.totalCents)}
          </Text>
        </View>
      </Card>

      <View style={{ gap: 8 }}>
        <Text variant="h" accessibilityRole="header">
          {s.checkout.handover}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8 }} role="radiogroup" accessibilityLabel={s.checkout.handover}>
          {HANDOVER_CHOICES.map((choice) => (
            <Chip
              key={choice}
              label={CHOICE_LABEL[choice]}
              role="radio"
              selected={state.handover === choice}
              size="lg"
              style={{ flex: 1 }}
              onPress={() => {
                choose(choice);
              }}
            />
          ))}
        </View>
        {state.handover === 'table' ? (
          <Card
            padding={12}
            style={{
              paddingLeft: 18,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text variant="label">
                {state.destination?.kind === 'place' ? s.checkout.placeLabel : s.checkout.tableLabel}
              </Text>
              <Text variant="amount" size={24} numberOfLines={2}>
                {state.destination === undefined ? '—' : destinationLabel(state.destination)}
              </Text>
            </View>
            <Chip
              label={
                state.destination === undefined
                  ? s.checkout.pickTable
                  : state.destination.kind === 'place'
                    ? s.checkout.changePlace
                    : s.checkout.changeTable
              }
              variant="soft"
              onPress={() => {
                setPicking(true);
              }}
            />
          </Card>
        ) : null}
      </View>

      <TextField
        label={s.checkout.customerName}
        placeholder={s.checkout.namePlaceholder}
        value={state.customerName}
        onChangeText={(customerName) => {
          onChange({ ...state, customerName });
        }}
        maxLength={MAX_CUSTOMER_NAME}
        autoCapitalize="words"
        returnKeyType="done"
      />

      {issue === undefined ? null : (
        <Text variant="bodyStrong" tone="bad" align="center" accessibilityLiveRegion="polite">
          {issueMessage(issue)}
        </Text>
      )}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          label={s.checkout.payLater}
          onPress={onPayLater}
          disabled={issue !== undefined || busy}
          style={{ flex: 1 }}
        />
        <Button
          label={s.checkout.payNow}
          variant="primary"
          onPress={onPayNow}
          disabled={issue !== undefined || busy}
          style={{ flex: 1 }}
        />
      </View>
      <TablePicker
        eventId={eventId}
        open={picking}
        onClose={() => {
          setPicking(false);
        }}
        value={state.destination}
        onPick={(destination) => {
          onChange({ ...state, handover: 'table', destination });
          setPicking(false);
        }}
      />
    </View>
  );
}

function lineFallback(line: CartLine) {
  return line.kind === 'customAmount' ? line.amountCents : line.unitCents;
}

function LineRow({
  line,
  totalLabel,
  issue,
  last,
  editing,
  onToggle,
  onMore,
  onLess,
  onRemove,
}: {
  readonly line: CartLine;
  readonly totalLabel: string;
  readonly issue: LineIssue | undefined;
  readonly last: boolean;
  readonly editing: boolean;
  readonly onToggle: () => void;
  readonly onMore: () => void;
  readonly onLess: () => void;
  readonly onRemove: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const name = line.kind === 'menuEntry' ? line.name : s.menu.customAmount;
  const detail = line.kind === 'menuEntry' ? line.detail : line.description;
  return (
    <View
      style={{
        borderBottomWidth: last ? 0 : 2,
        borderBottomColor: colors.line,
        borderStyle: 'dashed',
        paddingVertical: 10,
        gap: 10,
      }}
    >
      <PressableScale
        onPress={onToggle}
        haptic="selection"
        accessibilityLabel={`${String(line.quantity)} × ${name}, ${totalLabel}`}
        accessibilityHint={s.checkout.change}
        accessibilityState={{ expanded: editing }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <Sticker source={line.kind === 'menuEntry' ? line.illustration : 'placeholder'} size={40} />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text numberOfLines={2}>
              <Text variant="bodyStrong">{`${String(line.quantity)} × `}</Text>
              <Text variant="name" size={16}>
                {name}
              </Text>
            </Text>
            {detail === '' ? null : (
              <Text variant="sub" numberOfLines={2}>
                {detail}
              </Text>
            )}
            {issue === undefined ? null : (
              <Text variant="sub" tone="bad">
                {issueText(issue)}
              </Text>
            )}
          </View>
          <Text variant="amount" size={17}>
            {totalLabel}
          </Text>
        </View>
      </PressableScale>
      {editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
          <Button label={s.cart.remove} variant="danger" size="sm" onPress={onRemove} />
          <View style={{ flex: 1 }} />
          {line.kind === 'menuEntry' ? (
            <>
              <IconButton glyph="minus" size={44} accessibilityLabel={s.cart.less(name)} onPress={onLess} />
              <Text variant="amount" size={22} style={{ minWidth: 28, textAlign: 'center' }}>
                {String(line.quantity)}
              </Text>
              <IconButton glyph="plus" size={44} accessibilityLabel={s.cart.more(name)} onPress={onMore} />
            </>
          ) : null}
          <IconButton glyph="check" variant="tint" accessibilityLabel={t.common.done} onPress={onToggle} />
        </View>
      ) : null}
    </View>
  );
}
