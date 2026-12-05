import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { LineName, OptionId, VariantId } from '@comandes/domain';

import { fade, listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useTheme } from '@/theme';
import { Banner, Button, Card, Chip, Divider, IconButton, Pill, Sticker, Text, toast } from '@/ui';

import { a } from '../strings.ts';
import {
  canPickFiles,
  MAX_ILLUSTRATION_BYTES,
  pickIllustrationFile,
  previewUrl,
  uploadIllustration,
  uploadKey,
} from '../upload.ts';
import {
  lineNameKey,
  newCombo,
  previewPick,
  type ArtDraft,
  type ComboDraft,
  type DraftErrors,
  type ProductDraft,
} from './draft.ts';
import {
  fallbackName,
  filledFromProduct,
  fillableCount,
  lineNameSample,
  plainVariants,
  previewName,
  shownLineName,
  withPlural,
  withProductSingular,
  withSingular,
  type FillHow,
  type FillScope,
  type LineNameDraft,
} from './line-names.ts';
import { LineNameFields } from './LineNameFields.tsx';

type Change = (update: (current: ProductDraft) => ProductDraft) => void;

/**
 * The product's illustrations and line names (screens.md › Admin › Illustrations; ADR 0011), side by side: for the
 * product, each variant, each option and each combination («Gin + Tònica»), a drawing and a «Nom a la comanda». The
 * domain resolves the two separately, most specific first, and the preview shows what a pick gets of each. Files
 * upload at once; the product names them when it's saved.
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
  const plain = new Set<string>(plainVariants(draft));
  const renameVariant = (id: VariantId, update: (name: LineNameDraft) => LineNameDraft): void => {
    change((current) => ({
      ...current,
      variants: current.variants.map((item) => (item.id === id ? { ...item, lineName: update(item.lineName) } : item)),
    }));
  };
  const renameOption = (id: OptionId, update: (name: LineNameDraft) => LineNameDraft): void => {
    change((current) => ({
      ...current,
      groups: current.groups.map((group) => ({
        ...group,
        options: group.options.map((item) => (item.id === id ? { ...item, lineName: update(item.lineName) } : item)),
      })),
    }));
  };
  const setOptionArt = (id: OptionId, art: ArtDraft): void => {
    change((current) => ({
      ...current,
      groups: current.groups.map((group) => ({
        ...group,
        options: group.options.map((item) => (item.id === id ? { ...item, art } : item)),
      })),
    }));
  };
  return (
    <>
      <Card padding={16} style={{ gap: 12 }}>
        <Text variant="h">{a.product.illustrations}</Text>
        <Text variant="sub">{a.product.illustrationsLead}</Text>
        {canPickFiles ? null : <Banner tone="info" glyph="info" title={a.product.uploadFromWeb} />}
        <PickRow
          label={draft.name.trim() === '' ? a.product.basics : draft.name.trim()}
          caption={a.product.basics}
          art={draft.art}
          keyParts={['product', slug]}
          onArt={(art) => {
            change((current) => ({ ...current, art }));
          }}
          name={draft.lineName}
          fallback={fallbackName(draft, { kind: 'product' }).lineName}
          error={errors[lineNameKey(undefined)]}
          onSingular={(one) => {
            change((current) => withProductSingular(current, one));
          }}
          onPlural={(other) => {
            change((current) => ({ ...current, lineName: withPlural(current.lineName, other) }));
          }}
        />
        {draft.variants.length > 1 ? (
          <>
            <Divider />
            <SectionHead
              title={a.product.variants}
              scope={{ kind: 'variants' }}
              draft={draft}
              change={change}
              {...(plain.size === 0 ? {} : { note: a.product.lineNameAsProductCount(plain.size) })}
            />
            {draft.variants.map((variant) => (
              <PickRow
                key={variant.id}
                label={variant.name === '' ? a.product.variant : variant.name}
                caption={a.product.variant}
                plain={plain.has(variant.id)}
                art={variant.art}
                keyParts={['variant', slug, variant.name]}
                onArt={(art) => {
                  change((current) => ({
                    ...current,
                    variants: current.variants.map((item) => (item.id === variant.id ? { ...item, art } : item)),
                  }));
                }}
                name={variant.lineName}
                fallback={fallbackName(draft, { kind: 'variant', id: variant.id }).lineName}
                error={errors[lineNameKey(variant.id)]}
                onSingular={(one) => {
                  renameVariant(variant.id, (name) => withSingular(name, one));
                }}
                onPlural={(other) => {
                  renameVariant(variant.id, (name) => withPlural(name, other));
                }}
              />
            ))}
          </>
        ) : null}
        {draft.groups.map((group) => (
          <View key={group.id} style={{ gap: 12 }}>
            <Divider />
            <SectionHead
              title={group.name === '' ? a.product.groups : group.name}
              scope={{ kind: 'group', id: group.id }}
              draft={draft}
              change={change}
            />
            {group.options.map((option) => (
              <PickRow
                key={option.id}
                label={option.name === '' ? a.product.option : option.name}
                caption={group.name === '' ? a.product.option : group.name}
                art={option.art}
                keyParts={['option', slug, option.name]}
                onArt={(art) => {
                  setOptionArt(option.id, art);
                }}
                name={option.lineName}
                fallback={fallbackName(draft, { kind: 'option', id: option.id }).lineName}
                error={errors[lineNameKey(option.id)]}
                onSingular={(one) => {
                  renameOption(option.id, (name) => withSingular(name, one));
                }}
                onPlural={(other) => {
                  renameOption(option.id, (name) => withPlural(name, other));
                }}
              />
            ))}
          </View>
        ))}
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
              nameError={errors[lineNameKey(combo.id)]}
              onChange={(next) => {
                change((current) => ({
                  ...current,
                  combos: current.combos.map((item) => (item.id === combo.id ? next(item) : item)),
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

/** A list's heading, with a note and the one-tap fill: «Omplir amb «Bikini de…»». */
function SectionHead({
  title,
  scope,
  draft,
  change,
  note,
}: {
  readonly title: string;
  readonly scope: FillScope;
  readonly draft: ProductDraft;
  readonly change: Change;
  readonly note?: string;
}): ReactNode {
  const count = fillableCount(draft, scope);
  const rows = (of: ProductDraft) =>
    scope.kind === 'variants' ? of.variants : (of.groups.find((group) => group.id === scope.id)?.options ?? []);
  /** The first name a fill would write, for its button: «Omplir amb «Bikini de pernil»…». */
  const example = (how: FillHow): string | undefined => {
    const before = rows(draft);
    return rows(filledFromProduct(draft, scope, how)).find((row, index) => row.lineName !== before[index]?.lineName)
      ?.lineName.one;
  };
  const fills = (['of', 'own'] as const).flatMap((how) => {
    const first = example(how);
    return first === undefined ? [] : [{ how, first }];
  });
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h">{title}</Text>
      {note === undefined ? null : (
        <Animated.View entering={fade.entering} exiting={fade.exiting}>
          <Text variant="sub">{note}</Text>
        </Animated.View>
      )}
      {count === 0 ? null : (
        <Animated.View
          entering={fade.entering}
          exiting={fade.exiting}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}
        >
          {fills.map(({ how, first }) => (
            <Button
              key={how}
              label={a.product.fillNames(first)}
              accessibilityHint={a.product.fillNamesHint(count)}
              size="sm"
              variant={scope.kind === 'variants' ? 'soft' : 'plain'}
              icon="edit"
              onPress={() => {
                change((current) => filledFromProduct(current, scope, how));
                toast.show({ message: a.product.filledNames(count) });
              }}
            />
          ))}
        </Animated.View>
      )}
    </View>
  );
}

