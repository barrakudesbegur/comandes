import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur } from '@comandes/domain';

import { useOptimisticMutation } from '@/api';
import { SectionTitle } from '@/features/manage/components';
import { categoriesQuery, productsQuery } from '@/features/manage/data/queries';
import type { Product } from '@/features/manage/data/types';
import { guardChange } from '@/features/manage/guard';
import { listItem } from '@/motion';
import { categoryTone } from '@/theme';
import { AgeSign, Button, Card, entrySticker, SearchField, SegmentedControl, Sticker, Tag, Text, toast } from '@/ui';

import { archiveProduct } from '../mutations.ts';
import { Loaded } from '../parts.tsx';
import { AdminPage, useAdminWide } from '../shell.tsx';
import { a } from '../strings.ts';

/** «2,50 €», or «des de 2,00 €» when the variants cost different amounts. */
export function productPrice(product: Pick<Product, 'variants'>): string {
  const prices = product.variants.map((variant) => variant.defaultPriceCents);
  const lowest = Math.min(...prices);
  const label = formatEur(cents(lowest));
  return prices.every((price) => price === lowest) ? label : `des de ${label}`;
}

/** The catalog (screens.md › Admin › Catalog): products by category, as category-coloured cards with stickers. */
export function CatalogScreen(): ReactNode {
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState('');
  const query = useQuery(productsQuery(archived));
  const categories = useQuery(categoriesQuery()).data ?? [];
  const wide = useAdminWide();
  const unarchive = useOptimisticMutation(archiveProduct);

  const restore = async (product: Product): Promise<void> => {
    const guard = await guardChange({
      title: a.catalog.unarchiveAsk(product.name),
      message: a.catalog.unarchiveDetail,
      confirmLabel: a.catalog.unarchiveYes,
      action: 'catalog.edit',
      targetId: product.id,
    });
    if (guard === null) return;
    unarchive.mutate(
      { productId: product.id, archived: false, ...guard },
      {
        onSuccess: () => {
          toast.show({ message: a.catalog.unarchivedDone(product.name) });
        },
      },
    );
  };

  return (
    <AdminPage
      title={a.sections.catalog}
      headerRight={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {wide ? (
            <Button
              label={a.catalog.categories}
              size="sm"
              variant="plain"
              onPress={() => {
                router.push('/admin/categories');
              }}
            />
          ) : null}
          <Button
            label={a.catalog.addProduct}
            size="sm"
            variant="primary"
            icon="plus"
            onPress={() => {
              router.push({ pathname: '/admin/catalog/[id]', params: { id: 'new' } });
            }}
          />
        </View>
      }
    >
      <Text variant="body" tone="secondary">
        {a.catalog.lead}
      </Text>
      <View style={{ flexDirection: wide ? 'row' : 'column', gap: 10 }}>
        <View style={{ flex: wide ? 1 : undefined }}>
          <SegmentedControl
            accessibilityLabel={a.sections.catalog}
            value={archived ? 'archived' : 'current'}
            onChange={(value) => {
              setArchived(value === 'archived');
            }}
            segments={[
              { value: 'current', label: a.catalog.current },
              { value: 'archived', label: a.catalog.showArchived },
            ]}
          />
        </View>
        <View style={{ flex: wide ? 1 : undefined }}>
          <SearchField value={search} onChangeText={setSearch} placeholder={a.search} />
        </View>
      </View>
      {!wide ? (
        <Button
          label={a.catalog.categories}
          variant="plain"
          size="sm"
          style={{ alignSelf: 'flex-start' }}
          onPress={() => {
            router.push('/admin/categories');
          }}
        />
      ) : null}
      <Loaded query={query}>
        {(products) => {
          const needle = search.trim().toLocaleLowerCase('ca');
          const shown = products.filter(
            (product) => needle === '' || product.name.toLocaleLowerCase('ca').includes(needle),
          );
          const ordered = [...categories].sort((x, y) => x.sortOrder - y.sortOrder);
          const groups = [
            ...ordered.map((category, index) => ({
              key: category.id,
              title: category.name,
              tone: categoryTone(category, index),
              products: shown.filter((product) => product.categoryId === category.id),
            })),
            {
              key: 'none',
              title: a.catalog.noCategory,
              tone: 'drink' as const,
              products: shown.filter((product) => !ordered.some((category) => category.id === product.categoryId)),
            },
          ].filter((group) => group.products.length > 0);
          return groups.length === 0 ? (
            <Text variant="sub">{a.catalog.empty}</Text>
          ) : (
            <View style={{ gap: 18 }}>
              {groups.map((group) => (
                <View key={group.key} style={{ gap: 10 }}>
                  <SectionTitle title={group.title} aside={String(group.products.length)} />
                  <View style={wide ? { flexDirection: 'row', flexWrap: 'wrap', gap: 12 } : { gap: 10 }}>
                    {group.products.map((product) => (
                      <Animated.View
                        key={product.id}
                        entering={listItem.entering}
                        layout={listItem.layout}
                        style={wide ? { width: '32%', minWidth: 240 } : undefined}
                      >
                        <ProductCard
                          product={product}
                          tone={archived ? 'off' : group.tone}
                          onRestore={
                            archived
                              ? () => {
                                  void restore(product);
                                }
                              : undefined
                          }
                        />
                      </Animated.View>
                    ))}
                  </View>
                </View>
              ))}
            </View>
          );
        }}
      </Loaded>
    </AdminPage>
  );
}

function ProductCard({
  product,
  tone,
  onRestore,
}: {
  readonly product: Product;
  readonly tone: ReturnType<typeof categoryTone> | 'off';
  readonly onRestore: (() => void) | undefined;
}): ReactNode {
  const firstVariant = product.variants[0];
  const sticker = entrySticker(product, {
    ...(firstVariant === undefined ? {} : { variantId: firstVariant.id }),
    optionIds: [],
  });
  const tags: { label: string; ink: 'default' | 'bad' | 'info' | 'warn' }[] = [];
  if (product.variants.length > 1) tags.push({ label: a.catalog.variants(product.variants.length), ink: 'default' });
  const options = product.optionGroups.reduce((sum, group) => sum + group.options.length, 0);
  if (options > 0) tags.push({ label: a.catalog.options(options), ink: 'default' });
  if (!product.customerVisible) tags.push({ label: a.catalog.hidden, ink: 'info' });
  if (product.purchasePriceCents !== undefined) {
    tags.push({ label: a.catalog.purchase(formatEur(product.purchasePriceCents)), ink: 'warn' });
  }
  return (
    <Card
      tone={tone}
      padding={8}
      accessibilityLabel={`${product.name}, ${productPrice(product)}`}
      onPress={() => {
        router.push({ pathname: '/admin/catalog/[id]', params: { id: product.id } });
      }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 84, paddingRight: 12 }}
    >
      <Sticker source={sticker} size={62} dimmed={product.archived} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <Text variant="name" size={18} numberOfLines={2}>
          {product.name}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {/* Alcohol leads with the no-under-18 sign; the stickers after it keep alternating their tilt. */}
          {product.alcohol ? <AgeSign /> : null}
          {tags.map((tag, index) => (
            <Tag
              key={tag.label}
              label={tag.label}
              ink={tag.ink}
              tilt={(index + (product.alcohol ? 1 : 0)) % 2 === 0 ? 'left' : 'right'}
            />
          ))}
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <Text variant="amount" size={18}>
          {productPrice(product)}
        </Text>
        {onRestore === undefined ? null : (
          <Button label={a.catalog.unarchive} size="sm" variant="plain" onPress={onRestore} />
        )}
      </View>
    </Card>
  );
}
