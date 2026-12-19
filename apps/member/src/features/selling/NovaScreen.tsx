import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatEur, parseId, type EventId, type MenuEntry, type OrderId } from '@comandes/domain';

import { newIdempotencyKey, useOnline, useOptimisticMutation } from '@/api';
import { TabletModeBanner } from '@/features/bar/TabletModeBanner';
import { useManagerAccess } from '@/features/manage/guard';
import { m } from '@/features/manage/strings';
import { fade } from '@/motion';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { BackChip, Button, EmptyState, Screen, Sticker, SuccessCheck, Text, useBottomClearance } from '@/ui';

import { useCart } from './cart/cart-store.ts';
import { quantitiesByEntry } from './cart/cart.ts';
import { CartBar } from './cart/CartBar.tsx';
import { OrderChips } from './cart/OrderChips.tsx';
import { ChargeSheet } from './charge/ChargeSheet.tsx';
import { newSale, saleOrder, type Sale } from './charge/sale.ts';
import { INITIAL_CHECKOUT, validateCheckout, type CheckoutState } from './checkout/checkout.ts';
import { CheckoutView } from './checkout/CheckoutView.tsx';
import { useCartFollowsMenu, usePricedCart } from './data/hooks.ts';
import { sellingOrderQuery } from './data/queries.ts';
import { isFakeSelling } from './data/source.ts';
import { useBoardOrder } from './menu/ArrangeButton.tsx';
import { CustomAmountSheet } from './menu/CustomAmountSheet.tsx';
import { LayoutToggle } from './menu/LayoutToggle.tsx';
import { useMenuLayout } from './menu/menu-layout-store.ts';
import { isBoard } from './menu/menu-layout.ts';
import { needsChoices } from './menu/menu-view.ts';
import { MenuBoard } from './menu/MenuBoard.tsx';
import { MenuGrid } from './menu/MenuGrid.tsx';
import { quickLine, type ProductPick } from './menu/product-pick.ts';
import { ProductSheet } from './menu/ProductSheet.tsx';
import { placeOrder } from './mutations.ts';
import { useAndroidBack } from './parts/useAndroidBack';
import { s } from './strings.ts';

/**
 * Nova (screens.md › Nova; Main mockup): the menu grid, the product sheet, «Import lliure», the cart bar, checkout
 * and the charge sheet. The route is src/app/(app)/[eventId]/(tabs)/nova.tsx; /dev/selling shows the same flow on the
 * selling fake.
 */
export function NovaScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  return <SellingFlow eventId={eventId} {...(eyebrow === undefined ? {} : { eyebrow })} />;
}

type View_ = 'menu' | 'checkout' | 'done';

const NO_ORDER = parseId('order', `ord_${'0'.repeat(26)}`);

