import { onlineManager, useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  UNNAMED_MEMBER_ID,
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

import { newIdempotencyKey, useOptimisticMutation } from '@/api';
import { useManagerUnlocked } from '@/features/manage/guard';
import {
  cartLineDetail,
  cartLineName,
  cartLineTitle,
  ChargeSheet,
  MenuGrid,
  needsChoices,
  newSale,
  placeOrder,
  ProductSheet,
  quickLine,
  useCart,
  useCartFollowsMenu,
  usePricedCart,
  type CartLine,
  type ProductPick,
  type Sale,
} from '@/features/selling';
import { EditLineSheet } from '@/features/selling/cart/EditLineSheet';
import { saleHandoff, saleOrder } from '@/features/selling/charge/sale';
import { MAX_PLACE } from '@/features/selling/checkout/checkout';
import { VenueMapView } from '@/features/selling/checkout/TablePicker';
import { sellingTablesQuery, venueMapQuery } from '@/features/selling/data/queries';
import { useBoardOrder } from '@/features/selling/menu/ArrangeButton';
import { LayoutToggle } from '@/features/selling/menu/LayoutToggle';
import { isBoard } from '@/features/selling/menu/menu-layout';
import { useMenuLayout } from '@/features/selling/menu/menu-layout-store';
import { MenuBoard } from '@/features/selling/menu/MenuBoard';
import { s } from '@/features/selling/strings';
import { fade, listItem, useFlash, usePop } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { BackChip, Button, Chip, Divider, IconButton, PressableScale, Sticker, Text, TextField, toast } from '@/ui';

import { BarModal } from './BarModal.tsx';
import { useBarDevice } from './device.tsx';
import {
  chooseAll,
  hasLater,
  NEW_SPLIT,
  splitLines,
  splitSale,
  type LaterSpot,
  type SaleSplit,
  type SplitLine,
  type When,
} from './sale-split.ts';
import { tb } from './strings.ts';

/**
 * «Venda» (BarView › Counter sale): a sale at the counter with selling's own menu grid, product sheet, cart and charge
 * sheet (W6). Each line says when it's handed over (sale-split.ts): «Ara», out of the member's hands, or «Després»,
 * prepared and brought to a table or collected with a number. Food starts as «Després». One answer does for all that
 * comes later: the venue map, in the menu's place so the cart stays in sight, asked only when something does.
 *
 * The order goes with its first payment, so cash works through a drop; «Cobrar després» sends it unpaid, and only when
 * something comes later (a customer who already has everything could leave). Cash taken on a shared device goes to the
 * station's box: the API picks the box from the device (domain.md › Cash boxes). The station's own lines handed over now
 * are done at once, so they never queue here.
 */
type Step = 'menu' | 'where';
/** What the member was doing when asked where the rest goes: it goes on as soon as they say. */
type Then = 'charge' | 'later' | undefined;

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
  const [options, setOptions] = useState<string>();
  const [sheetStart, setSheetStart] = useState<ProductPick>();
  const [picking, setPicking] = useState<MenuEntry | undefined>(undefined);
  const [menuLayout, setMenuLayout] = useMenuLayout();
  const device = useBarDevice();
  const seller = actingMember?.memberId ?? (shared ? UNNAMED_MEMBER_ID : undefined);
  const unlocked = useManagerUnlocked(eventId, actingMember?.memberId);
  const { arranging, button, finish } = useBoardOrder(
    isBoard(menuLayout) && (device.demo !== undefined || (shared ? unlocked : device.manager)),
  );
  const closePanel = (): void => {
    finish();
    onClose();
  };
  const [split, setSplit] = useState<SaleSplit>(NEW_SPLIT);
  const [step, setStep] = useState<Step>('menu');
  const [then, setThen] = useState<Then>(undefined);
  const [sale, setSale] = useState<{ readonly sale: Sale; readonly title?: string } | undefined>(undefined);
  const place = useOptimisticMutation(placeOrder);
  const { entryOf, menu } = priced.pricing;
  const lines = splitLines(cart.lines, split.choices, entryOf, menu?.categories ?? []);
  const later = hasLater(lines);
  const allLater = lines.length > 0 && lines.every((line) => line.when === 'later' || line.fixed);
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

  const startOver = (): void => {
    cart.clear();
    setSplit(NEW_SPLIT);
    setStep('menu');
    setThen(undefined);
  };

  /** Charges it, or sends it unpaid, with the rest going to `spot`; asks where first when nobody has said. */
  const go = (what: 'charge' | 'later', spot: LaterSpot | undefined): void => {
    if (cart.lines.length === 0 || !priced.ok) return;
    const result = splitSale(lines, spot);
    if (!result.ok) {
      setThen(what);
      setStep('where');
      return;
    }
    const made = newSale({
      eventId,
      lines: cart.lines,
      handover: result.handover,
      handOverNow: result.handOverNow,
      totalCents: priced.totalCents,
      newKey: newIdempotencyKey,
    });
    if (what === 'charge') {
      // On the spot, this station's own lines are done as it's sold, from a phone at the bar as from its tablet.
      setSale(
        result.handover.kind === 'onTheSpot'
          ? { sale: { ...made, body: { ...made.body, atStationId: stationId } } }
          : { sale: made, title: tb.sale.chargeTo(spotLabel(spot)) },
      );
      return;
    }
    const where = spotLabel(spot);
    place.mutate(
      {
        sale: saleOrder(made),
        reserve: true,
        ...(seller === undefined ? {} : { actingMember: seller }),
      },
      {
        // What to tell the customer: the number they'll be called by, or the table it goes to.
        onSuccess: (order) => {
          const handoff = saleHandoff(order);
          toast.show({ message: tb.sale.sentLater(handoff?.label ?? where), duration: 8000 });
        },
      },
    );
    haptics.success();
    // Offline it's queued: the number comes once it's sent.
    if (!onlineManager.isOnline()) toast.show({ message: tb.sale.sentLaterQueued(where) });
    startOver();
  };

  const pickSpot = (spot: LaterSpot): void => {
    setSplit((current) => ({ ...current, spot }));
    setStep('menu');
    const what = then;
    setThen(undefined);
    if (what !== undefined) go(what, spot);
  };

  const choose = (key: string, when: When): void => {
    setSplit((current) => ({ ...current, choices: { ...current.choices, [key]: when } }));
  };

  return (
    <BarModal
      open={open}
      onClose={closePanel}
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
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text variant="sub">{tb.sale.eyebrow(station)}</Text>
              <Text variant="title" size={narrow ? 28 : 34} accessibilityRole="header">
                {step === 'menu' ? tb.sale.title : allLater ? tb.sale.whereAll : tb.sale.where}
              </Text>
            </View>
            {step === 'menu' ? button : null}
            {step === 'menu' && !narrow && !arranging ? (
              <LayoutToggle value={menuLayout} onChange={setMenuLayout} />
            ) : null}
            {!arranging ? <Chip label={t.common.close} glyph="close" onPress={closePanel} /> : null}
          </View>
          {step === 'where' ? (
            <WherePane
              eventId={eventId}
              value={split.spot}
              onBack={() => {
                setStep('menu');
                setThen(undefined);
              }}
              onPick={pickSpot}
            />
          ) : null}
          {/* Kept mounted under the map, so the menu is where it was on the way back. */}
          <View style={step === 'menu' ? { flex: 1 } : { display: 'none' }}>
            {isBoard(menuLayout) ? (
              <MenuBoard
                source="bar"
                arranging={arranging}
                onFinish={finish}
                eventId={eventId}
                labels={menuLayout === 'board'}
                wide={!narrow}
                lines={cart.lines}
                defaultVatRate={priced.pricing.defaultVatRate}
                onAdd={cart.add}
                onSheet={(entry, start) => {
                  setSheetStart(start);
                  setPicking(entry);
                }}
                bottomInset={8}
              />
            ) : (
              <MenuGrid
                eventId={eventId}
                columns={narrow ? 2 : 3}
                search={false}
                onPick={pick}
                onLongPick={setPicking}
                inCart={inCart}
                {...(picking === undefined ? {} : { selectedEntryId: picking.id })}
                bottomInset={24}
              />
            )}
          </View>
        </View>

        <View
          pointerEvents={arranging ? 'none' : 'auto'}
          aria-hidden={arranging}
          style={{
            opacity: arranging ? 0.55 : 1,
            ...(narrow ? { height: '50%', margin: 8, padding: 12 } : { width: 392, margin: 12, padding: 18 }),
            // On a phone, the map has the whole panel while it asks.
            ...(narrow && (arranging || step === 'where') ? { display: 'none' as const } : {}),
            gap: narrow ? 10 : 14,
            borderRadius: 24,
            backgroundColor: colors.surface,
            boxShadow: boxShadow(theme.shadows.card),
          }}
        >
          {narrow ? null : (
            <View style={{ gap: 2 }}>
              <Text variant="heading" size={28} accessibilityRole="header">
                {tb.sale.cart}
              </Text>
              <Text variant="body" tone="secondary">
                {shared
                  ? actingMember === undefined
                    ? tb.enrol.cash(station)
                    : tb.sale.chargedByShared(actingMember.shortName, station)
                  : tb.sale.chargedByOwn}
              </Text>
            </View>
          )}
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
                      split={lines.find((candidate) => candidate.key === line.key)}
                      onWhen={(when) => {
                        choose(line.key, when);
                      }}
                      totalCents={priced.lines.find((candidate) => candidate.key === line.key)?.totalCents}
                      onOptions={() => {
                        setOptions(line.key);
                      }}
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
          {cart.lines.length === 0 ? null : (
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Chip
                label={tb.sale.allNow}
                variant="soft"
                selected={!later}
                onPress={() => {
                  setSplit((current) => ({ ...current, choices: chooseAll(lines, 'now') }));
                }}
                style={{ flex: 1 }}
              />
              <Chip
                label={tb.sale.allLater}
                variant="soft"
                selected={allLater && later}
                onPress={() => {
                  setSplit((current) => ({ ...current, choices: chooseAll(lines, 'later') }));
                }}
                style={{ flex: 1 }}
              />
            </View>
          )}
          {later ? (
            <Animated.View entering={fade.entering} exiting={fade.exiting}>
              <RestRow
                spot={split.spot}
                active={step === 'where'}
                onPress={() => {
                  setThen(undefined);
                  setStep(step === 'where' ? 'menu' : 'where');
                }}
              />
            </Animated.View>
          ) : null}
          <View style={narrow ? { flexDirection: 'row-reverse', gap: 8 } : { gap: 14 }}>
            <Button
              label={tb.sale.charge}
              variant="primary"
              size={narrow ? 'md' : 'lg'}
              {...(narrow ? { style: { flex: 1 } } : {})}
              disabled={cart.lines.length === 0 || !priced.ok}
              trailing={
                <Text variant="amount" size={narrow ? 20 : 26} color={colors.onPrimary}>
                  {formatEur(priced.totalCents)}
                </Text>
              }
              onPress={() => {
                go('charge', split.spot);
              }}
            />
            {later ? (
              <Button
                label={tb.sale.chargeLater}
                variant="soft"
                {...(narrow ? { style: { flex: 1 } } : {})}
                disabled={!priced.ok}
                onPress={() => {
                  go('later', split.spot);
                }}
              />
            ) : null}
          </View>
        </View>
      </View>

      {options === undefined ? null : (
        <EditLineSheet
          eventId={eventId}
          cart={cart}
          lineKey={options}
          handedNow={lines.filter((line) => line.when === 'now').map((line) => line.key)}
          onSaved={(keys, newKey) => {
            setSplit((current) => {
              const choices = new Map(Object.entries(current.choices));
              choices.delete(options);
              choices.set(newKey, keys.includes(newKey) ? 'now' : 'later');
              return { ...current, choices: Object.fromEntries(choices) };
            });
          }}
          onClose={() => {
            setOptions(undefined);
          }}
        />
      )}
      <ProductSheet
        eventId={eventId}
        entry={picking}
        start={sheetStart}
        open={picking !== undefined}
        onClose={() => {
          setSheetStart(undefined);
          setPicking(undefined);
        }}
        onAdd={(line) => {
          cart.add(line);
          setSheetStart(undefined);
          setPicking(undefined);
        }}
      />
      {sale === undefined ? null : (
        <ChargeSheet
          open
          sale={sale.sale}
          {...(sale.title === undefined ? {} : { title: sale.title })}
          {...(seller === undefined ? {} : { actingMember: seller })}
          onClose={() => {
            setSale(undefined);
          }}
          onCharged={(result) => {
            if (result.settled) startOver();
          }}
        />
      )}
    </BarModal>
  );
}

