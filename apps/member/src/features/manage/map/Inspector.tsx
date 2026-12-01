import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { LANDMARK_ICONS, landmarkIcon, MAX_TABLE_LABEL_LENGTH, type AreaId, type TableShape } from '@comandes/domain';

import { fade } from '@/motion';
import { useTheme } from '@/theme';
import { Button, Chip, Divider, Glyph, IconButton, LandmarkGlyph, Text, TextField, type GlyphName } from '@/ui';

import { InfoBox } from '../components.tsx';
import { m } from '../strings.ts';
import {
  bandFor,
  labelTaken,
  MIN_BAND,
  nextLabel,
  signedRotation,
  sizeIndex,
  TABLE_SIZES,
  type AlignEdge,
  type Draft,
  type ItemRef,
  type TablePatch,
} from './geometry.ts';

export interface InspectorProps {
  readonly draft: Draft;
  readonly selection: readonly ItemRef[];
  readonly onTable: (id: string, patch: TablePatch) => void;
  readonly onLandmark: (id: string, patch: { label?: string; icon?: string }) => void;
  /** Makes a landmark a band of this size, or (`undefined`) a label at its point again. */
  readonly onLandmarkSize: (id: string, size: { width: number; height: number } | undefined) => void;
  readonly onArea: (id: string, patch: { label?: string; width?: number; height?: number }) => void;
  readonly onNudge: (dx: number, dy: number) => void;
  readonly onRotate: (by: number) => void;
  readonly onAlign: (edge: AlignEdge) => void;
  readonly onDistribute: (axis: 'x' | 'y') => void;
  readonly onDuplicate: () => void;
  readonly onRemove: () => void;
  readonly onSelect: (refs: ItemRef[]) => void;
  /** Opens the QR print sheet for one table. */
  readonly onPrint: (tableId: string) => void;
}

/** The right panel in edit mode (MapBuilder.dc.html › Right panel): what's selected, and what can change about it. */
export function Inspector(props: InspectorProps): ReactNode {
  const { draft, selection } = props;
  const only = selection.length === 1 ? selection[0] : undefined;
  const key = selection.map((ref) => ref.id).join(',');
  let content: ReactNode;
  if (selection.length > 1) content = <MultiPanel {...props} />;
  else if (only?.kind === 'table') {
    const table = draft.tables.find((candidate) => candidate.id === only.id);
    content = table === undefined ? null : <TablePanel {...props} tableId={table.id} />;
  } else if (only?.kind === 'landmark') content = <LandmarkPanel {...props} landmarkId={only.id} />;
  else if (only?.kind === 'area') content = <AreaPanel {...props} areaId={only.id} />;
  else content = <NothingPanel {...props} />;
  return (
    <Animated.View key={key} entering={fade.entering} style={{ gap: 14 }}>
      {content}
    </Animated.View>
  );
}

function Heading({
  eyebrow,
  title,
  onClose,
}: {
  readonly eyebrow: string;
  readonly title: string;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text variant="label" tone="secondary" style={{ textTransform: 'uppercase', letterSpacing: 1 }}>
          {eyebrow}
        </Text>
        <Text variant="title" size={34} numberOfLines={2}>
          {title}
        </Text>
      </View>
      <IconButton glyph="close" accessibilityLabel={m.map.deselect} onPress={onClose} />
    </View>
  );
}

function Moves({ onNudge }: { readonly onNudge: (dx: number, dy: number) => void }): ReactNode {
  const arrows: readonly (readonly [GlyphName, string, number, number])[] = [
    ['back', m.map.moveLeft, -10, 0],
    ['chevronUp', m.map.moveUp, 0, -10],
    ['chevronDown', m.map.moveDown, 0, 10],
    ['chevronRight', m.map.moveRight, 10, 0],
  ];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Text variant="h">{m.map.move}</Text>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {arrows.map(([glyph, label, dx, dy]) => (
          <IconButton
            key={label}
            glyph={glyph}
            accessibilityLabel={label}
            onPress={() => {
              onNudge(dx, dy);
            }}
          />
        ))}
      </View>
    </View>
  );
}

function Group({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="h">{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>
    </View>
  );
}

function ShapeIcon({ shape, color }: { readonly shape: TableShape; readonly color: string }): ReactNode {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.4} aria-hidden>
      <Path
        d={
          shape === 'round'
            ? 'M12 5a7 7 0 1 1 0 14a7 7 0 1 1 0-14z'
            : 'M6 8h12a2.5 2.5 0 0 1 2.5 2.5v3A2.5 2.5 0 0 1 18 16H6a2.5 2.5 0 0 1-2.5-2.5v-3A2.5 2.5 0 0 1 6 8z'
        }
      />
    </Svg>
  );
}

