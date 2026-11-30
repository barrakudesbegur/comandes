import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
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
  ChargeSheet,
  MenuGrid,
  needsChoices,
  newSale,
  ProductSheet,
  quickLine,
  useCart,
  usePricedCart,
  type CartLine,
  type Sale,
} from '@/features/selling';
import { listItem } from '@/motion';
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
  const cart = useCart(`bar:${stationId}`);
  const priced = usePricedCart(eventId, cart.lines);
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
    setSale(
      newSale({
        eventId,
        lines: cart.lines,
        handover: { kind: handover },
        totalCents: priced.totalCents,
        newKey: newIdempotencyKey,
      }),
    );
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
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View style={{ flex: 1, minWidth: 0, gap: 14, paddingTop: 18, paddingLeft: 22, paddingRight: 20 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <View>
              <Text variant="sub">{tb.sale.eyebrow(station)}</Text>
              <Text variant="title" size={34} accessibilityRole="header">
                {tb.sale.title}
              </Text>
            </View>
            <Chip label={t.common.close} glyph="close" onPress={onClose} />
          </View>
          <View style={{ flex: 1 }}>
            <MenuGrid
              eventId={eventId}
              columns={3}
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
            width: 392,
            margin: 12,
            padding: 18,
            gap: 14,
            borderRadius: 24,
            backgroundColor: colors.surface,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          <View style={{ gap: 2 }}>
            <Text variant="heading" size={28} accessibilityRole="header">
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
  const name = line.kind === 'menuEntry' ? line.name : line.description;
  const detail = line.kind === 'menuEntry' ? line.detail : '';
  const total =
    totalCents ?? (line.kind === 'menuEntry' ? multiplyCents(line.unitCents, line.quantity) : line.amountCents);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 7 }}>
      <Sticker source={line.kind === 'menuEntry' ? line.illustration : undefined} size={34} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" size={16} numberOfLines={1}>
          {`${String(line.quantity)} × ${name}`}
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
