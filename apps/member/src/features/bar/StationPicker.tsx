import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import type { StationId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import type { IllustrationKey } from '@/art/illustrations';
import { useTheme, type AppTheme } from '@/theme';
import { Glyph, PressableScale, Skeleton, Sticker, Text } from '@/ui';

import { tb } from './strings.ts';
import type { Station } from './types.ts';

/**
 * A station to pick (SharedDevice › (c) `.st`): a big tile with a sticker and the station's name. Used by the enrol
 * form and, on a personal tablet, to choose where this device works.
 */
const stickers: readonly IllustrationKey[] = ['product-cervesa', 'product-tall-de-pizza', 'product-refresc'];

export function stationSticker(name: string, index: number): IllustrationKey {
  const lower = name.toLocaleLowerCase('ca');
  if (lower.includes('cuina') || lower.includes('menjar')) return 'product-tall-de-pizza';
  if (lower.includes('barra')) return 'product-cervesa';
  return stickers[index % stickers.length] ?? 'product-cervesa';
}

function tileGround(theme: AppTheme, index: number): string {
  const grounds = [theme.colors.catBeer, theme.colors.catFood, theme.colors.catDrink, theme.colors.catMix];
  return grounds[index % grounds.length] ?? theme.colors.surface2;
}

export function StationTiles({
  stations,
  selected,
  onPick,
  detail,
}: {
  readonly stations: readonly Station[] | undefined;
  readonly selected: StationId | undefined;
  readonly onPick: (station: Station) => void;
  readonly detail?: (station: Station) => string;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  if (stations === undefined) {
    return (
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <Skeleton width="48%" height={100} radius={24} />
        <Skeleton width="48%" height={100} radius={24} />
      </View>
    );
  }
  if (stations.length === 0) {
    return (
      <Text variant="lead" tone="secondary">
        {tb.enrol.noStations}
      </Text>
    );
  }
  return (
    <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
      {stations.map((station, index) => {
        const on = station.id === selected;
        return (
          <PressableScale
            key={station.id}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={station.name}
            onPress={() => {
              onPick(station);
            }}
            containerStyle={{ flexBasis: '47%', flexGrow: 1 }}
            style={{
              minHeight: 100,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 10,
              paddingLeft: 12,
              paddingRight: 16,
              borderRadius: 24,
              backgroundColor: on ? colors.primary : tileGround(theme, index),
              boxShadow: boxShadow(on ? theme.shadows.card : theme.shadows.small),
            }}
          >
            <Sticker source={stationSticker(station.name, index)} size={72} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="title" size={30} color={on ? colors.onPrimary : colors.text} numberOfLines={1}>
                {station.name}
              </Text>
              {detail === undefined ? null : (
                <Text variant="bodyStrong" size={14} color={on ? colors.onPrimary : colors.text}>
                  {detail(station)}
                </Text>
              )}
            </View>
            <View
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: colors.surface,
              }}
            >
              {on ? <Glyph name="check" color={colors.primary} size={18} /> : null}
            </View>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** On a personal tablet with several stations: «On prepares?», once; the choice is kept on the device. */
export function StationPicker({
  stations,
  onPick,
}: {
  readonly stations: readonly Station[] | undefined;
  readonly onPick: (station: Station) => void;
}): ReactNode {
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 780, gap: 18 }}>
        <View style={{ gap: 6 }}>
          <Text variant="hero" size={44} accessibilityRole="header">
            {tb.station.pick}
          </Text>
          <Text variant="lead" size={17} tone="secondary">
            {tb.station.pickDetail}
          </Text>
        </View>
        <StationTiles stations={stations} selected={undefined} onPick={onPick} />
      </View>
    </ScrollView>
  );
}
