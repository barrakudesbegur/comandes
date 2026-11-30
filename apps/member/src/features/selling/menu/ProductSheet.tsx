import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeOut, ReduceMotion, ZoomIn } from 'react-native-reanimated';

import { DEFAULT_VAT_RATE, formatEur, showsVariants, type MenuEntry, type VatRate } from '@comandes/domain';

import { springs, useShake } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Button, Chip, Sheet, Stepper, Sticker, Text, TextField } from '@/ui';

import type { CartLine } from '../cart/cart.ts';
import { s } from '../strings.ts';
import {
  checkPick,
  groupHint,
  initialPick,
  pickIllustration,
  pickVariant,
  setNote,
  setQuantity,
  toggleOption,
  type ProductPick,
} from './product-pick.ts';

const swapIn = ZoomIn.springify()
  .duration(springs.bouncy.duration)
  .dampingRatio(0.62)
  .reduceMotion(ReduceMotion.System);
const swapOut = FadeOut.duration(120).reduceMotion(ReduceMotion.System);

const ART = 172;

export interface ProductSheetProps {
  /** The entry being picked; the sheet keeps the last one while it closes. */
  readonly entry: MenuEntry | undefined;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAdd: (line: CartLine) => void;
  /** Only custom amounts use it; menu entries carry their own rate. Default 10 %. */
  readonly defaultVatRate?: VatRate;
}

/**
 * The product sheet (screens.md › Nova; Main mockup › PRODUCT SHEET): variant, option groups with their min and max,
 * quantity, and a note if the entry takes one. The illustration follows the most specific pick by the domain's rule,
 * and springs in when it changes (the Red Bull shows the cubata with its can). «Afegir» shows the line's total.
 */
export function ProductSheet({
  entry,
  open,
  onClose,
  onAdd,
  defaultVatRate = DEFAULT_VAT_RATE,
}: ProductSheetProps): ReactNode {
  const [shown, setShown] = useState(entry);
  const [pick, setPick] = useState<ProductPick | undefined>(() =>
    entry === undefined ? undefined : initialPick(entry),
  );
  // A new entry starts over from its defaults (state adjusted while rendering, as React recommends).
  if (entry !== undefined && entry.id !== shown?.id) {
    setShown(entry);
    setPick(initialPick(entry));
  }
  const current = entry ?? shown;
  if (current === undefined || pick === undefined) return null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={current.name}
      footer={<AddButton entry={current} pick={pick} defaultVatRate={defaultVatRate} onAdd={onAdd} />}
    >
      <PickerBody entry={current} pick={pick} onChange={setPick} />
    </Sheet>
  );
}

function AddButton({
  entry,
  pick,
  defaultVatRate,
  onAdd,
}: {
  readonly entry: MenuEntry;
  readonly pick: ProductPick;
  readonly defaultVatRate: VatRate;
  readonly onAdd: (line: CartLine) => void;
}): ReactNode {
  const { colors } = useTheme();
  const checked = checkPick(entry, pick, defaultVatRate);
  const total = checked.price === undefined ? '' : formatEur(checked.price.totalCents);
  return (
    <View style={{ gap: 6 }}>
      {checked.ok ? null : (
        <Text variant="sub" tone="bad" align="center" accessibilityLiveRegion="polite">
          {checked.message}
        </Text>
      )}
      <Button
        label={s.product.add}
        variant="primary"
        disabled={!checked.ok}
        haptic="impact"
        accessibilityLabel={s.product.addLabel(total)}
        trailing={
          <Text variant="amount" size={22} color={colors.onPrimary}>
            {total}
          </Text>
        }
        onPress={() => {
          if (checked.ok) onAdd(checked.line);
        }}
      />
    </View>
  );
}

/** The picks themselves: also used by the bar's panel inside its own container. */
export function PickerBody({
  entry,
  pick,
  onChange,
}: {
  readonly entry: MenuEntry;
  readonly pick: ProductPick;
  readonly onChange: (pick: ProductPick) => void;
}): ReactNode {
  const shake = useShake();
  const [refusedGroup, setRefusedGroup] = useState<string | undefined>(undefined);
  const illustration = pickIllustration(entry, pick);
  const picked = new Set(pick.optionIds);
  return (
    <>
      <View style={{ width: ART, height: ART, alignSelf: 'center', marginTop: -10, marginBottom: -4 }}>
        <Animated.View
          key={illustration?.url ?? 'placeholder'}
          entering={swapIn}
          exiting={swapOut}
          style={{ position: 'absolute' }}
        >
          <Sticker source={illustration} size={ART} accessibilityLabel={entry.name} />
        </Animated.View>
      </View>
      {entry.description === undefined ? null : (
        <Text variant="sub" align="center">
          {entry.description}
        </Text>
      )}
      {showsVariants(entry) ? (
        <View style={{ gap: 8 }}>
          <Text variant="h" accessibilityRole="header">
            {s.product.which}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {entry.variants.map((variant) => (
              <Chip
                key={variant.id}
                variant="soft"
                label={
                  variant.priceCents === entry.variants[0]?.priceCents
                    ? variant.name
                    : `${variant.name} · ${formatEur(variant.priceCents)}`
                }
                selected={variant.id === pick.variantId}
                onPress={() => {
                  onChange(pickVariant(pick, variant.id));
                }}
              />
            ))}
          </View>
        </View>
      ) : null}
      {entry.optionGroups.map((group) => (
        <Animated.View key={group.id} style={[{ gap: 8 }, refusedGroup === group.id ? shake.style : null]}>
          <Text variant="h" accessibilityRole="header">
            {group.name}{' '}
            <Text variant="body" size={14} tone="secondary">
              · {groupHint(group)}
            </Text>
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {group.options.map((option) => {
              const delta = option.priceDeltaCents === 0 ? '' : ` ${s.product.delta(option.priceDeltaCents)}`;
              const label = option.soldOut ? `${option.name} · ${s.product.optionSoldOut}` : `${option.name}${delta}`;
              return (
                <Chip
                  key={option.id}
                  variant="soft"
                  label={label}
                  selected={picked.has(option.id)}
                  disabled={option.soldOut && !picked.has(option.id)}
                  onPress={() => {
                    const result = toggleOption(entry, pick, group.id, option.id);
                    if (result.kind === 'changed') {
                      onChange(result.pick);
                      return;
                    }
                    haptics.warning();
                    setRefusedGroup(group.id);
                    shake.shake();
                  }}
                />
              );
            })}
          </View>
        </Animated.View>
      ))}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="h">{s.product.quantity}</Text>
        <Stepper
          value={pick.quantity}
          accessibilityLabel={s.product.quantity}
          onChange={(quantity) => {
            onChange(setQuantity(pick, quantity));
          }}
        />
      </View>
      {entry.allowNotes ? (
        <TextField
          label={s.product.note}
          placeholder={s.product.notePlaceholder}
          value={pick.note}
          onChangeText={(note) => {
            onChange(setNote(pick, note));
          }}
          returnKeyType="done"
          maxLength={140}
        />
      ) : null}
    </>
  );
}
