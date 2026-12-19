import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import {
  CATEGORY_TONES,
  cents as toCents,
  formatEur,
  type CategoryId,
  type CategoryTone,
  type ProductId,
} from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useOptimisticMutation, type Category } from '@/api';
import { categoriesQuery, productQuery, purchasePricesQuery, membersQuery } from '@/features/manage/data/queries';
import type { Product } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { moveItem } from '@/features/manage/menu/order';
import { OrderList, type Move } from '@/features/manage/menu/Reorder';
import { m } from '@/features/manage/strings';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { cardColor, categoryTone, useTheme } from '@/theme';
import {
  Banner,
  Button,
  Card,
  Divider,
  Glyph,
  IconButton,
  MembersOnlyPill,
  PressableScale,
  SwitchRow,
  Text,
  TextField,
  toast,
} from '@/ui';

import { longDate } from '../format.ts';
import { addPurchasePrice, archiveProduct, createProduct, replaceProduct } from '../mutations.ts';
import { ChoiceChips, FieldGroup, Loaded, MoneyField, readMoney } from '../parts.tsx';
import { AdminPage, Column, Columns } from '../shell.tsx';
import { a } from '../strings.ts';
import {
  draftOf,
  newGroup,
  newOption,
  newVariant,
  toInput,
  type DraftErrors,
  type GroupDraft,
  type ProductDraft,
} from './draft.ts';
import { IllustrationsCard } from './IllustrationsCard.tsx';
import { withProductName } from './line-names.ts';

/** A product of the catalog, edited whole: its basics, variants, option groups, illustrations and purchase price. */
export function ProductEditorScreen({
  productId,
  categoryId,
}: {
  readonly productId?: ProductId;
  readonly categoryId?: CategoryId;
}): ReactNode {
  const categories = useQuery(categoriesQuery());
  if (productId === undefined) {
    return (
      <AdminPage title={a.product.newTitle} back={{ label: a.sections.catalog, href: '/admin/catalog' }}>
        <Loaded query={categories}>
          {(list) => (
            <Editor product={undefined} categories={list} {...(categoryId === undefined ? {} : { categoryId })} />
          )}
        </Loaded>
      </AdminPage>
    );
  }
  return <ExistingProduct productId={productId} />;
}

function ExistingProduct({ productId }: { readonly productId: ProductId }): ReactNode {
  const product = useQuery(productQuery(productId));
  const categories = useQuery(categoriesQuery()).data ?? [];
  return (
    <AdminPage
      title={product.data?.name ?? a.sections.catalog}
      back={{ label: a.sections.catalog, href: '/admin/catalog' }}
    >
      <Loaded query={product}>
        {(loaded) => <Editor key={loaded.updatedAt} product={loaded} categories={categories} />}
      </Loaded>
    </AdminPage>
  );
}

