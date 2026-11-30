import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Share, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { tableLink } from '@comandes/domain';
import { boxShadow, light } from '@comandes/theme';

import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { fontFamily } from '@/theme';
import { BackChip, Banner, Button, Chip, EmptyState, Screen, Skeleton, Text } from '@/ui';

import { NotAllowed } from '../components.tsx';
import { eventSettingsQuery, venueMapQuery } from '../data/queries.ts';
import type { VenueTable } from '../data/types.ts';
import { useManagerAccess } from '../guard.tsx';
import { m } from '../strings.ts';

/**
 * «Imprimir QR de taules»: an A4 sheet of cards, one per table, each with its label, a QR of the table's link and
 * «Escaneja per demanar». On the web it prints with a print stylesheet and `window.print()`; native builds share the
 * links (printing there needs expo-print, not installed yet).
 *
 * The link is the event's `tableLinkTemplate` (the customer app's table page unless an admin set another) through the
 * domain's `tableLink()`.
 */
export function PrintTablesScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const access = useManagerAccess();
  const params = useLocalSearchParams<{ table?: string }>();
  const map = useQuery(venueMapQuery(eventId));
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const [only, setOnly] = useState<string | undefined>(params.table);
  usePrintStylesheet();

  const tables = [...(map.data?.tables ?? [])].sort((a, b) => a.label.localeCompare(b.label, 'ca', { numeric: true }));
  const shown = only === undefined ? tables : tables.filter((table) => table.id === only);
  const link = (table: VenueTable): string =>
    event === undefined ? '' : tableLink(event.tableLinkTemplate, { tableId: table.id, eventSlug: event.slug });

  const print = async (): Promise<void> => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      printSheet();
      return;
    }
    await Share.share({ message: shown.map((table) => m.print.link(table.label, link(table))).join('\n') });
  };

  return (
    <Screen title={m.print.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      <BackChip
        label={m.map.title}
        onPress={() => {
          if (router.canGoBack()) router.back();
          else router.replace({ pathname: '/[eventId]/manage/map', params: { eventId } });
        }}
      />
      {!access.allowed ? (
        <NotAllowed />
      ) : map.data === undefined || event === undefined ? (
        <Skeleton height={320} radius={26} />
      ) : tables.length === 0 ? (
        <EmptyState title={m.print.empty} />
      ) : (
        <>
          <Text variant="sub" size={14}>
            {m.print.lead}
          </Text>
          {Platform.OS === 'web' ? null : <Banner tone="info" glyph="info" title={m.print.nativeHint} />}
          <Text variant="h">{m.print.pick}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Chip
              label={`${m.print.all} · ${m.print.count(tables.length)}`}
              selected={only === undefined}
              onPress={() => {
                setOnly(undefined);
              }}
            />
            {tables.map((table) => (
              <Chip
                key={table.id}
                variant="soft"
                label={table.label}
                selected={only === table.id}
                onPress={() => {
                  setOnly(table.id);
                }}
              />
            ))}
          </View>
          <Button
            label={Platform.OS === 'web' ? m.print.printAll(shown.length) : m.print.share}
            icon={Platform.OS === 'web' ? 'download' : 'external'}
            variant="primary"
            onPress={() => {
              void print();
            }}
          />
          <View nativeID={SHEET_ID} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {shown.map((table, index) => (
              <TableCard key={table.id} table={table} url={link(table)} eventName={event.name} index={index} />
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

const SHEET_ID = 'w9-print-sheet';

/** The category pastels, in turn: printed cards always use the light theme (paper is white). */
const PAPER = light.colors;
const TONES = [PAPER.catDrink, PAPER.catBeer, PAPER.catMix, PAPER.catFood, PAPER.catCard] as const;

/** One table's card: pastel, a tilted sticker label, the QR on a white die-cut rim, and what to do with it. */
function TableCard({
  table,
  url,
  eventName,
  index,
}: {
  readonly table: VenueTable;
  readonly url: string;
  readonly eventName: string;
  readonly index: number;
}): ReactNode {
  return (
    <View
      nativeID={`w9-card-${table.id}`}
      accessible
      accessibilityLabel={m.print.qr(table.label)}
      style={{
        width: 224,
        alignItems: 'center',
        gap: 10,
        paddingTop: 16,
        paddingBottom: 14,
        paddingHorizontal: 14,
        borderRadius: 26,
        backgroundColor: TONES[index % TONES.length],
      }}
    >
      <View
        style={{
          paddingHorizontal: 18,
          paddingVertical: 4,
          borderRadius: 999,
          backgroundColor: PAPER.tagBg,
          boxShadow: boxShadow(light.shadows.small),
          transform: [{ rotate: `${String(index % 2 === 0 ? -3 : 2)}deg` }],
        }}
      >
        <Text color={PAPER.text} style={{ fontFamily: fontFamily('display', 800), fontSize: 40, lineHeight: 46 }}>
          {table.label}
        </Text>
      </View>
      <View
        style={{
          padding: 10,
          borderRadius: 22,
          backgroundColor: PAPER.surface,
          boxShadow: boxShadow(light.shadows.sticker),
        }}
      >
        <QRCode value={url === '' ? ' ' : url} size={150} color={PAPER.text} backgroundColor={PAPER.surface} ecl="M" />
      </View>
      <Text color={PAPER.text} align="center" style={{ fontFamily: fontFamily('display', 700), fontSize: 18 }}>
        {m.print.scan}
      </Text>
      <Text color={PAPER.text2} align="center" style={{ fontFamily: fontFamily('body', 700), fontSize: 12 }}>
        {eventName}
      </Text>
    </View>
  );
}

const PRINT_ROOT_ID = 'w9-print-root';

/**
 * Prints the sheet on the web: a copy of it goes into a container straight under `<body>` (the screen's scroll views
 * would cut it), the print stylesheet shows only that container, and the copy goes once the dialog closes.
 */
function printSheet(): void {
  const sheet = document.getElementById(SHEET_ID);
  if (sheet === null) return;
  document.getElementById(PRINT_ROOT_ID)?.remove();
  const root = document.createElement('div');
  root.id = PRINT_ROOT_ID;
  root.append(sheet.cloneNode(true));
  document.body.append(root);
  window.addEventListener(
    'afterprint',
    () => {
      root.remove();
    },
    { once: true },
  );
  window.print();
}

/** The print stylesheet, on the web: only the copied sheet prints, on A4, and no card is split across two pages. */
function usePrintStylesheet(): void {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const style = document.createElement('style');
    style.textContent = [
      '@page { size: A4; margin: 10mm; }',
      `@media screen { #${PRINT_ROOT_ID} { display: none; } }`,
      '@media print {',
      `  body > *:not(#${PRINT_ROOT_ID}) { display: none !important; }`,
      `  html, body { background: ${PAPER.surface} !important; height: auto !important; overflow: visible !important; }`,
      `  #${PRINT_ROOT_ID} [id="${SHEET_ID}"] { width: 100% !important; gap: 6mm !important; }`,
      '  [id^="w9-card-"] { break-inside: avoid; page-break-inside: avoid; box-shadow: none !important; }',
      '  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }',
      '}',
    ].join('\n');
    document.head.append(style);
    return () => {
      style.remove();
    };
  }, []);
}
