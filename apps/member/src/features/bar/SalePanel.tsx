import { useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  formatEur,
  multiplyCents,
  type Cents,
  type EventId,
  type MemberId,
  type MenuEntry,
  type MenuEntryId,
  type StationId,
} from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { newIdempotencyKey } from '@/api';
import {
  cartLineDetail,
  cartLineName,
  cartLineTitle,
  ChargeSheet,
  MenuGrid,
  needsChoices,
  newSale,
  ProductSheet,
  quickLine,
  useCart,
  useCartFollowsMenu,
  usePricedCart,
  type CartLine,
  type Sale,
} from '@/features/selling';
import { listItem, useFlash } from '@/motion';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Chip, Divider, IconButton, Sticker, Text } from '@/ui';

import { BarModal } from './BarModal.tsx';
import { tb } from './strings.ts';

/**
 * «Venda» (BarView › Counter sale): a sale at the counter with selling's own menu grid, product sheet, cart and charge
 * sheet (W6), on the spot by default, or «Recollida, amb número» for one the customer picks up later. The order goes
 * with its first payment, so cash works through a drop. Cash taken on a shared device goes to the station's box: the
 * API picks the box from the device (domain.md › Cash boxes). The station's own lines are done at once, so a counter
 * sale never queues here.
 */
type SaleHandover = 'onTheSpot' | 'pickup';

/** Narrower than this, the sale's menu and cart stack instead of sitting side by side. */
const NARROW_WIDTH = 760;