function Editor({
  product,
  categories,
  categoryId,
}: {
  readonly product: Product | undefined;
  readonly categories: readonly Category[];
  readonly categoryId?: CategoryId;
}): ReactNode {
  const create = useOptimisticMutation(createProduct);
  const replace = useOptimisticMutation(replaceProduct);
  const archive = useOptimisticMutation(archiveProduct);
  const [draft, setDraft] = useState<ProductDraft>(() => draftOf(product, categoryId ?? categories[0]?.id));
  const [errors, setErrors] = useState<DraftErrors>({});
  const [dirty, setDirty] = useState(product === undefined);
  // Unsaved edits: no update reloads the app under them.
  useHoldUpdates(dirty);

  const change = (update: (current: ProductDraft) => ProductDraft): void => {
    setDraft(update);
    setDirty(true);
  };
  const error = (key: string) => (errors[key] === undefined ? {} : { error: errors[key] });

  const save = async (): Promise<void> => {
    const result = toInput(draft, {
      needName: a.product.needName,
      needVariant: a.product.needVariant,
      needOption: a.product.needOption,
      badPrice: a.product.badPrice,
      needArt: a.product.combinationNeedsArt,
      lineNameNeedsBoth: a.product.lineNameNeedsBoth,
      lineNameTooLong: a.product.lineNameTooLong,
    });
    if ('errors' in result) {
      setErrors(result.errors);
      haptics.warning();
      toast.error(a.product.invalid);
      return;
    }
    setErrors({});
    const guard = await guardChange({
      title: product === undefined ? a.product.createAsk(result.input.name) : a.product.saveAsk(result.input.name),
      message: product === undefined ? a.product.createDetail : a.product.saveDetail,
      confirmLabel: product === undefined ? a.product.createYes : a.product.saveYes,
      action: 'catalog.edit',
      ...(product === undefined ? {} : { targetId: product.id }),
    });
    if (guard === null) return;
    if (product === undefined) {
      create.mutate(
        { product: result.input, ...guard },
        {
          onSuccess: (created) => {
            haptics.success();
            toast.show({ message: a.product.createdDone(created.name) });
            router.replace({ pathname: '/admin/catalog/[id]', params: { id: created.id } });
          },
        },
      );
    } else {
      replace.mutate(
        { productId: product.id, product: result.input, ...guard },
        {
          onSuccess: (saved) => {
            haptics.success();
            setDirty(false);
            toast.show({ message: a.product.savedDone(saved.name) });
          },
        },
      );
    }
  };

  const toggleArchive = async (): Promise<void> => {
    if (product === undefined) return;
    const archiving = !product.archived;
    const guard = await guardChange({
      title: archiving ? a.catalog.archiveAsk(product.name) : a.catalog.unarchiveAsk(product.name),
      message: archiving ? a.catalog.archiveDetail : a.catalog.unarchiveDetail,
      confirmLabel: archiving ? a.catalog.archiveYes : a.catalog.unarchiveYes,
      tone: archiving ? 'danger' : 'primary',
      action: 'catalog.edit',
      targetId: product.id,
    });
    if (guard === null) return;
    archive.mutate(
      { productId: product.id, archived: archiving, ...guard },
      {
        onSuccess: () => {
          toast.show({
            message: archiving ? a.catalog.archivedDone(product.name) : a.catalog.unarchivedDone(product.name),
          });
        },
      },
    );
  };

  const saveBar = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
      <Button
        label={a.save}
        variant="primary"
        icon="check"
        disabled={!dirty}
        loading={create.isPending || replace.isPending}
        style={{ minWidth: 160 }}
        onPress={() => {
          void save();
        }}
      />
      {product === undefined ? null : (
        <Button
          label={product.archived ? a.catalog.unarchive : a.catalog.archive}
          variant={product.archived ? 'tint' : 'danger'}
          loading={archive.isPending}
          onPress={() => {
            void toggleArchive();
          }}
        />
      )}
    </View>
  );

  return (
    <View style={{ gap: 16 }}>
      {product?.archived === true ? <Banner tone="warn" glyph="info" title={a.product.archived} /> : null}
      {saveBar}
      <Columns>
        <Column flex={3}>
          <Basics draft={draft} categories={categories} change={change} error={error} />
          <Variants draft={draft} change={change} error={error} />
          <Groups draft={draft} change={change} error={error} />
        </Column>
        <Column flex={2}>
          <IllustrationsCard draft={draft} change={change} errors={errors} />
          {product === undefined ? null : <PurchasePrices product={product} />}
        </Column>
      </Columns>
      {saveBar}
    </View>
  );
}

type Change = (update: (current: ProductDraft) => ProductDraft) => void;
type ErrorOf = (key: string) => { error?: string };