function TablePanel({
  draft,
  tableId,
  onTable,
  onNudge,
  onRotate,
  onDuplicate,
  onRemove,
  onSelect,
  onPrint,
}: InspectorProps & { readonly tableId: string }): ReactNode {
  const { colors } = useTheme();
  const table = draft.tables.find((candidate) => candidate.id === tableId);
  const [label, setLabel] = useState<string | null>(null);
  if (table === undefined) return null;
  const value = label ?? table.label;
  const trimmed = value.trim();
  const error =
    label === null
      ? undefined
      : trimmed === ''
        ? m.map.labelEmpty
        : labelTaken(draft.tables, table.id, trimmed)
          ? m.map.labelTaken(trimmed)
          : undefined;
  const size = sizeIndex(table);
  return (
    <>
      <Heading
        eyebrow={m.map.table}
        title={table.label}
        onClose={() => {
          onSelect([]);
        }}
      />
      <TextField
        label={m.map.label}
        value={value}
        maxLength={MAX_TABLE_LABEL_LENGTH}
        autoCorrect={false}
        autoCapitalize="none"
        {...(error === undefined ? { hint: m.map.labelHint } : { error })}
        onChangeText={(text) => {
          setLabel(text);
          const next = text.trim();
          if (next !== '' && !labelTaken(draft.tables, table.id, next)) onTable(table.id, { label: next });
        }}
      />
      <Group title={m.map.shape}>
        {(['round', 'rect'] as const).map((shape) => (
          <Chip
            key={shape}
            variant="soft"
            label={m.map.shapes[shape]}
            selected={table.shape === shape}
            onPress={() => {
              const [width, height] = TABLE_SIZES[shape][size] ?? [50, 50];
              onTable(table.id, { shape, width, height });
            }}
          />
        ))}
        <View style={{ justifyContent: 'center', paddingHorizontal: 4 }}>
          <ShapeIcon shape={table.shape} color={colors.text2} />
        </View>
      </Group>
      <Group title={m.map.size}>
        {m.map.sizes.map((name, index) => (
          <Chip
            key={name}
            variant="soft"
            label={name}
            selected={size === index}
            onPress={() => {
              const [width, height] = TABLE_SIZES[table.shape][index] ?? [50, 50];
              onTable(table.id, { width, height });
            }}
          />
        ))}
      </Group>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="h">{m.map.rotation}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <IconButton
            glyph="rotateLeft"
            accessibilityLabel={m.map.rotateLeft}
            onPress={() => {
              onRotate(-15);
            }}
          />
          <Text variant="amount" size={22} style={{ minWidth: 56, textAlign: 'center' }}>
            {m.map.degrees(signedRotation(table.rotation))}
          </Text>
          <IconButton
            glyph="rotateRight"
            accessibilityLabel={m.map.rotateRight}
            onPress={() => {
              onRotate(15);
            }}
          />
        </View>
      </View>
      <Moves onNudge={onNudge} />
      <Group title={m.map.area}>
        {draft.areas.map((area) => (
          <Chip
            key={area.id}
            variant="soft"
            label={area.label}
            selected={table.areaId === area.id}
            onPress={() => {
              onTable(table.id, { areaId: area.id });
            }}
          />
        ))}
        <Chip
          variant="soft"
          label={m.map.noArea}
          selected={table.areaId === undefined}
          onPress={() => {
            onTable(table.id, { areaId: undefined });
          }}
        />
      </Group>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          label={m.map.duplicate}
          icon="copy"
          variant="soft"
          size="sm"
          onPress={onDuplicate}
          style={{ flex: 1 }}
        />
        <Button label={m.map.remove} icon="trash" variant="danger" size="sm" onPress={onRemove} style={{ flex: 1 }} />
      </View>
      <Button
        label={m.print.printOne}
        icon="qr"
        size="sm"
        onPress={() => {
          onPrint(table.id);
        }}
      />
    </>
  );
}

