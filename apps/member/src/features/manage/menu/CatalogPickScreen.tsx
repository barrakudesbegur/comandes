import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useOptimisticMutation } from '@/api';
import { listItem } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { cardColor, categoryTone, useTheme } from '@/theme';
import { BackChip, Card, Chip, entrySticker, Screen, SearchField, SkeletonCard, Sticker, Tag, Text, toast } from '@/ui';

import { NotAllowed } from '../components.tsx';
import { categoriesQuery, menuEntriesQuery, productsQuery, stationsQuery } from '../data/queries.ts';
import type { Product } from '../data/types.ts';
import { guardChange, useManagerAccess } from '../guard.tsx';
import { createMenuEntry } from '../mutations.ts';
import { m } from '../strings.ts';

/** «Afegir del catàleg» (ManagerMenu.dc.html › CATALOG): catalog products not on this event's menu yet. */
export function CatalogPickScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const theme = useTheme();
  const { colors } = theme;
  const products = useQuery(productsQuery());
  const entries = useQuery(menuEntriesQuery(eventId)).data ?? [];
  const categories = useQuery(categoriesQuery()).data ?? [];
  const stations = [...(useQuery(stationsQuery(eventId)).data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const create = useOptimisticMutation(createMenuEntry);
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState<string | undefined>(undefined);

  const onMenu = new Set<string>(entries.map((entry) => entry.productId));
  const query = search.trim().toLocaleLowerCase('ca');
  const candidates = (products.data ?? []).filter(
    (product) => !onMenu.has(product.id) && (query === '' || product.name.toLocaleLowerCase('ca').includes(query)),
  );

  const add = async (product: Product): Promise<void> => {
    const station = stations[0];
    if (station === undefined) {
      toast.error(m.menu.noStation);
      return;
    }
    const price = product.variants[0]?.defaultPriceCents;
    const guard = await guardChange({
      title: m.menu.addAsk(product.name, price === undefined ? '' : formatEur(price)),
      message: m.menu.addDetail(station.name),
      confirmLabel: m.menu.yesAdd,
      action: 'menu.edit',
      eventId,
    });
    if (guard === null) return;
    setAdding(product.id);
    create.mutate(
      { eventId, productId: product.id, stationId: station.id, ...guard },
      {
        onSuccess: (entry) => {
          haptics.success();
          toast.show({ message: m.menu.added(product.name) });
          router.replace({ pathname: '/[eventId]/manage/menu/[entryId]', params: { eventId, entryId: entry.id } });
        },
        onSettled: () => {
          setAdding(undefined);
        },
      },
    );
  };

  return (
    <Screen title={m.menu.catalogTitle} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <BackChip
        label={m.menu.back}
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/[eventId]/manage/menu', params: { eventId } });
        }}
      />
      {!access.allowed ? (
        <NotAllowed />
      ) : (
        <>
          <Text variant="body" tone="secondary">
            {m.menu.catalogLead}
          </Text>
          <SearchField value={search} onChangeText={setSearch} placeholder={m.menu.search} />
          {products.data === undefined ? (
            <>
              <SkeletonCard />
              <SkeletonCard />
            </>
          ) : candidates.length === 0 ? (
            <Card padding={18}>
              <Text variant="bodyStrong">{m.menu.catalogEmpty}</Text>
            </Card>
          ) : (
            candidates.map((product) => {
              const index = categories.findIndex((category) => category.id === product.categoryId);
              const category = categories[index];
              const tone = categoryTone(category ?? { name: product.name }, Math.max(0, index));
              const price = product.variants[0]?.defaultPriceCents;
              return (
                <Animated.View
                  key={product.id}
                  entering={listItem.entering}
                  exiting={listItem.exiting}
                  layout={listItem.layout}
                >
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      minHeight: 76,
                      paddingVertical: 8,
                      paddingLeft: 8,
                      paddingRight: 10,
                      borderRadius: 24,
                      backgroundColor: cardColor(colors, tone),
                      boxShadow: boxShadow(theme.shadows.card),
                    }}
                  >
                    <Sticker source={entrySticker({ ...product, combinations: product.combinations })} size={56} />
                    <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                      <Text variant="name" size={18}>
                        {product.name}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
                        <Text variant="sub">
                          {[category?.name, price === undefined ? undefined : formatEur(price)]
                            .filter((part) => part !== undefined)
                            .join(' · ')}
                        </Text>
                        {product.alcohol ? <Tag label={m.menu.alcohol} ink="bad" /> : null}
                      </View>
                    </View>
                    <Chip
                      label={m.menu.add}
                      glyph="plus"
                      accessibilityLabel={m.menu.addAria(product.name)}
                      disabled={adding !== undefined}
                      onPress={() => {
                        void add(product);
                      }}
                    />
                  </View>
                </Animated.View>
              );
            })
          )}
        </>
      )}
    </Screen>
  );
}