function Basics({
  draft,
  categories,
  change,
  error,
}: {
  readonly draft: ProductDraft;
  readonly categories: readonly Category[];
  readonly change: Change;
  readonly error: ErrorOf;
}): ReactNode {
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.basics}</Text>
      <TextField
        label={a.product.name}
        value={draft.name}
        maxLength={60}
        onChangeText={(name) => {
          change((current) => withProductName(current, name));
        }}
        {...error('name')}
      />
      <TextField
        label={a.product.description}
        value={draft.description}
        maxLength={300}
        multiline
        onChangeText={(description) => {
          change((current) => ({ ...current, description }));
        }}
      />
      <FieldGroup label={a.product.category}>
        <ChoiceChips
          value={draft.categoryId}
          onChange={(categoryId) => {
            change((current) => ({ ...current, categoryId }));
          }}
          options={categories
            .slice()
            .sort((x, y) => x.sortOrder - y.sortOrder)
            .map((category) => ({ value: category.id, label: category.name }))}
        />
      </FieldGroup>
      <ToneChoice
        value={draft.tone}
        category={categories.find((category) => category.id === draft.categoryId)}
        onChange={(tone) => {
          change((current) => ({ ...current, tone }));
        }}
      />
      <TextField
        label={a.product.vat}
        value={draft.vat}
        keyboardType="decimal-pad"
        onChangeText={(vat) => {
          change((current) => ({ ...current, vat }));
        }}
        style={{ maxWidth: 200 }}
        {...error('vat')}
      />
      <Divider />
      <SwitchRow
        label={a.product.alcohol}
        hint={a.product.alcoholHint}
        value={draft.alcohol}
        onChange={(alcohol) => {
          change((current) => ({ ...current, alcohol }));
        }}
      />
      <SwitchRow
        label={a.product.visible}
        hint={a.product.visibleHint}
        value={draft.customerVisible}
        onChange={(customerVisible) => {
          change((current) => ({ ...current, customerVisible }));
        }}
      />
      <SwitchRow
        label={a.product.notes}
        hint={a.product.notesHint}
        value={draft.allowNotes}
        onChange={(allowNotes) => {
          change((current) => ({ ...current, allowNotes }));
        }}
      />
    </Card>
  );
}

function Variants({
  draft,
  change,
  error,
}: {
  readonly draft: ProductDraft;
  readonly change: Change;
  readonly error: ErrorOf;
}): ReactNode {
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.variants}</Text>
      <Text variant="sub">{a.product.variantsLead}</Text>
      <ArrangeChoices
        items={draft.variants}
        move={(from, to) => {
          change((current) => ({ ...current, variants: moveItem(current.variants, from, to) }));
        }}
      >
        {draft.variants.map((variant, index) => (
          <Animated.View
            key={variant.id}
            entering={listItem.entering}
            exiting={listItem.exiting}
            layout={listItem.layout}
            style={{ gap: 6 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <TextField
                label={`${a.product.variant} ${String(index + 1)}`}
                value={variant.name}
                maxLength={40}
                style={{ flex: 2 }}
                onChangeText={(name) => {
                  change((current) => ({
                    ...current,
                    variants: current.variants.map((item) => (item.id === variant.id ? { ...item, name } : item)),
                  }));
                }}
                {...error(`variant.${variant.id}.name`)}
              />
              <MoneyField
                label={a.product.price}
                value={variant.price}
                style={{ flex: 1 }}
                onChange={(price) => {
                  change((current) => ({
                    ...current,
                    variants: current.variants.map((item) => (item.id === variant.id ? { ...item, price } : item)),
                  }));
                }}
                {...error(`variant.${variant.id}.price`)}
              />
              {/* A single variant is the product: its own «Visible per als clients» hides it. */}
              {draft.variants.length > 1 || variant.membersOnly ? (
                <MembersOnlyToggle
                  name={variant.name}
                  value={variant.membersOnly}
                  surface="card"
                  onChange={(membersOnly) => {
                    change((current) => ({
                      ...current,
                      variants: current.variants.map((item) =>
                        item.id === variant.id ? { ...item, membersOnly } : item,
                      ),
                    }));
                  }}
                />
              ) : null}
              <IconButton
                glyph="trash"
                accessibilityLabel={a.product.removeVariant}
                disabled={draft.variants.length <= 1}
                style={{ marginTop: 26 }}
                onPress={() => {
                  change((current) => ({
                    ...current,
                    variants: current.variants.filter((item) => item.id !== variant.id),
                    combos: current.combos.map((combo) =>
                      combo.variantId === variant.id ? { ...combo, variantId: undefined } : combo,
                    ),
                  }));
                }}
              />
            </View>
            <MembersOnlyNote on={variant.membersOnly} />
          </Animated.View>
        ))}
      </ArrangeChoices>
      <Button
        label={a.product.addVariant}
        size="sm"
        variant="soft"
        icon="plus"
        style={{ alignSelf: 'flex-start' }}
        onPress={() => {
          change((current) => ({ ...current, variants: [...current.variants, newVariant()] }));
        }}
      />
    </Card>
  );
}