export function SellingFlow({ eventId, eyebrow }: { readonly eventId: EventId; readonly eyebrow?: string }): ReactNode {
  const cart = useCart(`nova:${eventId}`);
  const priced = usePricedCart(eventId, cart.lines);
  useCartFollowsMenu(cart, priced.pricing);
  const online = useOnline();
  const insets = useSafeAreaInsets();
  const clearance = useBottomClearance();
  const place = useOptimisticMutation(placeOrder);
  const [menuLayout, setMenuLayout] = useMenuLayout();
  const access = useManagerAccess();
  const { arranging, button, finish } = useBoardOrder(isBoard(menuLayout) && (access.allowed || isFakeSelling()));

  const [view, setView] = useState<View_>('menu');
  const [sheetStart, setSheetStart] = useState<ProductPick>();
  const [sheetEntry, setSheetEntry] = useState<MenuEntry | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [checkout, setCheckout] = useState<CheckoutState>(INITIAL_CHECKOUT);
  const [sale, setSale] = useState<Sale | undefined>(undefined);
  const [chargeOpen, setChargeOpen] = useState(false);
  const [saleSent, setSaleSent] = useState(false);
  const [done, setDone] = useState<
    { readonly sale: Sale; readonly orderId?: OrderId; readonly queued: boolean } | undefined
  >(undefined);

  const result = validateCheckout(checkout, cart.lines, priced.pricing);

  // Android's back button walks back through the flow before leaving the tab.
  useAndroidBack(view !== 'menu' || arranging, () => {
    finish();
    setView('menu');
  });

  const startOver = (): void => {
    cart.clear();
    setCheckout(INITIAL_CHECKOUT);
    setSale(undefined);
    setSaleSent(false);
    setDone(undefined);
    setView('menu');
  };

  const openSheet = (entry: MenuEntry, start?: ProductPick): void => {
    setSheetStart(start);
    setSheetEntry(entry);
    setSheetOpen(true);
  };

  const pick = (entry: MenuEntry): void => {
    if (needsChoices(entry)) {
      openSheet(entry);
      return;
    }
    const line = quickLine(entry, priced.pricing.defaultVatRate);
    if (line === undefined) {
      openSheet(entry);
      return;
    }
    cart.add(line);
  };

  const makeSale = (): Sale | undefined => {
    if (!result.ok) return undefined;
    return newSale({
      eventId,
      lines: cart.lines,
      handover: result.handover,
      customerName: result.customerName,
      handOverNow: result.handOverNow,
      totalCents: result.cart.totalCents,
      newKey: newIdempotencyKey,
    });
  };

  const payNow = (): void => {
    const next = makeSale();
    if (next === undefined) return;
    setSale(next);
    setSaleSent(false);
    setChargeOpen(true);
  };

  const payLater = (): void => {
    const next = makeSale();
    if (next === undefined) return;
    place.mutate(
      { sale: saleOrder(next), reserve: true },
      {
        onSuccess: (order) => {
          setDone((current) => (current?.sale.draftId === next.draftId ? { ...current, orderId: order.id } : current));
        },
      },
    );
    cart.clear();
    setCheckout(INITIAL_CHECKOUT);
    setDone({ sale: next, queued: !online });
    setView('done');
  };

  const title = view === 'checkout' ? s.checkout.title : view === 'done' ? s.done.title : t.titles.nova;
  const showCart = view === 'menu' && cart.count > 0 && !arranging;
  const cartBottom = clearance > 24 ? clearance - 28 + Math.max(0, insets.bottom - 12) : 16 + insets.bottom;

  return (
    <Screen
      title={title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      toolbar={<TabletModeBanner />}
      scroll={view !== 'menu'}
      overlay={
        showCart ? (
          <CartBar
            count={cart.count}
            totalCents={priced.totalCents}
            onPress={() => {
              setView('checkout');
            }}
            style={{ position: 'absolute', left: 16, right: 16, bottom: cartBottom }}
          />
        ) : null
      }
    >
      {view === 'menu' && isBoard(menuLayout) ? (
        <View style={{ flex: 1 }}>
          {arranging ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 12,
              }}
            >
              <Text variant="h">{m.menu.arrange}</Text>
              {button}
            </View>
          ) : (
            <OrderChips
              lines={cart.lines}
              onLess={cart.decrement}
              trailing={
                <>
                  {button}
                  <LayoutToggle value={menuLayout} onChange={setMenuLayout} />
                </>
              }
            />
          )}
          <MenuBoard
            source="selling"
            arranging={arranging}
            onFinish={finish}
            eventId={eventId}
            labels={menuLayout === 'board'}
            lines={cart.lines}
            defaultVatRate={priced.pricing.defaultVatRate}
            onAdd={cart.add}
            onSheet={openSheet}
            onCustom={() => {
              setCustomOpen(true);
            }}
            // The cart bar's room is kept from the start, so the tiles don't move when it slides in.
            bottomInset={clearance + (arranging ? 0 : 76)}
          />
        </View>
      ) : view === 'menu' ? (
        <MenuGrid
          eventId={eventId}
          layout={menuLayout}
          onLayoutChange={setMenuLayout}
          onPick={pick}
          onLongPick={openSheet}
          inCart={quantitiesByEntry(cart.lines)}
          bottomInset={clearance + (showCart ? 76 : 0)}
          footer={
            <Button
              label={s.menu.customAmount}
              trailing={<Sticker source="custom-amount" size={30} />}
              onPress={() => {
                setCustomOpen(true);
              }}
            />
          }
        />
      ) : view === 'checkout' ? (
        <Animated.View entering={fade.entering} style={{ gap: 14 }}>
          <BackChip
            label={s.checkout.back}
            onPress={() => {
              setView('menu');
            }}
          />
          {saleSent ? null : cart.lines.length === 0 ? (
            <EmptyState
              title={s.cart.empty}
              detail={s.cart.emptyDetail}
              action={
                <Button
                  label={s.checkout.edit}
                  variant="primary"
                  onPress={() => {
                    setView('menu');
                  }}
                />
              }
            />
          ) : (
            <CheckoutView
              eventId={eventId}
              cart={cart}
              priced={priced}
              state={checkout}
              onChange={setCheckout}
              issue={result.ok ? undefined : result.issue}
              onPayNow={payNow}
              onPayLater={payLater}
            />
          )}
        </Animated.View>
      ) : done === undefined ? null : (
        <DoneView eventId={eventId} done={done} onNew={startOver} />
      )}

      <ProductSheet
        eventId={eventId}
        entry={sheetEntry}
        start={sheetStart}
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
        }}
        defaultVatRate={priced.pricing.defaultVatRate}
        onAdd={(line) => {
          cart.add(line);
          setSheetOpen(false);
        }}
      />
      <CustomAmountSheet
        open={customOpen}
        onClose={() => {
          setCustomOpen(false);
        }}
        onAdd={(line) => {
          cart.add(line);
          setCustomOpen(false);
        }}
      />
      {sale === undefined ? null : (
        <ChargeSheet
          open={chargeOpen}
          sale={sale}
          doneLabel={s.done.newOrder}
          onSent={() => {
            setSaleSent(true);
            // The sale is an order now (paid, or sent for the QR or Stripe's app), and the sheet carries its lines.
            // Clearing the persisted cart at once (as the bar's Venda does) means a reload, or leaving by the tab bar
            // before «Nova comanda», can't bring its lines back into the next sale.
            cart.clear();
            setCheckout(INITIAL_CHECKOUT);
          }}
          onClose={() => {
            setChargeOpen(false);
            // A sale that took any payment is an order now: start a new one. Otherwise the cart is still there.
            if (saleSent) startOver();
          }}
        />
      )}
    </Screen>
  );
}