/** A pick's drawing with its «Nom a la comanda» under it. */
function PickRow({
  label,
  caption,
  plain = false,
  art,
  keyParts,
  onArt,
  name,
  fallback,
  error,
  onSingular,
  onPlural,
}: {
  readonly label: string;
  readonly caption: string;
  /** It still reads as just the product: marked so it's easy to spot. */
  readonly plain?: boolean;
  readonly art: ArtDraft;
  readonly keyParts: readonly string[];
  readonly onArt: (art: ArtDraft) => void;
  readonly name: LineNameDraft;
  readonly fallback: LineName;
  readonly error: string | undefined;
  readonly onSingular: (one: string) => void;
  readonly onPlural: (other: string) => void;
}): ReactNode {
  return (
    <View style={{ gap: 8 }}>
      <ArtRow
        label={label}
        caption={caption}
        art={art}
        keyParts={keyParts}
        onChange={onArt}
        badge={
          plain ? (
            <Animated.View entering={fade.entering} exiting={fade.exiting}>
              <Pill label={a.product.lineNameAsProduct} tone="warn" />
            </Animated.View>
          ) : null
        }
      />
      <LineNameFields
        what={label}
        value={name}
        fallback={fallback}
        error={error}
        onSingular={onSingular}
        onPlural={onPlural}
      />
    </View>
  );
}