function Groups({
  draft,
  change,
  error,
}: {
  readonly draft: ProductDraft;
  readonly change: Change;
  readonly error: ErrorOf;
}): ReactNode {
  const { colors } = useTheme();
  const updateGroup = (id: GroupDraft['id'], update: (group: GroupDraft) => GroupDraft): void => {
    change((current) => ({
      ...current,
      groups: current.groups.map((group) => (group.id === id ? update(group) : group)),
    }));
  };
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.groups}</Text>
      <Text variant="sub">{a.product.groupsLead}</Text>
      {draft.groups.map((group) => (
        <Animated.View
          key={group.id}
          entering={listItem.entering}
          exiting={listItem.exiting}
          layout={listItem.layout}
          style={{ gap: 10, padding: 12, borderRadius: 20, backgroundColor: colors.surface2 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
            <TextField
              label={a.product.groupName}
              value={group.name}
              maxLength={40}
              placeholder="Amb què?"
              style={{ flex: 1 }}
              onChangeText={(name) => {
                updateGroup(group.id, (item) => ({ ...item, name }));
              }}
              {...error(`group.${group.id}.name`)}
            />
            <IconButton
              glyph="trash"
              variant="plain"
              accessibilityLabel={a.product.removeGroup}
              style={{ marginTop: 26 }}
              onPress={() => {
                const removed = new Set<string>(group.options.map((option) => option.id));
                change((current) => ({
                  ...current,
                  groups: current.groups.filter((item) => item.id !== group.id),
                  combos: current.combos.map((combo) => ({
                    ...combo,
                    optionIds: combo.optionIds.filter((id) => !removed.has(id)),
                  })),
                }));
              }}
            />
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <TextField
              label={a.product.min}
              value={group.min}
              keyboardType="number-pad"
              style={{ flex: 1 }}
              onChangeText={(min) => {
                updateGroup(group.id, (item) => ({ ...item, min }));
              }}
              {...error(`group.${group.id}.minmax`)}
            />
            <TextField
              label={a.product.max}
              value={group.max}
              keyboardType="number-pad"
              placeholder={a.product.noMax}
              style={{ flex: 1 }}
              onChangeText={(max) => {
                updateGroup(group.id, (item) => ({ ...item, max }));
              }}
            />
          </View>
          <ArrangeChoices
            items={group.options}
            move={(from, to) => {
              updateGroup(group.id, (current) => ({ ...current, options: moveItem(current.options, from, to) }));
            }}
          >
            {group.options.map((option, index) => (
              <View key={option.id} style={{ gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                  <TextField
                    label={`${a.product.option} ${String(index + 1)}`}
                    value={option.name}
                    maxLength={40}
                    style={{ flex: 2 }}
                    onChangeText={(name) => {
                      updateGroup(group.id, (item) => ({
                        ...item,
                        options: item.options.map((candidate) =>
                          candidate.id === option.id ? { ...candidate, name } : candidate,
                        ),
                      }));
                    }}
                    {...error(`option.${option.id}.name`)}
                  />
                  <MoneyField
                    label={a.product.delta}
                    value={option.delta}
                    allowNegative
                    style={{ flex: 1 }}
                    onChange={(delta) => {
                      updateGroup(group.id, (item) => ({
                        ...item,
                        options: item.options.map((candidate) =>
                          candidate.id === option.id ? { ...candidate, delta } : candidate,
                        ),
                      }));
                    }}
                    {...error(`option.${option.id}.delta`)}
                  />
                  <MembersOnlyToggle
                    name={option.name}
                    value={option.membersOnly}
                    surface="group"
                    onChange={(membersOnly) => {
                      updateGroup(group.id, (item) => ({
                        ...item,
                        options: item.options.map((candidate) =>
                          candidate.id === option.id ? { ...candidate, membersOnly } : candidate,
                        ),
                      }));
                    }}
                  />
                  <IconButton
                    glyph="close"
                    variant="plain"
                    accessibilityLabel={a.product.removeOption}
                    disabled={group.options.length <= 1}
                    style={{ marginTop: 26 }}
                    onPress={() => {
                      updateGroup(group.id, (item) => ({
                        ...item,
                        options: item.options.filter((candidate) => candidate.id !== option.id),
                      }));
                      change((current) => ({
                        ...current,
                        combos: current.combos.map((combo) => ({
                          ...combo,
                          optionIds: combo.optionIds.filter((id) => id !== option.id),
                        })),
                      }));
                    }}
                  />
                </View>
                <MembersOnlyNote on={option.membersOnly} />
              </View>
            ))}
          </ArrangeChoices>
          <Button
            label={a.product.addOption}
            size="sm"
            variant="plain"
            icon="plus"
            style={{ alignSelf: 'flex-start' }}
            onPress={() => {
              updateGroup(group.id, (item) => ({ ...item, options: [...item.options, newOption()] }));
            }}
          />
        </Animated.View>
      ))}
      <Button
        label={a.product.addGroup}
        size="sm"
        variant="soft"
        icon="plus"
        style={{ alignSelf: 'flex-start' }}
        onPress={() => {
          change((current) => ({ ...current, groups: [...current.groups, newGroup()] }));
        }}
      />
    </Card>
  );
}

/**
 * A variant's or an option's «Només membres» (ADR 0019): a round switch the size of the row's other buttons, with the
 * struck eye. On, it's grape like a switch, and the row says «Només membres» under it. `surface` is what it sits on: the card (the
 * variants) or an option group's box.
 */
function MembersOnlyToggle({
  name,
  value,
  surface,
  onChange,
}: {
  readonly name: string;
  readonly value: boolean;
  readonly surface: 'card' | 'group';
  readonly onChange: (value: boolean) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const off = surface === 'card' ? colors.surface2 : colors.surface;
  return (
    <PressableScale
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={a.product.membersOnlyOf(name)}
      accessibilityHint={a.product.membersOnlyHint}
      hitSlop={4}
      onPress={() => {
        onChange(!value);
      }}
      containerStyle={{ marginTop: 26 }}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: value ? colors.primary : off,
        boxShadow: !value && surface === 'group' ? boxShadow(theme.shadows.small) : undefined,
      }}
    >
      <Glyph name="eyeOff" color={value ? colors.onPrimary : colors.text3} size={19} />
    </PressableScale>
  );
}

/** «Només membres» under a row that's members only, coming and going with it. */
function MembersOnlyNote({ on }: { readonly on: boolean }): ReactNode {
  return on ? (
    <Animated.View entering={listItem.entering} exiting={listItem.exiting}>
      <MembersOnlyPill />
    </Animated.View>
  ) : null;
}

function PurchasePrices({ product }: { readonly product: Product }): ReactNode {
  const query = useQuery(purchasePricesQuery(product.id));
  const members = useQuery(membersQuery()).data ?? [];
  const add = useOptimisticMutation(addPurchasePrice);
  const [amount, setAmount] = useState('');
  const amountCents = readMoney(amount);

  const submit = async (): Promise<void> => {
    if (amountCents === undefined) return;
    const guard = await guardChange({
      title: a.product.purchaseAsk(formatEur(toCents(amountCents))),
      message: a.product.purchaseDetail,
      confirmLabel: a.product.purchaseYes,
      action: 'catalog.edit',
      targetId: product.id,
    });
    if (guard === null) return;
    add.mutate(
      { productId: product.id, amountCents, ...guard },
      {
        onSuccess: () => {
          haptics.success();
          setAmount('');
          toast.show({ message: a.product.purchaseDone });
        },
      },
    );
  };

  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{a.product.purchase}</Text>
      <Text variant="sub">{a.product.purchaseLead}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <MoneyField label={a.product.price} value={amount} onChange={setAmount} style={{ flex: 1 }} />
        <Button
          label={a.product.addPurchase}
          variant="plain"
          icon="plus"
          disabled={amountCents === undefined}
          loading={add.isPending}
          onPress={() => {
            void submit();
          }}
        />
      </View>
      <Loaded query={query} lines={2}>
        {(prices) =>
          prices.length === 0 ? (
            <Text variant="sub">{a.product.purchaseEmpty}</Text>
          ) : (
            <View>
              {prices.map((price, index) => (
                <View key={price.id}>
                  <Text variant="body" style={{ paddingVertical: 10 }}>
                    {a.product.purchaseLine(
                      formatEur(price.amountCents),
                      longDate(price.from),
                      members.find((member) => member.id === price.setBy)?.shortName ?? '—',
                    )}
                  </Text>
                  {index < prices.length - 1 ? <Divider /> : null}
                </View>
              ))}
            </View>
          )
        }
      </Loaded>
    </Card>
  );
}

