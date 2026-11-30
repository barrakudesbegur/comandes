import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import {
  MAX_STOCK_LINK_QUANTITY,
  showsVariants,
  type OptionId,
  type StockItemId,
  type StockLink,
  type VariantId,
} from '@comandes/domain';

import type { MenuEntry, StockItem } from '@/api';
import { Button, Card, Chip, Divider, Sheet, Stepper, Sticker, Tag, Text } from '@/ui';

import { SectionTitle } from '../components.tsx';
import { m } from '../strings.ts';
import type { MenuEntryPatch } from './model.ts';

/**
 * The menu editor's «Estoc» section: where each variant and option takes from (the Nestea can is one count for
 * Refresc · Nestea and for the Nestea in a Combinat). A row shows its link as a small tag; «Canviar» picks an item, or
 * «Cap», and how many units each one takes (1, rarely more). Sent as `stockLinks` on the entry's patch.
 */
export interface LinkEdit {
  readonly target:
    { readonly kind: 'variant'; readonly id: VariantId } | { readonly kind: 'option'; readonly id: OptionId };
  /** «Refresc · Nestea», «Combinat · Tònica». */
  readonly what: string;
  readonly link: StockLink | undefined;
}

interface Row extends LinkEdit {
  readonly key: string;
  readonly label: string;
  readonly illustration: { readonly url: string } | undefined;
}

function rows(entry: MenuEntry): Row[] {
  const variants = entry.variants.map((variant): Row => ({
    key: variant.id,
    label: showsVariants(entry) ? variant.name : entry.name,
    what: showsVariants(entry) ? `${entry.name} · ${variant.name}` : entry.name,
    target: { kind: 'variant', id: variant.id },
    link: variant.stockLink,
    illustration: variant.illustration ?? entry.illustration,
  }));
  const options = entry.optionGroups.flatMap((group) =>
    group.options.map((option): Row => ({
      key: option.id,
      label: option.name,
      what: `${entry.name} · ${option.name}`,
      target: { kind: 'option', id: option.id },
      link: option.stockLink,
      illustration: option.illustration,
    })),
  );
  return [...variants, ...options];
}

/** «Estoc: Nestea», with «×2» when each one takes two. */
export function linkLabel(link: StockLink, items: readonly StockItem[] | undefined): string {
  const name = items?.find((item) => item.id === link.stockItemId)?.name ?? '…';
  return link.quantity === 1 ? m.stock.link.tag(name) : `${m.stock.link.tag(name)} ${m.stock.perUnit(link.quantity)}`;
}

export function StockLinks({
  entry,
  items,
  onEdit,
  onOpenStock,
}: {
  readonly entry: MenuEntry;
  readonly items: readonly StockItem[] | undefined;
  readonly onEdit: (edit: LinkEdit) => void;
  readonly onOpenStock: () => void;
}): ReactNode {
  const list = rows(entry);
  const noItems = items?.length === 0;
  return (
    <View style={{ gap: 8 }}>
      <SectionTitle title={m.stock.link.section} aside={m.stock.link.sectionAside} />
      <Card padding={16} style={{ paddingVertical: 4 }}>
        {noItems ? (
          <View style={{ gap: 10, paddingVertical: 12, alignItems: 'flex-start' }}>
            <Text variant="sub">{m.stock.link.noItems}</Text>
            <Button label={m.stock.link.toStock} size="sm" variant="soft" icon="stock" onPress={onOpenStock} />
          </View>
        ) : (
          list.map((row, index) => (
            <View key={row.key}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 60, paddingVertical: 8 }}>
                {row.illustration === undefined ? null : <Sticker source={row.illustration} size={36} />}
                <View style={{ flex: 1, minWidth: 0, gap: 4, alignItems: 'flex-start' }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {row.label}
                  </Text>
                  {row.link === undefined ? (
                    <Text variant="caption" tone="secondary">
                      {m.stock.link.none}
                    </Text>
                  ) : (
                    <Tag label={linkLabel(row.link, items)} ink="info" tilt="none" />
                  )}
                </View>
                <Chip
                  variant="soft"
                  label={m.stock.link.change}
                  accessibilityLabel={m.stock.link.changeAria(row.what)}
                  disabled={items === undefined}
                  onPress={() => {
                    onEdit({ target: row.target, what: row.what, link: row.link });
                  }}
                />
              </View>
              {index < list.length - 1 ? <Divider /> : null}
            </View>
          ))
        )}
      </Card>
    </View>
  );
}

