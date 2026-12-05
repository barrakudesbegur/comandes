import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { CATEGORY_TONES, type CategoryTone } from '@comandes/domain';

import { isApiError, useOptimisticMutation, type Category } from '@/api';
import { ICON_KEYS, type IconKey } from '@/art/icons';
import { categoriesQuery, productsQuery } from '@/features/manage/data/queries';
import { guardChange } from '@/features/manage/guard';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { cardColor, categoryTone, useTheme } from '@/theme';
import { Button, Card, Glyph, Icon, IconButton, PressableScale, Sheet, Text, TextField, toast } from '@/ui';

import { categoryIconKey, iconNameOf, keyOfUrl } from '../format.ts';
import { createCategory, deleteCategory, updateCategory } from '../mutations.ts';
import { FieldGroup, Loaded } from '../parts.tsx';
import { AdminPage } from '../shell.tsx';
import { a } from '../strings.ts';

/** The icon a category's URL names (`…/icon-cervesa.3f9a1c0b7d22.svg`), when it's a bundled token icon. */
function iconKeyOf(category: Category): IconKey | undefined {
  const name = iconNameOf(category.icon === undefined ? undefined : keyOfUrl(category.icon.url));
  return ICON_KEYS.find((candidate) => candidate === name);
}

/** A category's icon, as its key, to send it back unchanged. */
function iconKeyField(category: Category): { iconKey?: string } {
  const key = category.icon === undefined ? undefined : keyOfUrl(category.icon.url);
  return key === undefined ? {} : { iconKey: key };
}

/** The catalog's categories (screens.md › Admin › Catalog): name, colour (tone), icon and order. */
export function CategoriesScreen(): ReactNode {
  const query = useQuery(categoriesQuery());
  const products = useQuery(productsQuery()).data ?? [];
  const archived = useQuery(productsQuery(true)).data ?? [];
  const [editing, setEditing] = useState<Category | 'new' | undefined>(undefined);
  const update = useOptimisticMutation(updateCategory);

  const move = async (list: readonly Category[], index: number, by: -1 | 1): Promise<void> => {
    const category = list[index];
    const other = list[index + by];
    if (category === undefined || other === undefined) return;
    const guard = await guardChange({
      title: a.categories.moveAsk(category.name),
      confirmLabel: a.members.yesChange,
      action: 'catalog.edit',
      targetId: category.id,
    });
    if (guard === null) return;
    const input = (item: Category, sortOrder: number) => ({
      categoryId: item.id,
      category: {
        name: item.name,
        sortOrder,
        ...(item.tone === undefined ? {} : { tone: item.tone }),
        ...iconKeyField(item),
      },
      ...guard,
    });
    update.mutate(input(category, other.sortOrder));
    update.mutate(input(other, category.sortOrder), {
      onSuccess: () => {
        haptics.selection();
      },
    });
  };

  return (
    <AdminPage
      title={a.sections.categories}
      back={{ label: a.sections.catalog, href: '/admin/catalog' }}
      headerRight={
        <Button
          label={a.categories.add}
          size="sm"
          variant="primary"
          icon="plus"
          onPress={() => {
            setEditing('new');
          }}
        />
      }
    >
      <Text variant="body" tone="secondary">
        {a.categories.lead}
      </Text>
      <Loaded query={query}>
        {(categories) => {
          const sorted = [...categories].sort((x, y) => x.sortOrder - y.sortOrder);
          return sorted.length === 0 ? (
            <Text variant="sub">{a.categories.empty}</Text>
          ) : (
            <View style={{ gap: 10 }}>
              {sorted.map((category, index) => {
                const count = [...products, ...archived].filter((product) => product.categoryId === category.id).length;
                const tone = categoryTone(category, index);
                const icon = iconKeyOf(category);
                return (
                  <Animated.View key={category.id} entering={listItem.entering} layout={listItem.layout}>
                    <Card tone={tone} padding={12} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                        {icon === undefined ? null : <Icon name={icon} size={30} />}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="name" size={18}>
                          {category.name}
                        </Text>
                        <Text variant="sub">{a.categories.products(count)}</Text>
                      </View>
                      <IconButton
                        glyph="chevronDown"
                        accessibilityLabel={a.categories.down}
                        variant="plain"
                        disabled={index === sorted.length - 1}
                        onPress={() => {
                          void move(sorted, index, 1);
                        }}
                        style={{ transform: [{ rotate: '0deg' }] }}
                      />
                      <IconButton
                        glyph="chevronDown"
                        accessibilityLabel={a.categories.up}
                        variant="plain"
                        disabled={index === 0}
                        onPress={() => {
                          void move(sorted, index, -1);
                        }}
                        style={{ transform: [{ rotate: '180deg' }] }}
                      />
                      <Button
                        label={a.edit}
                        size="sm"
                        variant="plain"
                        icon="edit"
                        onPress={() => {
                          setEditing(category);
                        }}
                      />
                    </Card>
                  </Animated.View>
                );
              })}
            </View>
          );
        }}
      </Loaded>
      {editing === undefined ? null : (
        <CategorySheet
          key={editing === 'new' ? 'new' : editing.id}
          category={editing === 'new' ? undefined : editing}
          nextOrder={(query.data ?? []).reduce((max, category) => Math.max(max, category.sortOrder + 1), 0)}
          onClose={() => {
            setEditing(undefined);
          }}
        />
      )}
    </AdminPage>
  );
}

