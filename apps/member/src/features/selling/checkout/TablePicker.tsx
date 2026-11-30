import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import type { EventId, TableId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useTheme } from '@/theme';
import { Button, Chip, PressableScale, SearchField, Sheet, Text, TextField } from '@/ui';

import { sellingTablesQuery, venueMapQuery, type VenueMap } from '../data/queries.ts';
import { normalize } from '../menu/menu-view.ts';
import { s } from '../strings.ts';
import { MAX_PLACE, type Destination } from './checkout.ts';

export interface TablePickerProps {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly value: Destination | undefined;
  readonly onPick: (destination: Destination) => void;
}

/**
 * «A taula» (screens.md › Checkout): the venue map to tap a table on, a search by label, every table as a chip, and
 * «Un altre lloc» for a place in words. Tables are at least 44 pt on the map: it scrolls rather than shrinking them.
 */
export function TablePicker({ eventId, open, onClose, value, onPick }: TablePickerProps): ReactNode {
  const tables = useQuery(sellingTablesQuery(eventId)).data;
  const map = useQuery(venueMapQuery(eventId)).data;
  const [query, setQuery] = useState('');
  const [placeMode, setPlaceMode] = useState(value?.kind === 'place');
  const [place, setPlace] = useState(value?.kind === 'place' ? value.place : '');
  const areaName = new Map((tables?.areas ?? []).map((area) => [area.id, area.label]));
  const words = normalize(query);
  const list = (tables?.tables ?? []).filter((table) => words === '' || normalize(table.label).includes(words));
  const selected = value?.kind === 'table' ? value.tableId : undefined;

  const pick = (tableId: TableId): void => {
    const table =
      tables?.tables.find((candidate) => candidate.id === tableId) ??
      map?.tables.find((candidate) => candidate.id === tableId);
    if (table === undefined) return;
    const area = table.areaId === undefined ? undefined : areaName.get(table.areaId);
    onPick({ kind: 'table', tableId: table.id, label: table.label, ...(area === undefined ? {} : { area }) });
  };

  return (
    <Sheet open={open} onClose={onClose} title={s.table.title} snapPoints={[0.9]}>
      {placeMode ? (
        <View style={{ gap: 12 }}>
          <TextField
            label={s.table.placeTitle}
            placeholder={s.table.placePlaceholder}
            value={place}
            onChangeText={setPlace}
            maxLength={MAX_PLACE}
            autoFocus
            returnKeyType="done"
          />
          <Button
            label={s.table.usePlace}
            variant="primary"
            disabled={place.trim() === ''}
            onPress={() => {
              onPick({ kind: 'place', place: place.trim() });
            }}
          />
          <Button
            label={s.table.title}
            variant="soft"
            onPress={() => {
              setPlaceMode(false);
            }}
          />
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder={s.table.search} />
          {words === '' && map !== undefined && map.tables.length > 0 ? (
            <VenueMapView map={map} selected={selected} onPick={pick} />
          ) : words === '' && map === undefined ? (
            <Text variant="sub">{s.table.noMap}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {list.map((table) => {
              const area = table.areaId === undefined ? undefined : areaName.get(table.areaId);
              return (
                <Chip
                  key={table.id}
                  label={table.label}
                  variant="soft"
                  selected={table.id === selected}
                  accessibilityLabel={s.table.tableA11y(table.label, area)}
                  onPress={() => {
                    pick(table.id);
                  }}
                />
              );
            })}
            {list.length === 0 && words !== '' ? <Text variant="sub">{s.table.none}</Text> : null}
          </View>
          <Button
            label={s.table.otherPlace}
            icon="pin"
            onPress={() => {
              setPlaceMode(true);
            }}
          />
        </View>
      )}
    </Sheet>
  );
}

const MIN_TABLE = 44;

/** The venue map, read-only: areas as tinted panels, landmarks as labels, tables to tap (centred on their x, y). */
export function VenueMapView({
  map,
  selected,
  onPick,
  highlight,
}: {
  readonly map: VenueMap;
  readonly selected?: TableId | undefined;
  readonly onPick?: (tableId: TableId) => void;
  readonly highlight?: TableId;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const window = useWindowDimensions();
  const available = Math.min(window.width, 640) - 36;
  const smallest = Math.min(
    ...map.tables.map((table) => Math.min(table.width, table.height)),
    Number.POSITIVE_INFINITY,
  );
  const scale = Math.max(available / map.width, Number.isFinite(smallest) ? MIN_TABLE / smallest : 0);
  const width = map.width * scale;
  const height = map.height * scale;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      role="group"
      accessibilityLabel={s.table.map}
    >
      <View style={{ width, height, borderRadius: 22, backgroundColor: colors.surface2 }}>
        {map.areas.map((area) => (
          <View
            key={area.id}
            style={{
              position: 'absolute',
              left: area.x * scale,
              top: area.y * scale,
              width: area.width * scale,
              height: area.height * scale,
              borderRadius: 18,
              borderWidth: 2,
              borderStyle: 'dashed',
              borderColor: colors.line,
              padding: 8,
            }}
          >
            <Text variant="label">{area.label}</Text>
          </View>
        ))}
        {map.landmarks.map((landmark) => (
          <View
            key={landmark.id}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: landmark.x * scale,
              top: landmark.y * scale,
              transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: 999,
              backgroundColor: colors.surface,
              boxShadow: boxShadow(theme.shadows.small),
            }}
          >
            <Text variant="label" size={12} color={colors.text}>
              {landmark.label}
            </Text>
          </View>
        ))}
        {map.tables.map((table) => {
          const picked = table.id === selected || table.id === highlight;
          const w = table.width * scale;
          const h = table.height * scale;
          // The table is drawn at the map's scale, but its target is never under 44 pt.
          const targetW = Math.max(w, theme.sizes.touchTarget);
          const targetH = Math.max(h, theme.sizes.touchTarget);
          return (
            <View
              key={table.id}
              style={{
                position: 'absolute',
                left: table.x * scale - targetW / 2,
                top: table.y * scale - targetH / 2,
                width: targetW,
                height: targetH,
                transform: [{ rotate: `${String(table.rotation)}deg` }],
              }}
            >
              <PressableScale
                containerStyle={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
                disabled={onPick === undefined}
                accessibilityRole="button"
                accessibilityLabel={s.table.tableA11y(table.label, undefined)}
                accessibilityState={{ selected: picked }}
                onPress={() => {
                  onPick?.(table.id);
                }}
                style={{
                  width: w,
                  height: h,
                  borderRadius: table.shape === 'round' ? Math.max(w, h) / 2 : 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: picked ? colors.primary : colors.catBeer,
                  boxShadow: boxShadow(theme.shadows.small),
                }}
              >
                <Text variant="name" size={15} color={picked ? colors.onPrimary : colors.text} numberOfLines={1}>
                  {table.label}
                </Text>
              </PressableScale>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}
