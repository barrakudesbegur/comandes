import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, FadeOut, ReduceMotion } from 'react-native-reanimated';

import {
  DEFAULT_VAT_RATE,
  formatEur,
  isCustomerVisible,
  pickKey,
  showsVariants,
  type EventId,
  type MenuEntry,
  type VatRate,
} from '@comandes/domain';

import { usePop, useShake } from '@/motion';
import { haptics } from '@/platform/haptics';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  Button,
  Chip,
  MembersOnlyMark,
  MembersOnlyPill,
  PriceLabelPill,
  Sheet,
  Stepper,
  Sticker,
  stickerSource,
  Text,
  TextField,
} from '@/ui';

import type { MenuCartLine } from '../cart/cart.ts';
import { useSheetEntry } from '../data/hooks.ts';
import { s } from '../strings.ts';
import { customersNote } from './menu-view.ts';
import {
  applySuggestion,
  checkPick,
  groupHint,
  initialPick,
  isPickedSuggestion,
  pickIllustration,
  pickVariant,
  setNote,
  setQuantity,
  sheetSuggestions,
  toggleOption,
  variantOnSale,
  type ProductPick,
} from './product-pick.ts';

/** A chip's «Només membres» mark: on its top-left corner, as on the board's tiles. */
const CHIP_MARK = { position: 'absolute', top: -5, left: -4 } as const;

// A pick that changes the illustration crossfades the two stickers, stacked in one box: opacity only, no scale, so
// nothing jumps. With reduced motion they swap at once.
const swapIn = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const swapOut = FadeOut.duration(180).reduceMotion(ReduceMotion.System);

const ART = 172;

export interface ProductSheetProps {
  /** The event whose menu the entry is on: the sheet follows it live, and reads it again when it's old. */
  readonly eventId: EventId;
  /** The entry being picked; the sheet keeps the last one while it closes. */
  readonly entry: MenuEntry | undefined;
  readonly open: boolean;
  readonly start?: ProductPick | undefined;
  readonly editing?: boolean;
  readonly onClose: () => void;
  readonly onAdd: (line: MenuCartLine) => void;
  /** Only custom amounts use it; menu entries carry their own rate. Default 10 %. */
  readonly defaultVatRate?: VatRate;
}

/**
 * The product sheet (screens.md › Nova; Main mockup › PRODUCT SHEET): «Suggeriments», variant, option groups with
 * their min and max, quantity, and a note if the entry takes one. The illustration follows the most specific pick by
 * the domain's rule, and crossfades when it changes (the Red Bull shows the cubata with its can). «Afegir» shows the
 * line's total.
 */
export function ProductSheet({
  eventId,
  entry: picked,
  editing = false,
  start,
  open,
  onClose,
  onAdd,
  defaultVatRate = DEFAULT_VAT_RATE,
}: ProductSheetProps): ReactNode {
  const entry = useSheetEntry(eventId, picked, open);
  const [shown, setShown] = useState<MenuEntry | undefined>();
  const [pick, setPick] = useState<ProductPick | undefined>();
  // Keep the draft across live updates and the closing animation. Reopening starts a fresh draft.
  const [wasOpen, setWasOpen] = useState(false);
  if (wasOpen !== open) setWasOpen(open);
  if (open && entry !== undefined && (!wasOpen || entry.id !== shown?.id)) {
    setShown(entry);
    setPick(start ?? initialPick(entry));
  }
  const current = entry ?? shown;
  if (current === undefined || pick === undefined) return null;
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={current.name}
      footer={<AddButton editing={editing} entry={current} pick={pick} defaultVatRate={defaultVatRate} onAdd={onAdd} />}
    >
      <PickerBody entry={current} pick={pick} onChange={setPick} />
    </Sheet>
  );
}

