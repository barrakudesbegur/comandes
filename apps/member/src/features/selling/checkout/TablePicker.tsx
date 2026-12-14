import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';

import { landmarkIcon, type EventId, type TableId } from '@comandes/domain';
import { boxShadow } from '@comandes/theme';

import { useTheme } from '@/theme';
import {
  Button,
  Chip,
  LandmarkGlyph,
  landmarkLayout,
  PressableScale,
  SearchField,
  Sheet,
  Text,
  TextField,
  type LandmarkMetrics,
} from '@/ui';

import { sellingTablesQuery, venueMapQuery, type VenueMap } from '../data/queries.ts';
import { normalize } from '../menu/menu-view.ts';
import { s } from '../strings.ts';
import { MAX_PLACE, type Destination } from './checkout.ts';
import { areaLabelSpot, fitMap, tableFootprint } from './map-layout.ts';

export interface TablePickerProps {
  readonly eventId: EventId;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly value: Destination | undefined;
  readonly onPick: (destination: Destination) => void;
  /** The sheet's title: «Triar taula» by default; «On serà?» for a pickup, «On és?» to bring one (ADR 0014). */
  readonly title?: string;
}

/**
 * «A taula» (screens.md › Checkout): the venue map to tap a table on, a search by label, every table as a chip, and
 * «Un altre lloc» for a place in words. Tables are at least 44 pt on the map: it scrolls rather than shrinking them.
 */