function LandmarkPanel({
  draft,
  landmarkId,
  onLandmark,
  onLandmarkSize,
  onNudge,
  onRemove,
  onSelect,
}: InspectorProps & { readonly landmarkId: string }): ReactNode {
  const { colors } = useTheme();
  const landmark = draft.landmarks.find((candidate) => candidate.id === landmarkId);
  const [label, setLabel] = useState<string | null>(null);
  if (landmark === undefined) return null;
  const value = label ?? landmark.label;
  const icon = landmarkIcon(landmark.icon);
  const band =
    landmark.width === undefined || landmark.height === undefined
      ? undefined
      : { width: landmark.width, height: landmark.height };
  const resize = (key: 'width' | 'height', by: number): void => {
    if (band === undefined) return;
    onLandmarkSize(landmark.id, { ...band, [key]: Math.max(MIN_BAND, band[key] + by) });
  };
  return (
    <>
      <Heading
        eyebrow={m.map.landmark}
        title={landmark.label}
        onClose={() => {
          onSelect([]);
        }}
      />
      <Text variant="sub">{m.map.landmarkLead}</Text>
      <TextField
        label={m.map.name}
        value={value}
        maxLength={40}
        {...(label !== null && value.trim() === '' ? { error: m.map.nameEmpty } : {})}
        onChangeText={(text) => {
          setLabel(text);
          if (text.trim() !== '') onLandmark(landmark.id, { label: text.trim() });
        }}
      />
      <Group title={m.map.icon}>
        {LANDMARK_ICONS.map((choice) => {
          const selected = choice === icon;
          return (
            <Chip
              key={choice}
              variant="soft"
              selected={selected}
              label={m.map.icons[choice]}
              accessibilityLabel={m.map.iconAria(m.map.icons[choice])}
              onPress={() => {
                onLandmark(landmark.id, { icon: choice });
              }}
              style={{ minWidth: 44 }}
            />
          );
        })}
      </Group>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }} aria-hidden>
        <LandmarkGlyph icon={icon} size={28} color={colors.infoText} opacity={1} />
      </View>
      <Group title={m.map.shape}>
        <Chip
          variant="soft"
          selected={band === undefined}
          label={m.map.landmarkShapes.label}
          onPress={() => {
            if (band !== undefined) onLandmarkSize(landmark.id, undefined);
          }}
        />
        <Chip
          variant="soft"
          selected={band !== undefined}
          label={m.map.landmarkShapes.band}
          onPress={() => {
            if (band === undefined) onLandmarkSize(landmark.id, bandFor(landmark));
          }}
        />
      </Group>
      {band === undefined ? (
        <Text variant="caption">{m.map.landmarkLabelNote}</Text>
      ) : (
        (['width', 'height'] as const).map((key) => {
          const name = key === 'width' ? m.map.width : m.map.height;
          return (
            <View
              key={key}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}
            >
              <Text variant="h">{name}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <IconButton
                  glyph="minus"
                  accessibilityLabel={`${name}: −10`}
                  disabled={band[key] <= MIN_BAND}
                  onPress={() => {
                    resize(key, -10);
                  }}
                />
                <Text variant="amount" size={20} style={{ minWidth: 48, textAlign: 'center' }}>
                  {String(band[key])}
                </Text>
                <IconButton
                  glyph="plus"
                  accessibilityLabel={`${name}: +10`}
                  onPress={() => {
                    resize(key, 10);
                  }}
                />
              </View>
            </View>
          );
        })
      )}
      <Moves onNudge={onNudge} />
      <Button label={m.map.removeLandmark} icon="trash" variant="danger" size="sm" onPress={onRemove} />
    </>
  );
}

function AreaPanel({
  draft,
  areaId,
  onArea,
  onNudge,
  onRemove,
  onSelect,
}: InspectorProps & { readonly areaId: string }): ReactNode {
  const area = draft.areas.find((candidate) => candidate.id === areaId);
  const [label, setLabel] = useState<string | null>(null);
  if (area === undefined) return null;
  const value = label ?? area.label;
  const inside = draft.tables.filter((table) => table.areaId === area.id).length;
  const resize = (key: 'width' | 'height', by: number): void => {
    const limit = key === 'width' ? draft.width - area.x : draft.height - area.y;
    onArea(area.id, { [key]: Math.min(limit, Math.max(40, area[key] + by)) });
  };
  return (
    <>
      <Heading
        eyebrow={m.map.area}
        title={area.label}
        onClose={() => {
          onSelect([]);
        }}
      />
      <Text variant="sub">{m.map.areaInside(inside)}</Text>
      <TextField
        label={m.map.name}
        value={value}
        maxLength={40}
        {...(label !== null && value.trim() === '' ? { error: m.map.nameEmpty } : {})}
        onChangeText={(text) => {
          setLabel(text);
          if (text.trim() !== '') onArea(area.id, { label: text.trim() });
        }}
      />
      {(['width', 'height'] as const).map((key) => (
        <View key={key} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text variant="h">{key === 'width' ? m.map.width : m.map.height}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <IconButton
              glyph="minus"
              accessibilityLabel={`${key === 'width' ? m.map.width : m.map.height}: −20`}
              onPress={() => {
                resize(key, -20);
              }}
            />
            <Text variant="amount" size={20} style={{ minWidth: 48, textAlign: 'center' }}>
              {String(area[key])}
            </Text>
            <IconButton
              glyph="plus"
              accessibilityLabel={`${key === 'width' ? m.map.width : m.map.height}: +20`}
              onPress={() => {
                resize(key, 20);
              }}
            />
          </View>
        </View>
      ))}
      <Moves onNudge={onNudge} />
      <Button label={m.map.removeArea} icon="trash" variant="danger" size="sm" onPress={onRemove} />
      <Text variant="caption">{m.map.areaNote}</Text>
    </>
  );
}