function AddButton({
  editing,
  entry,
  pick,
  defaultVatRate,
  onAdd,
}: {
  readonly editing: boolean;
  readonly entry: MenuEntry;
  readonly pick: ProductPick;
  readonly defaultVatRate: VatRate;
  readonly onAdd: (line: MenuCartLine) => void;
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
        label={editing ? t.common.save : s.product.add}
        variant="primary"
        disabled={!checked.ok}
        haptic="impact"
        accessibilityLabel={editing ? s.product.saveLabel(total) : s.product.addLabel(total)}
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
  // What the last suggestion picked that wasn't picked before: those chips pop.
  const [popped, setPopped] = useState<{ readonly token: number; readonly ids: ReadonlySet<string> }>(() => ({
    token: 0,
    ids: new Set(),
  }));
  const illustration = pickIllustration(entry, pick);
  const picked = new Set(pick.optionIds);
  const suggestions = sheetSuggestions(entry);
  // Off sale to customers only: members still sell it, and the sheet says why customers can't.
  const note = customersNote(entry);
  const popFor = (id: string): number => (popped.ids.has(id) ? popped.token : 0);
  // Members only (ADR 0019): the whole entry says it once; otherwise each hidden variant and option wears the mark.
  const hidden = (item: { readonly customerVisible?: boolean }): boolean =>
    entry.customerVisible && !isCustomerVisible(item);
  const spoken = (label: string, item: { readonly customerVisible?: boolean }): string =>
    hidden(item) ? `${label}, ${s.menu.membersOnlyA11y}` : label;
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
      {entry.priceLabel === undefined ? null : (
        <PriceLabelPill label={entry.priceLabel} style={{ alignSelf: 'center' }} />
      )}
      {entry.customerVisible ? null : <MembersOnlyPill style={{ alignSelf: 'center' }} />}
      {note === undefined ? null : (
        <Text variant="sub" align="center">
          {note}
        </Text>
      )}
      {suggestions.length === 0 ? null : (
        <View style={{ gap: 8 }}>
          <Text variant="h" accessibilityRole="header">
            {s.product.suggestions}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {suggestions.map((suggestion) => (
              <Chip
                key={pickKey(entry, suggestion)}
                variant="soft"
                label={suggestion.label}
                {...(suggestion.illustration === undefined ? {} : { sticker: stickerSource(suggestion.illustration) })}
                selected={isPickedSuggestion(entry, pick, suggestion)}
                onPress={() => {
                  const applied = applySuggestion(entry, pick, suggestion);
                  setPopped({ token: popped.token + 1, ids: applied.newlyPicked });
                  onChange(applied.pick);
                }}
              />
            ))}
          </View>
        </View>
      )}
      {showsVariants(entry) ? (
        <View style={{ gap: 8 }}>
          <Text variant="h" accessibilityRole="header">
            {s.product.which}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {entry.variants.map((variant) => {
              const out = variant.soldOut === true;
              const price =
                variant.priceCents === entry.variants[0]?.priceCents ? '' : ` · ${formatEur(variant.priceCents)}`;
              // Shared stock: «Nestea · Esgotat», or «Nestea · Queden 3» once 5 or fewer are left.
              const stock = out
                ? ` · ${s.menu.soldOut}`
                : variant.remaining === undefined
                  ? ''
                  : ` · ${s.menu.left(variant.remaining)}`;
              const label = `${variant.name}${out ? '' : price}${stock}`;
              return (
                <Pop key={variant.id} token={popFor(variant.id)}>
                  <Chip
                    variant="soft"
                    label={label}
                    accessibilityLabel={spoken(label, variant)}
                    selected={variant.id === pick.variantId}
                    disabled={out && variant.id !== pick.variantId}
                    onPress={() => {
                      if (!variantOnSale(entry, variant.id)) {
                        haptics.warning();
                        return;
                      }
                      onChange(pickVariant(pick, variant.id));
                    }}
                  />
                  {hidden(variant) ? <MembersOnlyMark style={CHIP_MARK} /> : null}
                </Pop>
              );
            })}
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
              const left = option.remaining === undefined ? '' : ` · ${s.menu.left(option.remaining)}`;
              const label = option.soldOut
                ? `${option.name} · ${s.product.optionSoldOut}`
                : `${option.name}${delta}${left}`;
              return (
                <Pop key={option.id} token={popFor(option.id)}>
                  <Chip
                    variant="soft"
                    label={label}
                    accessibilityLabel={spoken(label, option)}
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
                  {hidden(option) ? <MembersOnlyMark style={CHIP_MARK} /> : null}
                </Pop>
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

/** A chip that pops once for each new non-zero token: an option a suggestion just picked. */
function Pop({ token, children }: { readonly token: number; readonly children: ReactNode }): ReactNode {
  const style = usePop(token);
  return <Animated.View style={style}>{children}</Animated.View>;
}
