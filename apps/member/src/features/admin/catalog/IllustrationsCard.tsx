import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { OptionId, VariantId } from '@comandes/domain';

import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Banner, Button, Card, Chip, Divider, IconButton, Pill, Sticker, Text, TextField, toast } from '@/ui';

import { illustrationKey } from '../format.ts';
import { a } from '../strings.ts';
import {
  canPickFiles,
  MAX_ILLUSTRATION_BYTES,
  pickIllustrationFile,
  previewUrl,
  uploadIllustration,
} from '../upload.ts';
import { newCombo, previewPick, type ArtDraft, type ComboDraft, type DraftErrors, type ProductDraft } from './draft.ts';

type Change = (update: (current: ProductDraft) => ProductDraft) => void;

/**
 * The product's illustrations (screens.md › Admin › Illustrations): one for the product, each variant and each
 * option, plus combination illustrations («Gin + Tònica»), and a preview of which one each pick shows, by the
 * domain's rule. Files upload at once; the product names them when it's saved.
 */
export function IllustrationsCard({
  draft,
  change,
  errors,
}: {
  readonly draft: ProductDraft;
  readonly change: Change;
  readonly errors: DraftErrors;
}): ReactNode {
  const savedVariants = draft.variants.filter((variant) => variant.saved);
  const savedOptions = draft.groups.flatMap((group) => group.options.filter((option) => option.saved));
  const slug = draft.name === '' ? 'producte' : draft.name;
  return (
    <>
      <Card padding={16} style={{ gap: 12 }}>
        <Text variant="h">{a.product.illustrations}</Text>
        <Text variant="sub">{a.product.illustrationsLead}</Text>
        {canPickFiles ? null : <Banner tone="info" glyph="info" title={a.product.uploadFromWeb} />}
        <ArtRow
          label={a.product.basics}
          art={draft.art}
          keyParts={['product', slug]}
          onChange={(art) => {
            change((current) => ({ ...current, art }));
          }}
        />
        {draft.variants.length > 1
          ? draft.variants.map((variant) => (
              <ArtRow
                key={variant.id}
                label={variant.name === '' ? a.product.variant : variant.name}
                caption={a.product.variant}
                art={variant.art}
                keyParts={['variant', slug, variant.name]}
                onChange={(art) => {
                  change((current) => ({
                    ...current,
                    variants: current.variants.map((item) => (item.id === variant.id ? { ...item, art } : item)),
                  }));
                }}
              />
            ))
          : null}
        {draft.groups.flatMap((group) =>
          group.options.map((option) => (
            <ArtRow
              key={option.id}
              label={option.name === '' ? a.product.option : option.name}
              caption={group.name === '' ? a.product.option : group.name}
              art={option.art}
              keyParts={['option', slug, option.name]}
              onChange={(art) => {
                change((current) => ({
                  ...current,
                  groups: current.groups.map((item) =>
                    item.id === group.id
                      ? {
                          ...item,
                          options: item.options.map((candidate) =>
                            candidate.id === option.id ? { ...candidate, art } : candidate,
                          ),
                        }
                      : item,
                  ),
                }));
              }}
            />
          )),
        )}
        <Divider />
        <Text variant="h">{a.product.combinations}</Text>
        <Text variant="sub">{a.product.combinationsLead}</Text>
        {savedVariants.length + savedOptions.length === 0 ? (
          <Text variant="sub">{a.product.combinationNeedsSave}</Text>
        ) : null}
        {draft.combos.map((combo) => (
          <Animated.View
            key={combo.id}
            entering={listItem.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
          >
            <ComboRow
              combo={combo}
              draft={draft}
              slug={slug}
              error={errors[`combo.${combo.id}`]}
              onChange={(next) => {
                change((current) => ({
                  ...current,
                  combos: current.combos.map((item) => (item.id === combo.id ? next : item)),
                }));
              }}
              onRemove={() => {
                change((current) => ({ ...current, combos: current.combos.filter((item) => item.id !== combo.id) }));
              }}
            />
          </Animated.View>
        ))}
        {savedVariants.length + savedOptions.length === 0 ? null : (
          <Button
            label={a.product.addCombination}
            size="sm"
            variant="soft"
            icon="plus"
            style={{ alignSelf: 'flex-start' }}
            onPress={() => {
              change((current) => ({ ...current, combos: [...current.combos, newCombo()] }));
            }}
          />
        )}
      </Card>
      <Preview draft={draft} />
    </>
  );
}

function ArtRow({
  label,
  caption,
  art,
  keyParts,
  onChange,
}: {
  readonly label: string;
  readonly caption?: string;
  readonly art: ArtDraft;
  readonly keyParts: readonly string[];
  readonly onChange: (art: ArtDraft) => void;
}): ReactNode {
  const [busy, setBusy] = useState(false);
  const pick = async (): Promise<void> => {
    const file = await pickIllustrationFile();
    if (file === null) return;
    if (file.size > MAX_ILLUSTRATION_BYTES) {
      haptics.warning();
      toast.error(a.product.tooBig);
      return;
    }
    const key = illustrationKey(keyParts, file.name);
    if (key === undefined) {
      toast.error(a.product.uploadFailed);
      return;
    }
    setBusy(true);
    try {
      await uploadIllustration(key, file);
      const url = previewUrl(file);
      onChange(url === undefined ? { key } : { key, url });
      haptics.success();
      toast.show({ message: a.product.uploaded });
    } catch {
      haptics.error();
      toast.error(a.product.uploadFailed);
    } finally {
      setBusy(false);
    }
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 64 }}>
      <Sticker source={art.url === undefined ? undefined : { url: art.url }} size={52} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {label}
        </Text>
        {caption === undefined ? null : <Text variant="caption">{caption}</Text>}
      </View>
      {canPickFiles ? (
        <Button
          label={art.url === undefined ? a.product.upload : a.product.replace}
          size="sm"
          variant="plain"
          icon="upload"
          loading={busy}
          accessibilityLabel={`${art.url === undefined ? a.product.upload : a.product.replace}: ${label}`}
          onPress={() => {
            void pick();
          }}
        />
      ) : null}
      {art.url === undefined ? null : (
        <IconButton
          glyph="close"
          accessibilityLabel={`${a.product.removeArt}: ${label}`}
          onPress={() => {
            onChange({});
          }}
        />
      )}
    </View>
  );
}

