import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type EventId } from '@comandes/domain';

import { fade, listItem, useFlash, usePop } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Card, Chip, Glyph, IconButton, PressableScale, stateProps, Sticker, Text, TextField } from '@/ui';

import type { Cart } from '../cart/cart-store.ts';
import { cartLineDetail, cartLineTitle, type CartLine, type LineIssue, type PricedCart } from '../cart/cart.ts';
import { EditLineSheet } from '../cart/EditLineSheet.tsx';
import { s } from '../strings.ts';
import {
  destinationLabel,
  HANDOVER_CHOICES,
  handedNowKeys,
  issueMessage,
  MAX_CUSTOMER_NAME,
  offersTray,
  toggleHandedNow,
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
 * the default, the table or place for «A taula» (and, optionally, for «Recollida»: «On serà?», ADR 0014), what the
 * member hands over right now from their tray (ADR 0010), an optional name, then «Cobrar després» or «Cobrar ara».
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
  const [options, setOptions] = useState<string>();
  const [editing, setEditing] = useState<string | undefined>(undefined);
  const [picking, setPicking] = useState(false);
  const [pickingSpot, setPickingSpot] = useState(false);
  const pricedByKey = new Map(priced.lines.map((line) => [line.key, line]));

  const choose = (handover: HandoverChoice): void => {
    onChange({ ...state, handover });
    if (handover === 'table' && state.destination === undefined) setPicking(true);
  };

  return (
    <View style={{ gap: 14 }}>
      {options === undefined ? null : (
        <EditLineSheet
          eventId={eventId}
          cart={cart}
          lineKey={options}
          handedNow={state.handedNow ?? []}
          onSaved={(handedNow) => {
            onChange({ ...state, handedNow });
            setEditing(undefined);
          }}
          onClose={() => {
            setOptions(undefined);
          }}
        />
      )}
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
              onOptions={() => {
                setOptions(line.key);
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
        {state.handover === 'pickup' ? (
          <Animated.View entering={fade.entering} exiting={fade.exiting}>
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
                <Text variant="label">{s.checkout.pickupSpot}</Text>
                {state.pickupDestination === undefined ? (
                  <Text variant="sub">{s.checkout.pickupSpotHint}</Text>
                ) : (
                  <Text variant="amount" size={24} numberOfLines={2}>
                    {destinationLabel(state.pickupDestination)}
                  </Text>
                )}
              </View>
              {state.pickupDestination === undefined ? null : (
                <Chip
                  label={s.checkout.pickupSpotClear}
                  accessibilityLabel={s.checkout.pickupSpotClearAria}
                  variant="soft"
                  onPress={() => {
                    const { pickupDestination: _cleared, ...rest } = state;
                    onChange(rest);
                  }}
                />
              )}
              <Chip
                label={
                  state.pickupDestination === undefined
                    ? s.checkout.pickTable
                    : state.pickupDestination.kind === 'place'
                      ? s.checkout.changePlace
                      : s.checkout.changeTable
                }
                variant="soft"
                onPress={() => {
                  setPickingSpot(true);
                }}
              />
            </Card>
          </Animated.View>
        ) : null}
      </View>

      {offersTray(state) && cart.lines.length > 0 ? (
        <Tray
          lines={cart.lines}
          handed={handedNowKeys(state, cart.lines)}
          onToggle={(key) => {
            onChange(toggleHandedNow(state, key));
          }}
          onAll={(all) => {
            haptics.selection();
            onChange({ ...state, handedNow: all ? cart.lines.map((line) => line.key) : [] });
          }}
        />
      ) : null}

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
      <TablePicker
        eventId={eventId}
        open={pickingSpot}
        title={s.checkout.pickupSpot}
        onClose={() => {
          setPickingSpot(false);
        }}
        value={state.pickupDestination}
        onPick={(pickupDestination) => {
          onChange({ ...state, handover: 'pickup', pickupDestination });
          setPickingSpot(false);
        }}
      />
    </View>
  );
}

/**
 * «Ja li dones ara»: the member walking between the tables ticks what they hand over from the tray right now (a beer,
 * a card); the rest goes to the bar, to be brought later. A ticked line pops, with a selection tick.
 */
function Tray({
  lines,
  handed,
  onToggle,
  onAll,
}: {
  readonly lines: readonly CartLine[];
  readonly handed: readonly string[];
  readonly onToggle: (key: string) => void;
  readonly onAll: (all: boolean) => void;
}): ReactNode {
  const all = handed.length === lines.length;
  return (
    <Animated.View entering={listItem.entering} exiting={listItem.exiting} style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="h" accessibilityRole="header">
            {s.checkout.trayTitle}
          </Text>
          <Text variant="sub">{s.checkout.trayHint}</Text>
        </View>
        <Chip
          label={all ? s.checkout.trayNone : s.checkout.trayAll}
          variant="soft"
          onPress={() => {
            onAll(!all);
          }}
        />
      </View>
      <Card padding={0} style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
        {lines.map((line) => (
          <TrayRow
            key={line.key}
            line={line}
            on={handed.includes(line.key)}
            onToggle={() => {
              onToggle(line.key);
            }}
          />
        ))}
      </Card>
    </Animated.View>
  );
}

function TrayRow({
  line,
  on,
  onToggle,
}: {
  readonly line: CartLine;
  readonly on: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const [pops, setPops] = useState(0);
  const pop = usePop(pops, 0.18);
  const label = line.kind === 'menuEntry' ? cartLineTitle(line) : s.menu.customAmount;
  return (
    <Pressable
      accessibilityRole="checkbox"
      {...stateProps('checkbox', { checked: on })}
      accessibilityLabel={s.checkout.trayAria(label, on)}
      onPress={() => {
        haptics.selection();
        setPops((count) => count + 1);
        onToggle();
      }}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 52,
        paddingHorizontal: 4,
        borderRadius: 14,
        backgroundColor: pressed ? colors.surface2 : 'transparent',
      })}
    >
      <Animated.View
        style={[
          {
            width: 28,
            height: 28,
            borderRadius: 9,
            borderWidth: 2,
            borderColor: on ? colors.primary : colors.text3,
            backgroundColor: on ? colors.primary : colors.surface,
            alignItems: 'center',
            justifyContent: 'center',
          },
          pop,
        ]}
      >
        {on ? <Glyph name="check" color={colors.onPrimary} size={18} /> : null}
      </Animated.View>
      <Sticker source={line.kind === 'menuEntry' ? line.illustration : 'custom-amount'} size={32} />
      <Text variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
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
  onOptions,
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
  readonly onOptions: () => void;
  readonly onMore: () => void;
  readonly onLess: () => void;
  readonly onRemove: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const name = line.kind === 'menuEntry' ? line.lineName.one : s.menu.customAmount;
  const title = line.kind === 'menuEntry' ? cartLineTitle(line) : s.menu.customAmount;
  const detail = cartLineDetail(line);
  // A new price or price label from the menu lands in place, with a short highlight (ADR 0013).
  const flash = useFlash(line.kind === 'menuEntry' ? `${String(line.unitCents)}|${line.priceLabel ?? ''}` : line.key);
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
      <Animated.View
        pointerEvents="none"
        style={[
          { position: 'absolute', top: 2, bottom: 2, left: -8, right: -8, borderRadius: 14 },
          { backgroundColor: colors.primarySoft },
          flash,
        ]}
      />
      <PressableScale
        onPress={onToggle}
        haptic="selection"
        accessibilityLabel={`${title}, ${totalLabel}`}
        accessibilityHint={s.checkout.change}
        accessibilityState={{ expanded: editing }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
          <Sticker source={line.kind === 'menuEntry' ? line.illustration : 'custom-amount'} size={40} />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text variant="name" size={16} numberOfLines={1}>
              {title}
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
          <Glyph name={editing ? 'chevronUp' : 'chevronDown'} color={colors.text2} size={16} />
        </View>
      </PressableScale>
      {editing && line.kind === 'menuEntry' ? (
        <Button label={s.product.edit} icon="edit" variant="tint" size="sm" onPress={onOptions} />
      ) : null}
      {editing ? (
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 6 }}
        >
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
