import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, G, Rect, Text as SvgText } from 'react-native-svg';

import { landmarkIcon, type TableId } from '@comandes/domain';
import type { Colors } from '@comandes/theme';

import { fontFamily, useTheme } from '@/theme';

import type { VenueMap } from './queries.ts';

/**
 * The venue map, small, with one table marked (MemberDeliver › `.pa-map`): where to take an order. Drawn with
 * react-native-svg from the event's map, fitted into the box; tables by their centre, areas by their top-left corner,
 * landmarks as labelled pills (contract › VenueMap). The marked table is a grape pin with its label, at the same size
 * whatever the map's scale.
 */
export interface VenueMiniMapProps {
  readonly map: VenueMap;
  readonly tableId: TableId;
  readonly accessibilityLabel: string;
  readonly height?: number;
}

const PIN_RADIUS = 13;

/**
 * An element's `x` and `y`, spread onto it: react-native-svg's types mark `x`/`y` as deprecated (they merge in its old
 * translate shortcut), but on `<Rect>` and `<Text>` they're the SVG attributes themselves.
 */
function at(x: number, y: number): { readonly x: number; readonly y: number } {
  return { x, y };
}

function landmarkFill(colors: Colors, icon: string | undefined): string {
  switch (landmarkIcon(icon)) {
    case 'stage':
      return colors.catMix;
    case 'bar':
      return colors.catDrink;
    case 'prizes':
      return colors.catBeer;
    case 'entrance':
      return colors.catFood;
    case 'wc':
      return colors.catCard;
    case 'pin':
      return colors.surface;
  }
}

export function VenueMiniMap({ map, tableId, accessibilityLabel, height = 112 }: VenueMiniMapProps): ReactNode {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const scale = width === 0 ? 1 : Math.min(width / map.width, height / map.height);
  const unit = 1 / scale;
  const marked = map.tables.find((table) => table.id === tableId);
  const labelFont = fontFamily('body', 800);
  return (
    <View
      role="img"
      accessibilityLabel={accessibilityLabel}
      onLayout={(event) => {
        setWidth(event.nativeEvent.layout.width);
      }}
      style={{ height, borderRadius: 16, overflow: 'hidden', backgroundColor: colors.surface2 }}
    >
      {width === 0 ? null : (
        <Svg width={width} height={height} viewBox={`0 0 ${String(map.width)} ${String(map.height)}`} aria-hidden>
          {map.areas.map((area) => (
            <Rect
              key={area.id}
              {...at(area.x, area.y)}
              width={area.width}
              height={area.height}
              rx={10 * unit}
              fill="none"
              stroke={colors.text3}
              strokeWidth={unit}
              strokeDasharray={`${String(3 * unit)} ${String(3 * unit)}`}
            />
          ))}
          {map.landmarks.map((landmark) => {
            const labelWidth = (landmark.label.length * 6.6 + 18) * unit;
            return (
              <G key={landmark.id}>
                <Rect
                  {...at(landmark.x - labelWidth / 2, landmark.y - 11 * unit)}
                  width={labelWidth}
                  height={22 * unit}
                  rx={8 * unit}
                  fill={landmarkFill(colors, landmark.icon)}
                />
                <SvgText
                  {...at(landmark.x, landmark.y + 4 * unit)}
                  textAnchor="middle"
                  fontSize={11 * unit}
                  fontFamily={labelFont}
                  fill={colors.text}
                >
                  {landmark.label}
                </SvgText>
              </G>
            );
          })}
          {map.tables.map((table) =>
            table.id === tableId ? null : table.shape === 'round' ? (
              <Circle
                key={table.id}
                cx={table.x}
                cy={table.y}
                r={Math.max(Math.min(table.width, table.height) / 2, 4 * unit)}
                fill={colors.surface}
                stroke={colors.text3}
                strokeWidth={1.5 * unit}
              />
            ) : (
              <Rect
                key={table.id}
                {...at(table.x - table.width / 2, table.y - table.height / 2)}
                width={table.width}
                height={table.height}
                rx={3 * unit}
                fill={colors.surface}
                stroke={colors.text3}
                strokeWidth={1.5 * unit}
                transform={`rotate(${String(table.rotation)} ${String(table.x)} ${String(table.y)})`}
              />
            ),
          )}
          {marked === undefined ? null : (
            <G>
              <Circle
                cx={marked.x}
                cy={marked.y}
                r={(PIN_RADIUS + 2) * unit}
                fill={colors.primary}
                stroke={colors.primarySoft}
                strokeWidth={4 * unit}
              />
              <SvgText
                {...at(marked.x, marked.y + 4 * unit)}
                textAnchor="middle"
                fontSize={11 * unit}
                fontFamily={labelFont}
                fill={colors.onPrimary}
              >
                {marked.label}
              </SvgText>
            </G>
          )}
        </Svg>
      )}
    </View>
  );
}