function CategorySheet({
  category,
  nextOrder,
  onClose,
}: {
  readonly category: Category | undefined;
  readonly nextOrder: number;
  readonly onClose: () => void;
}): ReactNode {
  const theme = useTheme();
  const create = useOptimisticMutation(createCategory);
  const update = useOptimisticMutation(updateCategory);
  const remove = useOptimisticMutation(deleteCategory);
  const [name, setName] = useState(category?.name ?? '');
  const [tone, setTone] = useState<CategoryTone | undefined>(category?.tone);
  const [icon, setIcon] = useState<IconKey | undefined>(() =>
    category === undefined ? undefined : iconKeyOf(category),
  );
  const [iconTouched, setIconTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const keepIcon = category?.icon === undefined ? undefined : keyOfUrl(category.icon.url);

  const body = () => ({
    name: name.trim(),
    sortOrder: category?.sortOrder ?? nextOrder,
    ...(tone === undefined ? {} : { tone }),
    ...(icon !== undefined
      ? { iconKey: categoryIconKey(icon, keepIcon) }
      : !iconTouched && keepIcon !== undefined
        ? { iconKey: keepIcon }
        : {}),
  });

  const save = async (): Promise<void> => {
    setTried(true);
    if (name.trim() === '') return;
    const guard = await guardChange({
      title: category === undefined ? a.categories.addAsk(name.trim()) : a.categories.saveAsk(name.trim()),
      message: a.categories.saveDetail,
      confirmLabel: a.members.yesChange,
      action: 'catalog.edit',
    });
    if (guard === null) return;
    if (category === undefined) {
      create.mutate(
        { category: body(), ...guard },
        {
          onSuccess: () => {
            haptics.success();
            toast.show({ message: a.categories.addedDone(name.trim()) });
            onClose();
          },
        },
      );
    } else {
      update.mutate(
        { categoryId: category.id, category: body(), ...guard },
        {
          onSuccess: () => {
            toast.show({ message: a.categories.savedDone });
            onClose();
          },
        },
      );
    }
  };

  const destroy = async (): Promise<void> => {
    if (category === undefined) return;
    const guard = await guardChange({
      title: a.categories.deleteAsk(category.name),
      message: a.categories.deleteDetail,
      confirmLabel: a.categories.deleteYes,
      tone: 'danger',
      action: 'catalog.edit',
      targetId: category.id,
    });
    if (guard === null) return;
    remove.mutate(
      { categoryId: category.id, ...guard },
      {
        onSuccess: () => {
          haptics.warning();
          toast.show({ message: a.categories.deletedDone });
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && error.is('conflict')) toast.error(a.categories.deleteBlocked);
        },
      },
    );
  };

  return (
    <Sheet
      open
      onClose={onClose}
      title={category === undefined ? a.categories.add : category.name}
      footer={
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {category === undefined ? null : (
            <Button
              label={a.categories.delete}
              variant="danger"
              icon="trash"
              onPress={() => {
                void destroy();
              }}
            />
          )}
          <Button
            label={a.save}
            variant="primary"
            icon="check"
            style={{ flex: 1 }}
            loading={create.isPending || update.isPending}
            onPress={() => {
              void save();
            }}
          />
        </View>
      }
    >
      <TextField
        label={a.categories.name}
        value={name}
        onChangeText={setName}
        maxLength={40}
        {...(tried && name.trim() === '' ? { error: a.product.needName } : {})}
      />
      <FieldGroup label={a.categories.tone}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }} accessibilityRole="radiogroup">
          {CATEGORY_TONES.map((candidate) => {
            const selected = candidate === tone;
            return (
              <PressableScale
                key={candidate}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={a.categories.tones[candidate]}
                onPress={() => {
                  setTone(candidate);
                }}
                style={{
                  width: 76,
                  minHeight: 64,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 4,
                  borderRadius: 20,
                  backgroundColor: cardColor(theme.colors, candidate),
                  ...(selected
                    ? { outlineColor: theme.colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 2 }
                    : {}),
                }}
              >
                {selected ? <Glyph name="check" color={theme.colors.text} size={18} /> : null}
                <Text variant="label" color={theme.colors.text}>
                  {a.categories.tones[candidate]}
                </Text>
              </PressableScale>
            );
          })}
        </View>
      </FieldGroup>
      <FieldGroup label={a.categories.icon}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
          <PressableScale
            accessibilityRole="radio"
            accessibilityState={{ selected: icon === undefined }}
            accessibilityLabel={a.categories.noIcon}
            onPress={() => {
              setIconTouched(true);
              setIcon(undefined);
            }}
            style={{
              minWidth: 56,
              height: 56,
              paddingHorizontal: 12,
              borderRadius: 18,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: icon === undefined ? theme.colors.primarySoft : theme.colors.surface2,
            }}
          >
            <Text variant="label">{a.none}</Text>
          </PressableScale>
          {ICON_KEYS.map((key) => {
            const selected = key === icon;
            return (
              <PressableScale
                key={key}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={key.replace('icon-', '')}
                onPress={() => {
                  setIconTouched(true);
                  setIcon(key);
                }}
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 18,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: selected ? theme.colors.primarySoft : theme.colors.surface2,
                  ...(selected
                    ? { outlineColor: theme.colors.primary, outlineWidth: 3, outlineStyle: 'solid', outlineOffset: 2 }
                    : {}),
                }}
              >
                <Icon name={key} size={30} />
              </PressableScale>
            );
          })}
        </View>
      </FieldGroup>
    </Sheet>
  );
}
