import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { formatEur, type EventId, type TableId } from '@comandes/domain';
import type { Colors } from '@comandes/theme';

import type { Order } from '@/api';
import { VenueMapView, type TableLook } from '@/features/selling/checkout/TablePicker';
import { fade, listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Sheet, Text } from '@/ui';

import { FoundRow, useHeldOrders, useNowNames } from './FoundRow.tsx';
import { useNow } from './hooks.ts';
import { clockTime } from './model.ts';
import { venueMapQuery } from './queries.ts';
import { s } from './strings.ts';
import { emptyTable, tableSummaries, type TableStage, type TableSummary } from './tables.ts';

/**
 * «Taules» (docs/plan-order-finder.md): the venue map with what's at each table, and a table's own sheet. Shown when
 * the list is grouped «Per taula» (Comandes, «Cercar»), and reached from a table group's header or a search for one.
 *
 * Each table shows one state, by colour, and «€» while something's owed: nothing else on the map, so it reads at a
 * glance; times, amounts and orders are in the sheet. Colour is never alone: the legend names each, and screen readers
 * hear the state in words.
 */

/**
 * A state's colours and edge. The edge tells them apart without colour (WCAG 1.4.1), even in greyscale: an empty
 * table is dashed, one waiting to be collected dashed and dark, one being prepared solid, one on its way dotted, a ready one solid dark, a served one white with a
 * faint line.
 */
function stageLook(colors: Colors, stage: TableStage): Pick<TableLook, 'fill' | 'ink' | 'edge'> {
  switch (stage) {
    case 'ready':
      return { fill: colors.okStrong, ink: colors.onOkStrong };
    case 'held':
      return { fill: colors.badBg, ink: colors.badText, edge: { style: 'dashed', color: colors.badText } };
    case 'preparing':
      return { fill: colors.infoBg, ink: colors.infoText, edge: { style: 'solid', color: colors.infoText } };
    case 'taken':
      return { fill: colors.warnBg, ink: colors.warnText, edge: { style: 'dotted', color: colors.warnText } };
    case 'done':
      return { fill: colors.surface, ink: colors.text2, edge: { style: 'solid', color: colors.line } };
    case 'idle':
      return { fill: colors.surface, ink: colors.text, edge: { style: 'dashed', color: colors.text3 } };
  }
}

const LEGEND: readonly TableStage[] = ['held', 'preparing', 'ready', 'taken', 'done', 'idle'];

/** The map with each table's state, and its legend. Tapping a table opens its sheet. */
export function TablesMap({
  eventId,
  orders,
  onTable,
}: {
  readonly eventId: EventId;
  readonly orders: readonly Order[];
  readonly onTable: (tableId: TableId, label: string) => void;
}): ReactNode {
  const { colors } = useTheme();
  const map = useQuery(venueMapQuery(eventId)).data;
  if (map === undefined) return null;
  if (map.tables.length === 0) {
    return <Text variant="sub">{s.tables.noMap}</Text>;
  }
  const summaries = tableSummaries(orders);
  const look = (tableId: TableId, label: string): TableLook => {
    const summary = summaries.get(tableId) ?? emptyTable(tableId);
    const owed = summary.owedCents > 0 ? formatEur(summary.owedCents) : undefined;
    return {
      ...stageLook(colors, summary.stage),
      ...(owed === undefined ? {} : { mark: { text: '€', fill: colors.badBg, ink: colors.badText } }),
      accessibilityLabel: s.tables.aria(label, s.tables.stage[summary.stage], owed),
    };
  };
  const labels = new Map(map.tables.map((table) => [table.id, table.label]));
  return (
    <Animated.View entering={fade.entering} style={{ gap: 8 }}>
      <VenueMapView
        map={map}
        look={look}
        onPick={(tableId) => {
          onTable(tableId, labels.get(tableId) ?? '');
        }}
      />
      <View
        accessibilityLabel={s.tables.legend}
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 14, rowGap: 6 }}
      >
        {LEGEND.map((stage) => {
          const tone = stageLook(colors, stage);
          return (
            <View key={stage} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View
                style={{
                  width: 18,
                  height: 18,
                  borderRadius: 9,
                  backgroundColor: tone.fill,
                  ...(tone.edge === undefined
                    ? {}
                    : { borderWidth: 2, borderStyle: tone.edge.style, borderColor: tone.edge.color }),
                }}
              />
              <Text variant="label">{s.tables.stage[stage]}</Text>
            </View>
          );
        })}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View
            style={{
              minWidth: 18,
              height: 18,
              borderRadius: 9,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.badBg,
            }}
          >
            <Text variant="label" size={11} color={colors.badText}>
              €
            </Text>
          </View>
          <Text variant="label">{s.tables.owes}</Text>
        </View>
      </View>
    </Animated.View>
  );
}