const ALIGN_ROWS: readonly (readonly (readonly [AlignEdge, string])[])[] = [
  [
    ['left', m.map.alignLeft],
    ['centerX', m.map.alignCenterX],
    ['right', m.map.alignRight],
  ],
  [
    ['top', m.map.alignTop],
    ['middle', m.map.alignMiddle],
    ['bottom', m.map.alignBottom],
  ],
];

function MultiPanel({ selection, onAlign, onDistribute, onDuplicate, onRemove, onSelect }: InspectorProps): ReactNode {
  return (
    <>
      <Heading
        eyebrow={m.map.properties}
        title={m.map.selected(selection.length)}
        onClose={() => {
          onSelect([]);
        }}
      />
      <View style={{ gap: 8 }}>
        <Text variant="h">{m.map.align}</Text>
        {ALIGN_ROWS.map((row) => (
          <View key={row.map(([edge]) => edge).join()} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {row.map(([edge, label]) => (
              <Chip
                key={edge}
                variant="soft"
                label={label}
                onPress={() => {
                  onAlign(edge);
                }}
              />
            ))}
          </View>
        ))}
        {selection.length >= 3 ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              variant="soft"
              label={m.map.distributeX}
              onPress={() => {
                onDistribute('x');
              }}
            />
            <Chip
              variant="soft"
              label={m.map.distributeY}
              onPress={() => {
                onDistribute('y');
              }}
            />
          </View>
        ) : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button
          label={m.map.duplicate}
          icon="copy"
          variant="soft"
          size="sm"
          onPress={onDuplicate}
          style={{ flex: 1 }}
        />
        <Button label={m.map.remove} icon="trash" variant="danger" size="sm" onPress={onRemove} style={{ flex: 1 }} />
      </View>
    </>
  );
}

function NothingPanel({ draft, onSelect }: InspectorProps): ReactNode {
  const { colors } = useTheme();
  const rows: (readonly [string, number, AreaId | undefined])[] = [
    ...draft.areas.map(
      (area) => [area.label, draft.tables.filter((table) => table.areaId === area.id).length, area.id] as const,
    ),
    [m.map.noArea, draft.tables.filter((table) => table.areaId === undefined).length, undefined],
  ];
  return (
    <>
      <Text variant="title" size={28}>
        {m.map.properties}
      </Text>
      <Text variant="sub" size={14}>
        {m.map.propertiesLead}
      </Text>
      <InfoBox title={m.map.canvas}>
        <View>
          {rows.map(([label, count], index) => (
            <View key={label}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9 }}>
                <Text variant="bodyStrong">{label}</Text>
                <Text variant="bodyStrong">{m.map.areaCount(count)}</Text>
              </View>
              {index < rows.length - 1 ? <Divider /> : null}
            </View>
          ))}
        </View>
      </InfoBox>
      <Text variant="sub">{m.map.nextLabel(nextLabel(draft.tables))}</Text>
      <View style={{ gap: 8 }}>
        <Text variant="h">{m.map.tables.charAt(0).toUpperCase() + m.map.tables.slice(1)}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {draft.tables.map((table) => (
            <Chip
              key={table.id}
              variant="soft"
              label={table.label}
              accessibilityLabel={m.map.tableAria(
                table.label,
                draft.areas.find((area) => area.id === table.areaId)?.label,
              )}
              onPress={() => {
                onSelect([{ kind: 'table', id: table.id }]);
              }}
            />
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Glyph name="info" color={colors.text3} size={18} />
        <Text variant="caption" style={{ flex: 1 }}>
          {m.map.hintEditMouse}
        </Text>
      </View>
    </>
  );
}