/**
 * The product's own colour: «Com la categoria» (none of its own), or one of the five tones, as swatches. Birra keeps
 * beer's butter inside «Begudes». Its menu entries follow it.
 */
function ToneChoice({
  value,
  category,
  onChange,
}: {
  readonly value: CategoryTone | undefined;
  readonly category: Category | undefined;
  readonly onChange: (tone: CategoryTone | undefined) => void;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const inherited = category === undefined ? 'drink' : categoryTone(category);
  const choices: readonly {
    readonly tone: CategoryTone | undefined;
    readonly label: string;
    readonly fill: CategoryTone;
  }[] = [
    { tone: undefined, label: a.product.sameAsCategory, fill: inherited },
    ...CATEGORY_TONES.map((tone) => ({ tone, label: a.categories.tones[tone], fill: tone })),
  ];
  return (
    <FieldGroup label={a.product.tone} hint={a.product.toneHint}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }} accessibilityRole="radiogroup">
        {choices.map((choice) => {
          const selected = choice.tone === value;
          return (
            <PressableScale
              key={choice.tone ?? 'category'}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={choice.label}
              onPress={() => {
                onChange(choice.tone);
              }}
              style={{
                minWidth: 76,
                minHeight: 64,
                paddingHorizontal: 10,
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                borderRadius: 20,
                backgroundColor: cardColor(colors, choice.fill),
                // «Com la categoria» is drawn dashed: it has no colour of its own.
                ...(choice.tone === undefined
                  ? { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.text2 }
                  : {}),
                ...(selected
                  ? { outlineColor: colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 2 }
                  : {}),
              }}
            >
              {selected ? <Glyph name="check" color={colors.text} size={18} /> : null}
              <Text variant="label" color={colors.text}>
                {choice.label}
              </Text>
            </PressableScale>
          );
        })}
      </View>
    </FieldGroup>
  );
}

/** Keep drag handles away from text fields and show more choices together while arranging. */
function ArrangeChoices({
  items,
  move,
  children,
}: {
  readonly items: readonly { readonly id: string; readonly name: string }[];
  readonly move: Move;
  readonly children: ReactNode;
}): ReactNode {
  const [arranging, setArranging] = useState(false);
  if (items.length < 2) return children;
  return (
    <>
      <Button
        size="sm"
        icon={arranging ? 'check' : 'sort'}
        label={arranging ? m.menu.done : m.menu.arrange}
        style={{ alignSelf: 'flex-start' }}
        onPress={() => {
          setArranging(!arranging);
        }}
      />
      {arranging ? (
        <OrderList
          items={items}
          move={(from, to) => {
            move(from, to);
            haptics.success();
          }}
        />
      ) : (
        children
      )}
    </>
  );
}