function ComboRow({
  combo,
  draft,
  slug,
  error,
  onChange,
  onRemove,
}: {
  readonly combo: ComboDraft;
  readonly draft: ProductDraft;
  readonly slug: string;
  readonly error: string | undefined;
  readonly onChange: (combo: ComboDraft) => void;
  readonly onRemove: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const variants = draft.variants.filter((variant) => variant.saved);
  const options = draft.groups.flatMap((group) => group.options.filter((option) => option.saved));
  const names = [
    variants.find((variant) => variant.id === combo.variantId)?.name,
    ...combo.optionIds.map((id) => options.find((option) => option.id === id)?.name),
  ].filter((name): name is string => name !== undefined && name !== '');
  const toggleOption = (id: OptionId): void => {
    onChange({
      ...combo,
      optionIds: combo.optionIds.includes(id)
        ? combo.optionIds.filter((item) => item !== id)
        : [...combo.optionIds, id],
    });
  };
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: 20, backgroundColor: colors.surface2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="name" style={{ flex: 1 }}>
          {combo.name.trim() !== ''
            ? combo.name.trim()
            : names.length === 0
              ? a.product.combinations
              : names.join(' + ')}
        </Text>
        <IconButton glyph="trash" variant="plain" accessibilityLabel={a.product.removeCombination} onPress={onRemove} />
      </View>
      <TextField
        label={a.product.combinationName}
        placeholder={a.product.combinationNamePlaceholder}
        value={combo.name}
        maxLength={40}
        onChangeText={(name) => {
          onChange({ ...combo, name });
        }}
      />
      {variants.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip
            label={a.product.anyVariant}
            selected={combo.variantId === undefined}
            onPress={() => {
              onChange({ ...combo, variantId: undefined });
            }}
          />
          {variants.map((variant) => (
            <Chip
              key={variant.id}
              label={variant.name}
              selected={combo.variantId === variant.id}
              onPress={() => {
                onChange({ ...combo, variantId: variant.id });
              }}
            />
          ))}
        </View>
      ) : null}
      {options.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {options.map((option) => (
            <Chip
              key={option.id}
              label={option.name}
              selected={combo.optionIds.includes(option.id)}
              onPress={() => {
                toggleOption(option.id);
              }}
            />
          ))}
        </View>
      ) : null}
      <ArtRow
        label={names.length === 0 ? a.product.combinations : names.join(' + ')}
        art={combo.art}
        keyParts={['combination', slug, ...names]}
        onChange={(art) => {
          onChange({ ...combo, art });
        }}
      />
      {error === undefined ? null : (
        <Text variant="sub" tone="bad">
          {error}
        </Text>
      )}
    </View>
  );
}

function Preview({ draft }: { readonly draft: ProductDraft }): ReactNode {
  const [variantId, setVariantId] = useState<VariantId | undefined>(draft.variants[0]?.id);
  const [optionIds, setOptionIds] = useState<readonly OptionId[]>([]);
  const chosenVariant = draft.variants.some((variant) => variant.id === variantId) ? variantId : draft.variants[0]?.id;
  const known = new Set<string>(draft.groups.flatMap((group) => group.options.map((option) => option.id)));
  const picked = optionIds.filter((id) => known.has(id));
  const result = previewPick(draft, {
    ...(chosenVariant === undefined ? {} : { variantId: chosenVariant }),
    optionIds: picked,
  });
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.preview}</Text>
      <Text variant="sub">{a.product.previewLead}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Sticker source={result.url === undefined ? undefined : { url: result.url }} size={96} />
        <View style={{ gap: 6, flex: 1 }}>
          <Pill
            label={a.product.levels[result.level]}
            tone={result.level === 'placeholder' ? 'warn' : 'info'}
            size="md"
          />
        </View>
      </View>
      {draft.variants.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {draft.variants.map((variant) => (
            <Chip
              key={variant.id}
              label={variant.name === '' ? a.product.variant : variant.name}
              variant="soft"
              selected={variant.id === chosenVariant}
              onPress={() => {
                setVariantId(variant.id);
              }}
            />
          ))}
        </View>
      ) : null}
      {draft.groups.map((group) => (
        <View key={group.id} style={{ gap: 6 }}>
          <Text variant="label">{group.name}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {group.options.map((option) => (
              <Chip
                key={option.id}
                label={option.name === '' ? a.product.option : option.name}
                variant="soft"
                selected={picked.includes(option.id)}
                onPress={() => {
                  setOptionIds((current) =>
                    current.includes(option.id) ? current.filter((id) => id !== option.id) : [...current, option.id],
                  );
                }}
              />
            ))}
          </View>
        </View>
      ))}
    </Card>
  );
}