function spotLabel(spot: LaterSpot | undefined): string {
  if (spot === undefined) return tb.sale.restEmpty;
  if (spot.kind === 'pickup') return tb.sale.pickup;
  return spot.kind === 'table' ? tb.sale.atTable(spot.label) : spot.place;
}

/** «La resta: Taula B3»: where what comes later goes, and the way to say it early or change it. */
function RestRow({
  spot,
  active,
  onPress,
}: {
  readonly spot: LaterSpot | undefined;
  readonly active: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const label = spotLabel(spot);
  return (
    <PressableScale
      onPress={onPress}
      haptic="selection"
      accessibilityLabel={tb.sale.restAria(spot === undefined ? undefined : label)}
      accessibilityState={{ expanded: active }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        minHeight: 52,
        paddingHorizontal: 16,
        borderRadius: 18,
        borderWidth: 2,
        borderColor: active ? colors.primary : 'transparent',
        backgroundColor: spot === undefined ? colors.warnBg : colors.surface2,
      }}
    >
      <Text variant="bodyStrong">{tb.sale.rest}</Text>
      <Text
        variant="name"
        size={18}
        numberOfLines={1}
        color={spot === undefined ? colors.warnText : colors.text}
        style={{ flexShrink: 1 }}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

/** «On va la resta?»: one tap on the venue map, or «Recollida amb número» where the bar is, or a place in words. */
function WherePane({
  eventId,
  value,
  onBack,
  onPick,
}: {
  readonly eventId: EventId;
  readonly value: LaterSpot | undefined;
  readonly onBack: () => void;
  readonly onPick: (spot: LaterSpot) => void;
}): ReactNode {
  const tables = useQuery(sellingTablesQuery(eventId)).data;
  const map = useQuery(venueMapQuery(eventId)).data;
  const [writing, setWriting] = useState(value?.kind === 'place');
  const [place, setPlace] = useState(value?.kind === 'place' ? value.place : '');
  const hasMap = map !== undefined && map.tables.length > 0;
  return (
    <Animated.View entering={fade.entering} style={{ flex: 1, minHeight: 0, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <BackChip label={tb.sale.backToMenu} onPress={onBack} />
        <Text variant="sub" style={{ flex: 1 }}>
          {hasMap ? tb.sale.whereDetail : tb.sale.noMap}
        </Text>
      </View>
      <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        {hasMap ? (
          <VenueMapView
            map={map}
            selected={value?.kind === 'table' ? value.tableId : undefined}
            onPick={(tableId) => {
              const table = [...(tables?.tables ?? []), ...map.tables].find((candidate) => candidate.id === tableId);
              if (table === undefined) return;
              haptics.selection();
              onPick({ kind: 'table', tableId: table.id, label: table.label });
            }}
          />
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <Button
            label={tb.sale.pickup}
            variant="tint"
            size="lg"
            icon="pickup"
            onPress={() => {
              onPick({ kind: 'pickup' });
            }}
            style={{ flexGrow: 2, flexBasis: 290 }}
          />
          {writing || !hasMap ? null : (
            <Button
              label={tb.sale.otherPlace}
              variant="soft"
              size="lg"
              icon="pin"
              onPress={() => {
                setWriting(true);
              }}
              style={{ flexGrow: 1, flexBasis: 200 }}
            />
          )}
        </View>
        {writing || !hasMap ? (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <TextField
                label={tb.sale.place}
                placeholder={tb.sale.placePlaceholder}
                value={place}
                onChangeText={setPlace}
                maxLength={MAX_PLACE}
                returnKeyType="done"
              />
            </View>
            <Button
              label={tb.sale.usePlace}
              variant="primary"
              disabled={place.trim() === ''}
              onPress={() => {
                onPick({ kind: 'place', place: place.trim() });
              }}
            />
          </View>
        ) : null}
      </ScrollView>
    </Animated.View>
  );
}

/** «Ara» / «Després» on a line: one tap flips it. What comes later stands out, since it's what changes the sale. */
function WhenTag({
  when,
  name,
  onFlip,
}: {
  readonly when: When;
  readonly name: string;
  readonly onFlip: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const [flips, setFlips] = useState(0);
  const pop = usePop(flips, 0.14);
  const isLater = when === 'later';
  return (
    <Animated.View style={pop}>
      <PressableScale
        onPress={() => {
          setFlips((count) => count + 1);
          onFlip();
        }}
        haptic="selection"
        accessibilityLabel={isLater ? tb.sale.laterAria(name) : tb.sale.nowAria(name)}
        style={{
          minHeight: 44,
          minWidth: 82,
          paddingHorizontal: 12,
          borderRadius: 22,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isLater ? colors.catFood : colors.surface2,
        }}
      >
        <Text variant="name" size={15} color={isLater ? colors.text : colors.text2} numberOfLines={1}>
          {isLater ? tb.sale.later : tb.sale.now}
        </Text>
      </PressableScale>
    </Animated.View>
  );
}

function SaleLine({
  line,
  split,
  totalCents,
  onOptions,
  onMinus,
  onWhen,
}: {
  readonly line: CartLine;
  readonly split: SplitLine | undefined;
  readonly totalCents: Cents | undefined;
  readonly onOptions: () => void;
  readonly onMinus: () => void;
  readonly onWhen: (when: When) => void;
}): ReactNode {
  const name = cartLineName(line);
  const detail = line.kind === 'menuEntry' ? cartLineDetail(line) : '';
  const flash = useFlash(line.kind === 'menuEntry' ? `${String(line.unitCents)}|${line.priceLabel ?? ''}` : line.key);
  const { colors } = useTheme();
  const total =
    totalCents ?? (line.kind === 'menuEntry' ? multiplyCents(line.unitCents, line.quantity) : line.amountCents);
  const info = (
    <>
      {' '}
      <Sticker source={line.kind === 'menuEntry' ? line.illustration : 'custom-amount'} size={34} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" size={16} numberOfLines={1}>
          {cartLineTitle(line)}
        </Text>
        <Text variant="sub" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
          {detail === '' ? formatEur(total) : `${formatEur(total)} · ${detail}`}
        </Text>
        {line.kind === 'menuEntry' ? (
          <Text variant="sub" color={colors.primary}>
            {s.product.edit}
          </Text>
        ) : null}
      </View>
    </>
  );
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
      {line.kind === 'menuEntry' ? (
        <PressableScale
          containerStyle={{ flex: 1, minWidth: 0 }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
          onPress={onOptions}
          accessibilityLabel={s.product.editLabel(
            [cartLineTitle(line), detail, formatEur(total)].filter(Boolean).join(', '),
          )}
        >
          {info}
        </PressableScale>
      ) : (
        info
      )}
      {split === undefined || split.fixed ? null : (
        <WhenTag
          when={split.when}
          name={name}
          onFlip={() => {
            onWhen(split.when === 'now' ? 'later' : 'now');
          }}
        />
      )}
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