/**
 * A table's sheet, and how to open it: `openTable` from the map, a group's header or a search. `onOpen` opens one of
 * its orders, once the sheet has gone (a sheet is a modal: a screen pushed under it would stay hidden).
 */
export function useTableSheet(
  eventId: EventId,
  onOpen: (order: Order) => void,
): { readonly openTable: (tableId: TableId, label: string) => void; readonly sheet: ReactNode } {
  const [table, setTable] = useState<{ readonly tableId: TableId; readonly label: string } | undefined>();
  return {
    openTable: (tableId, label) => {
      setTable({ tableId, label });
    },
    sheet:
      table === undefined ? null : (
        <TableSheet
          eventId={eventId}
          tableId={table.tableId}
          label={table.label}
          onClose={() => {
            setTable(undefined);
          }}
          onOpen={(order) => {
            setTable(undefined);
            setTimeout(() => {
              onOpen(order);
            }, 260);
          }}
        />
      ),
  };
}

/**
 * «Taula 12»: what's at it now (being prepared, ready, on its way, or still owing) and what it had earlier tonight,
 * newest first, each as in «Cercar» («Lliurada a les 21:14 · Ona»). A row opens the order's detail.
 */
function TableSheet({
  eventId,
  tableId,
  label,
  onClose,
  onOpen,
}: {
  readonly eventId: EventId;
  readonly tableId: TableId;
  readonly label: string;
  readonly onClose: () => void;
  readonly onOpen: (order: Order) => void;
}): ReactNode {
  const { orders } = useHeldOrders(eventId);
  const names = useNowNames(eventId);
  const nowMs = useNow();
  const summary: TableSummary = tableSummaries(orders).get(tableId) ?? emptyTable(tableId);
  const owed = summary.owedCents > 0 ? formatEur(summary.owedCents) : undefined;
  const last = summary.lastPlacedAt === undefined ? undefined : clockTime(summary.lastPlacedAt);
  const section = (title: string, list: readonly Order[], empty: string): ReactNode => (
    <View style={{ gap: 8 }}>
      <Text variant="h" accessibilityRole="header">
        {title}
      </Text>
      {list.length === 0 ? (
        <Text variant="sub">{empty}</Text>
      ) : (
        list.map((order) => (
          <Animated.View key={order.id} entering={listItem.entering}>
            <FoundRow found={{ order, matches: [] }} nowMs={nowMs} names={names} onOpen={onOpen} />
          </Animated.View>
        ))
      )}
    </View>
  );
  const nothing = summary.now.length === 0 && summary.earlier.length === 0;
  return (
    <Sheet open onClose={onClose} title={s.tables.title(label)} snapPoints={[0.6, 0.92]}>
      <View style={{ gap: 16, paddingBottom: 12 }}>
        <Text variant="bodyStrong">{s.tables.summary(summary.now.length, owed, last)}</Text>
        {nothing ? (
          <Text variant="body" tone="secondary">
            {s.tables.none}
          </Text>
        ) : (
          <>
            {section(s.tables.now, summary.now, s.tables.noneNow)}
            {summary.earlier.length === 0 ? null : section(s.tables.earlier, summary.earlier, '')}
          </>
        )}
      </View>
    </Sheet>
  );
}