export function SalePanel({
  open,
  onClose,
  eventId,
  stationId,
  station,
  shared,
  actingMember,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly eventId: EventId;
  readonly stationId: StationId;
  readonly station: string;
  readonly shared: boolean;
  readonly actingMember: { readonly memberId: MemberId; readonly shortName: string } | undefined;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  // On a phone the menu and the cart stack: the menu on top, the cart and «Cobrar» below.
  const narrow = useWindowDimensions().width < NARROW_WIDTH;
  const cart = useCart(`bar:${stationId}`);
  const priced = usePricedCart(eventId, cart.lines);
  useCartFollowsMenu(cart, priced.pricing);
  const [picking, setPicking] = useState<MenuEntry | undefined>(undefined);
  const [handover, setHandover] = useState<SaleHandover>('onTheSpot');
  const [sale, setSale] = useState<Sale | undefined>(undefined);
  const inCart = new Map<MenuEntryId, number>();
  for (const line of cart.lines) {
    if (line.kind === 'menuEntry') inCart.set(line.menuEntryId, (inCart.get(line.menuEntryId) ?? 0) + line.quantity);
  }

  const pick = (entry: MenuEntry): void => {
    if (needsChoices(entry)) {
      setPicking(entry);
      return;
    }
    const line = quickLine(entry);
    if (line === undefined) {
      setPicking(entry);
      return;
    }
    cart.add(line);
  };

  const charge = (): void => {
    if (cart.lines.length === 0 || !priced.ok) return;
    const made = newSale({
      eventId,
      lines: cart.lines,
      handover: { kind: handover },
      totalCents: priced.totalCents,
      newKey: newIdempotencyKey,
    });
    // On the spot, this station's own lines are done as it's sold, from a phone at the bar as from its tablet.
    setSale(handover === 'onTheSpot' ? { ...made, body: { ...made.body, atStationId: stationId } } : made);
  };

  return (
    <BarModal
      open={open}
      onClose={onClose}
      accessibilityLabel={tb.sale.title}
      maxWidth={1130}
      height="94%"
      ground="bg"
      padding={0}
    >
      <View style={{ flex: 1, flexDirection: narrow ? 'column' : 'row' }}>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            gap: 14,
            paddingTop: 18,
            paddingLeft: narrow ? 14 : 22,
            paddingRight: narrow ? 14 : 20,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View>
              <Text variant="sub">{tb.sale.eyebrow(station)}</Text>
              <Text variant="title" size={narrow ? 28 : 34} accessibilityRole="header">
                {tb.sale.title}
              </Text>
            </View>
            <Chip label={t.common.close} glyph="close" onPress={onClose} />
          </View>
          <View style={{ flex: 1 }}>
            <MenuGrid
              eventId={eventId}
              columns={narrow ? 2 : 3}
              search={false}
              onPick={pick}
              inCart={inCart}
              {...(picking === undefined ? {} : { selectedEntryId: picking.id })}
              bottomInset={24}
            />
          </View>
        </View>

        <View
          style={{
            ...(narrow ? { maxHeight: '48%', margin: 8, padding: 14 } : { width: 392, margin: 12, padding: 18 }),
            gap: narrow ? 10 : 14,
            borderRadius: 24,
            backgroundColor: colors.surface,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          <View style={{ gap: 2 }}>
            <Text variant="heading" size={narrow ? 22 : 28} accessibilityRole="header">
              {tb.sale.cart}
            </Text>
            <Text variant="body" tone="secondary">
              {shared && actingMember !== undefined
                ? tb.sale.chargedByShared(actingMember.shortName, station)
                : tb.sale.chargedByOwn}
            </Text>
          </View>
          <View style={{ flex: 1, minHeight: 0, borderRadius: 20, backgroundColor: colors.bg }}>
            <ScrollView contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 2 }}>
              {cart.lines.length === 0 ? (
                <Text variant="body" tone="secondary" style={{ paddingVertical: 18 }}>
                  {tb.sale.empty}
                </Text>
              ) : (
                cart.lines.map((line) => (
                  <Animated.View key={line.key} entering={listItem.entering} layout={listItem.layout}>
                    <SaleLine
                      line={line}
                      totalCents={priced.lines.find((candidate) => candidate.key === line.key)?.totalCents}
                      onMinus={() => {
                        cart.decrement(line.key);
                      }}
                    />
                    <Divider />
                  </Animated.View>
                ))
              )}
            </ScrollView>
          </View>
          <View style={{ gap: 8 }}>
            <Text variant="bodyStrong" aria-hidden>
              {tb.sale.handover}
            </Text>
            <View role="radiogroup" accessibilityLabel={tb.sale.handover} style={{ flexDirection: 'row', gap: 8 }}>
              <Chip
                label={tb.sale.now}
                variant="soft"
                role="radio"
                selected={handover === 'onTheSpot'}
                onPress={() => {
                  setHandover('onTheSpot');
                }}
                style={{ flex: 1 }}
              />
              <Chip
                label={tb.sale.pickup}
                variant="soft"
                role="radio"
                selected={handover === 'pickup'}
                onPress={() => {
                  setHandover('pickup');
                }}
                style={{ flex: 1 }}
              />
            </View>
          </View>
          <Button
            label={tb.sale.charge}
            variant="primary"
            size="lg"
            disabled={cart.lines.length === 0 || !priced.ok}
            trailing={
              <Text variant="amount" size={26} color={colors.onPrimary}>
                {formatEur(priced.totalCents)}
              </Text>
            }
            onPress={charge}
          />
        </View>
      </View>

      <ProductSheet
        eventId={eventId}
        entry={picking}
        open={picking !== undefined}
        onClose={() => {
          setPicking(undefined);
        }}
        onAdd={(line) => {
          cart.add(line);
          setPicking(undefined);
        }}
      />
      {sale === undefined ? null : (
        <ChargeSheet
          open
          sale={sale}
          {...(actingMember === undefined ? {} : { actingMember: actingMember.memberId })}
          onClose={() => {
            setSale(undefined);
          }}
          onCharged={(result) => {
            if (!result.settled) return;
            cart.clear();
            setHandover('onTheSpot');
          }}
        />
      )}
    </BarModal>
  );
}

function SaleLine({
  line,
  totalCents,
  onMinus,
}: {
  readonly line: CartLine;
  readonly totalCents: Cents | undefined;
  readonly onMinus: () => void;
}): ReactNode {
  const name = cartLineName(line);
  const detail = line.kind === 'menuEntry' ? cartLineDetail(line) : '';
  const flash = useFlash(line.kind === 'menuEntry' ? `${String(line.unitCents)}|${line.priceLabel ?? ''}` : line.key);
  const { colors } = useTheme();
  const total =
    totalCents ?? (line.kind === 'menuEntry' ? multiplyCents(line.unitCents, line.quantity) : line.amountCents);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 }}>
      <Animated.View
        pointerEvents="none"
        style={[
          { position: 'absolute', top: 0, bottom: 0, left: -6, right: -6, borderRadius: 12 },
          { backgroundColor: colors.primarySoft },
          flash,
        ]}
      />
      <Sticker source={line.kind === 'menuEntry' ? line.illustration : undefined} size={34} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" size={16} numberOfLines={1}>
          {cartLineTitle(line)}
        </Text>
        {detail === '' ? null : (
          <Text variant="sub" numberOfLines={1}>
            {detail}
          </Text>
        )}
      </View>
      <Text variant="bodyStrong" size={16} style={{ fontVariant: ['tabular-nums'] }}>
        {formatEur(total)}
      </Text>
      <IconButton
        glyph="minus"
        variant="plain"
        size={44}
        accessibilityLabel={tb.sale.minusAria(name)}
        onPress={onMinus}
      />
    </View>
  );
}