export interface LinkQuestion {
  readonly title: string;
  readonly message: string;
  readonly yes: string;
}

/** Picks the stock item for one variant or option («Cap» unlinks), and how many each one takes. */
export function StockLinkSheet({
  edit,
  items,
  onClose,
  onSave,
}: {
  readonly edit: LinkEdit | undefined;
  readonly items: readonly StockItem[];
  readonly onClose: () => void;
  readonly onSave: (patch: MenuEntryPatch, question: LinkQuestion, done: string) => void;
}): ReactNode {
  const [shown, setShown] = useState<LinkEdit | undefined>(edit);
  const [picked, setPicked] = useState<StockItemId | null>(edit?.link?.stockItemId ?? null);
  const [quantity, setQuantity] = useState(edit?.link?.quantity ?? 1);
  // Another variant or option starts from its own link (state adjusted while rendering, as React recommends).
  if (edit !== undefined && edit !== shown) {
    setShown(edit);
    setPicked(edit.link?.stockItemId ?? null);
    setQuantity(edit.link?.quantity ?? 1);
  }
  const current = edit ?? shown;
  if (current === undefined) return null;
  const unchanged =
    picked === (current.link?.stockItemId ?? null) && (picked === null || quantity === (current.link?.quantity ?? 1));
  const item = items.find((candidate) => candidate.id === picked);

  const save = (): void => {
    const row = picked === null ? { stockItemId: null } : { stockItemId: picked, quantity };
    const patch: MenuEntryPatch =
      current.target.kind === 'variant'
        ? { stockLinks: { variants: [{ variantId: current.target.id, ...row }] } }
        : { stockLinks: { options: [{ optionId: current.target.id, ...row }] } };
    const question: LinkQuestion =
      item === undefined
        ? { title: m.stock.link.unlinkAsk(current.what), message: m.stock.link.unlinkDetail, yes: m.stock.link.yes }
        : {
            title: m.stock.link.linkAsk(current.what, item.name),
            message: m.stock.link.linkDetail,
            yes: m.stock.link.yes,
          };
    onSave(patch, question, item === undefined ? m.stock.link.unlinked : m.stock.link.linked(item.name));
  };

  return (
    <Sheet
      open={edit !== undefined}
      onClose={onClose}
      title={m.stock.link.pickTitle(current.what)}
      footer={<Button label={m.stock.save} variant="primary" disabled={unchanged} onPress={save} />}
    >
      <Text variant="sub">{m.stock.link.pickHint}</Text>
      <View
        role="radiogroup"
        accessibilityLabel={m.stock.link.section}
        style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
      >
        <Chip
          variant="soft"
          role="radio"
          label={m.stock.link.none}
          selected={picked === null}
          onPress={() => {
            setPicked(null);
          }}
        />
        {items.map((candidate) => (
          <Chip
            key={candidate.id}
            variant="soft"
            role="radio"
            label={
              candidate.remaining === undefined ? candidate.name : `${candidate.name} · ${String(candidate.remaining)}`
            }
            selected={picked === candidate.id}
            onPress={() => {
              setPicked(candidate.id);
            }}
          />
        ))}
      </View>
      {picked === null ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <Text variant="h">{m.stock.link.quantity}</Text>
            <Text variant="sub">{m.stock.link.quantityHint}</Text>
          </View>
          <Stepper
            value={quantity}
            min={1}
            max={MAX_STOCK_LINK_QUANTITY}
            accessibilityLabel={m.stock.link.quantity}
            onChange={setQuantity}
          />
        </View>
      )}
    </Sheet>
  );
}