export function TablePicker({
  eventId,
  open,
  onClose,
  value,
  onPick,
  title = s.table.title,
}: TablePickerProps): ReactNode {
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
    <Sheet open={open} onClose={onClose} title={title} snapPoints={[0.9]}>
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

/** A landmark's label and icons, in points whatever the map's scale. */
const LANDMARK: LandmarkMetrics = { fontSize: 12, height: 26, iconSize: 14, gap: 6, padding: 10 };

/**
 * How a table looks on a map that shows what's at each table (the orders feature's «Taules»): its fill and ink, a
 * short mark in its corner («€»), and what screen readers hear for it.
 */
export interface TableLook {
  readonly fill: string;
  readonly ink: string;
  /** A border that tells states apart without colour (WCAG 1.4.1): dashed, dotted or solid. */
  readonly edge?: { readonly style: 'solid' | 'dashed' | 'dotted'; readonly color: string };
  readonly mark?: { readonly text: string; readonly fill: string; readonly ink: string };
  readonly accessibilityLabel: string;
}

/**
 * The venue map, read-only: areas as tinted panels, landmarks as labels (or bands, with a size) with their icon at
 * both ends, tables to tap (centred on their x, y). `look` paints each table by what's at it; the picker leaves it out.
 */
export function VenueMapView({
  map,
  selected,
  onPick,
  highlight,
  look,
}: {
  readonly map: VenueMap;
  readonly selected?: TableId | undefined;
  readonly onPick?: (tableId: TableId) => void;
  readonly highlight?: TableId;
  readonly look?: (tableId: TableId, label: string) => TableLook;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const window = useWindowDimensions();
  // The box's own width once it's laid out; the window's until then, so the first frame is already close.
  const [measured, setMeasured] = useState<number | undefined>();
  const available = measured ?? Math.min(window.width, 640) - 36;
  const smallest = Math.min(
    ...map.tables.map((table) => Math.min(table.width, table.height)),
    Number.POSITIVE_INFINITY,
  );
  const { scale, width, height, scrolls } = fitMap({
    mapWidth: map.width,
    mapHeight: map.height,
    smallestTable: smallest,
    available,
    maxHeight: window.height * 0.6,
  });
  const footprints = map.tables.map(tableFootprint);
  return (
    <View
      style={{ gap: 6 }}
      onLayout={(event) => {
        setMeasured(event.nativeEvent.layout.width);
      }}
    >
      <ScrollView
        horizontal
        scrollEnabled={scrolls}
        showsHorizontalScrollIndicator={scrolls}
        style={{ flexGrow: 0 }}
        contentContainerStyle={scrolls ? undefined : { flexGrow: 1, justifyContent: 'center' }}
        role="group"
        accessibilityLabel={s.table.map}
      >
        <View style={{ width, height, borderRadius: 22, backgroundColor: colors.surface2 }}>
          {map.areas.map((area) => (
            <View
              key={area.id}
              pointerEvents="none"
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
              }}
            />
          ))}
          {map.areas.map((area) => {
            // Its name goes where no table is (map-layout.ts): a corner, or just above it; nowhere, if all are taken.
            const label = { width: (area.label.length * 7 + 14) / scale, height: 20 / scale };
            const spot = areaLabelSpot({ area, label, tables: footprints, map, margin: 4 / scale });
            return spot === undefined ? null : (
              <Text
                key={area.id}
                variant="label"
                numberOfLines={1}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: spot.x * scale,
                  top: spot.y * scale,
                  maxWidth: label.width * scale,
                }}
              >
                {area.label}
              </Text>
            );
          })}
          {map.landmarks.map((landmark) => {
            const icon = landmarkIcon(landmark.icon);
            const layout = landmarkLayout(
              {
                label: landmark.label,
                x: landmark.x * scale,
                y: landmark.y * scale,
                ...(landmark.width === undefined || landmark.height === undefined
                  ? {}
                  : { width: landmark.width * scale, height: landmark.height * scale }),
              },
              LANDMARK,
            );
            // A label sizes itself around its words; a band is its size, with the icons at its ends when they fit.
            const icons = layout.icons.length > 0;
            return (
              <View
                key={landmark.id}
                pointerEvents="none"
                style={[
                  {
                    position: 'absolute',
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: icons ? 'space-between' : 'center',
                    gap: LANDMARK.gap,
                    paddingHorizontal: LANDMARK.padding,
                    borderRadius: layout.radius,
                    backgroundColor: colors.surface,
                    boxShadow: boxShadow(theme.shadows.small),
                  },
                  layout.kind === 'band'
                    ? { left: layout.box.x, top: layout.box.y, width: layout.box.width, height: layout.box.height }
                    : {
                        left: landmark.x * scale,
                        top: landmark.y * scale,
                        minHeight: LANDMARK.height,
                        transform: [{ translateX: '-50%' }, { translateY: '-50%' }],
                      },
                ]}
              >
                {icons ? <LandmarkGlyph icon={icon} size={LANDMARK.iconSize} color={colors.text} /> : null}
                <Text
                  variant="label"
                  size={LANDMARK.fontSize}
                  color={colors.text}
                  numberOfLines={1}
                  style={{ flexShrink: 1, textAlign: 'center' }}
                >
                  {landmark.label}
                </Text>
                {icons ? <LandmarkGlyph icon={icon} size={LANDMARK.iconSize} color={colors.text} /> : null}
              </View>
            );
          })}
          {map.tables.map((table) => {
            const picked = table.id === selected || table.id === highlight;
            const painted = look?.(table.id, table.label);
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
                  accessibilityLabel={painted?.accessibilityLabel ?? s.table.tableA11y(table.label, undefined)}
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
                    backgroundColor: picked ? colors.primary : (painted?.fill ?? colors.catBeer),
                    boxShadow: boxShadow(theme.shadows.small),
                    ...(painted?.edge === undefined
                      ? {}
                      : { borderWidth: 2, borderStyle: painted.edge.style, borderColor: painted.edge.color }),
                  }}
                >
                  <Text
                    variant="name"
                    size={15}
                    color={picked ? colors.onPrimary : (painted?.ink ?? colors.text)}
                    numberOfLines={1}
                  >
                    {table.label}
                  </Text>
                  {painted?.mark === undefined ? null : (
                    <View
                      aria-hidden
                      // Inside the table's corner: long tables touch end to end, so outside it'd sit on the next one.
                      style={{
                        position: 'absolute',
                        top: 3,
                        right: 3,
                        minWidth: 18,
                        height: 18,
                        paddingHorizontal: 3,
                        borderRadius: 9,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: painted.mark.fill,
                      }}
                    >
                      <Text variant="label" size={11} color={painted.mark.ink}>
                        {painted.mark.text}
                      </Text>
                    </View>
                  )}
                </PressableScale>
              </View>
            );
          })}
        </View>
      </ScrollView>
      {scrolls ? (
        <Text variant="sub" align="center">
          {s.table.scrollHint}
        </Text>
      ) : null}
    </View>
  );
}