function ArtRow({
  label,
  caption,
  badge,
  art,
  keyParts,
  onChange,
}: {
  readonly label: string;
  readonly caption?: string;
  /** Shown after the caption: «Com el producte». */
  readonly badge?: ReactNode;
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
    setBusy(true);
    try {
      // Named by its hash: a new drawing is a new key (upload.ts).
      const key = await uploadKey(keyParts, file);
      if (key === undefined) {
        toast.error(a.product.uploadFailed);
        return;
      }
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
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {caption === undefined ? null : <Text variant="caption">{caption}</Text>}
          {badge}
        </View>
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
  nameError,
  onChange,
  onRemove,
}: {
  readonly combo: ComboDraft;
  readonly draft: ProductDraft;
  readonly slug: string;
  readonly error: string | undefined;
  readonly nameError: string | undefined;
  readonly onChange: (update: (combo: ComboDraft) => ComboDraft) => void;
  readonly onRemove: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const variants = draft.variants.filter((variant) => variant.saved);
  const options = draft.groups.flatMap((group) => group.options.filter((option) => option.saved));
  const names = [
    variants.find((variant) => variant.id === combo.variantId)?.name,
    ...combo.optionIds.map((id) => options.find((option) => option.id === id)?.name),
  ].filter((name): name is string => name !== undefined && name !== '');
  const picks = names.length === 0 ? a.product.combinations : names.join(' + ');
  const toggleOption = (id: OptionId): void => {
    onChange((current) => ({
      ...current,
      optionIds: current.optionIds.includes(id)
        ? current.optionIds.filter((item) => item !== id)
        : [...current.optionIds, id],
    }));
  };
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: 20, backgroundColor: colors.surface2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="name" style={{ flex: 1 }}>
          {shownLineName(combo.lineName)?.one ?? picks}
        </Text>
        <IconButton glyph="trash" variant="plain" accessibilityLabel={a.product.removeCombination} onPress={onRemove} />
      </View>
      {variants.length > 1 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          <Chip
            label={a.product.anyVariant}
            selected={combo.variantId === undefined}
            onPress={() => {
              onChange((current) => ({ ...current, variantId: undefined }));
            }}
          />
          {variants.map((variant) => (
            <Chip
              key={variant.id}
              label={variant.name}
              selected={combo.variantId === variant.id}
              onPress={() => {
                onChange((current) => ({ ...current, variantId: variant.id }));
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
        label={picks}
        art={combo.art}
        keyParts={['combination', slug, ...names]}
        onChange={(art) => {
          onChange((current) => ({ ...current, art }));
        }}
      />
      <LineNameFields
        what={picks}
        value={combo.lineName}
        fallback={fallbackName(draft, { kind: 'combination', id: combo.id }).lineName}
        error={nameError}
        onSingular={(one) => {
          onChange((current) => ({ ...current, lineName: withSingular(current.lineName, one) }));
        }}
        onPlural={(other) => {
          onChange((current) => ({ ...current, lineName: withPlural(current.lineName, other) }));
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
  const pick = { ...(chosenVariant === undefined ? {} : { variantId: chosenVariant }), optionIds: picked };
  const result = previewPick(draft, pick);
  const name = previewName(draft, pick);
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.preview}</Text>
      <Text variant="sub">{a.product.previewLead}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <Sticker source={result.url === undefined ? undefined : { url: result.url }} size={96} />
        <View style={{ gap: 6, flex: 1, minWidth: 0 }}>
          <Text variant="name">{name.lineName.one}</Text>
          {name.otherPicks.length === 0 ? null : <Text variant="sub">{name.otherPicks.join(' · ')}</Text>}
          <Text variant="caption">{lineNameSample(name.lineName)}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <Pill
              label={a.product.artFrom(a.product.levels[result.level])}
              tone={result.level === 'placeholder' ? 'warn' : 'info'}
            />
            <Pill
              label={a.product.nameFrom(a.product.levels[name.level])}
              tone={name.level === 'product' && draft.variants.length > 1 ? 'warn' : 'info'}
            />
          </View>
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