/** «Fet!» after «Cobrar després»: the order went (or will, once online), with its number when it comes back. */
function DoneView({
  eventId,
  done,
  onNew,
}: {
  readonly eventId: EventId;
  readonly done: { readonly sale: Sale; readonly orderId?: OrderId; readonly queued: boolean };
  readonly onNew: () => void;
}): ReactNode {
  const order = useQuery({
    ...sellingOrderQuery(eventId, done.orderId ?? NO_ORDER ?? never()),
    enabled: done.orderId !== undefined,
  }).data;
  const owed = formatEur(order?.money.balanceCents ?? done.sale.totalCents);
  const onTheSpot = done.sale.handoverKind === 'onTheSpot';
  const preparing = onTheSpot && order !== undefined && (order.status === 'placed' || order.status === 'ready');
  const detail =
    done.queued && order === undefined
      ? s.done.queued
      : onTheSpot
        ? preparing
          ? s.done.preparingUnpaid(owed)
          : s.done.unpaidNow
        : order?.number === undefined
          ? s.done.numberPending
          : `${s.done.number(order.number)} · ${s.done.unpaid(owed)}`;
  return (
    <Animated.View entering={fade.entering} style={{ alignItems: 'center', gap: 14, paddingTop: 40 }}>
      <SuccessCheck />
      <View accessibilityRole="alert" style={{ alignItems: 'center', gap: 8 }}>
        <Text variant="hero" align="center">
          {s.done.sent}
        </Text>
        <Text variant="lead" tone="secondary" align="center">
          {detail}
        </Text>
        {preparing ? <Text variant="sub">{s.done.preparingDetail}</Text> : null}
      </View>
      <Button
        label={s.done.newOrder}
        variant="primary"
        onPress={onNew}
        style={{ alignSelf: 'stretch', marginTop: 10 }}
      />
    </Animated.View>
  );
}

function never(): never {
  throw new Error('No placeholder order id');
}
