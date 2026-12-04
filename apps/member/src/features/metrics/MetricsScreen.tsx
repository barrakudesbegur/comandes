import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur } from '@comandes/domain';

import { errorMessage, toApiError, useOnline, type MenuEntry } from '@/api';
import { ManagerNav } from '@/features/manage/components';
import { menuEntriesQuery, metricsQuery } from '@/features/manage/data/queries';
import type { Metrics } from '@/features/manage/data/types';
import { useManagerAccess } from '@/features/manage/guard';
import { fade } from '@/motion';
import { useCurrentEvent, useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import {
  Banner,
  Button,
  Card,
  entrySticker,
  Glyph,
  readAs,
  Screen,
  SegmentedControl,
  SkeletonCard,
  Sticker,
  SwitchRow,
  Text,
} from '@/ui';

import { BarList, CollaboratorRow, Figure, SplitBar, SummaryLine } from './charts.tsx';
import {
  clockTime,
  collaboratorFigures,
  formatDuration,
  largestFirst,
  methodKey,
  methodLabel,
  percentLabel,
  shares,
} from './format.ts';
import { ReportLinks } from './links.tsx';
import { ReportView } from './ReportView.tsx';
import { ms } from './strings.ts';

type Tab = 'live' | 'report';

/**
 * Metrics (screens.md › Metrics, Metrics.dc.html): live figures during the event, for every member; the money only
 * for managers and admins (the API leaves `income` out for the rest). After the event, managers get the full report,
 * and the links to the Google Sheet and the CSV.
 */
export function MetricsScreen(): ReactNode {
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const event = useCurrentEvent();
  const access = useManagerAccess();
  const [tab, setTab] = useState<Tab | undefined>(undefined);
  const shown: Tab = access.allowed ? (tab ?? (event.status === 'closed' ? 'report' : 'live')) : 'live';
  return (
    <MetricsFrame
      eventId={eventId}
      eyebrow={eyebrow}
      manager={access.allowed}
      toolbar={
        access.allowed ? (
          <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
            <SegmentedControl
              accessibilityLabel={ms.tabsLabel}
              value={shown}
              onChange={setTab}
              segments={[
                { value: 'live', label: ms.tabs.live },
                { value: 'report', label: ms.tabs.report },
              ]}
            />
          </View>
        ) : undefined
      }
    >
      {shown === 'live' ? <Live manager={access.allowed} /> : <ReportView eventId={eventId} />}
      {access.allowed ? <ReportLinks eventId={eventId} /> : null}
    </MetricsFrame>
  );
}

function MetricsFrame({
  eventId,
  eyebrow,
  manager,
  toolbar,
  children,
}: {
  readonly eventId: ReturnType<typeof useEventId>;
  readonly eyebrow: string | undefined;
  readonly manager: boolean;
  readonly toolbar: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Screen
      title={ms.title}
      {...(eyebrow === undefined ? {} : { eyebrow })}
      back={{ fallback: { href: { pathname: '/[eventId]/profile', params: { eventId } }, label: t.titles.profile } }}
      toolbar={
        <>
          {manager ? <ManagerNav eventId={eventId} /> : null}
          {toolbar}
        </>
      }
    >
      {children}
    </Screen>
  );
}

function Live({ manager }: { readonly manager: boolean }): ReactNode {
  const eventId = useEventId();
  const online = useOnline();
  const query = useQuery(metricsQuery(eventId));
  const entries = useQuery(menuEntriesQuery(eventId)).data;
  const [asMember, setAsMember] = useState(false);
  const metrics = query.data;
  if (metrics === undefined) {
    if (query.isError) {
      return (
        <Banner
          tone="bad"
          glyph="warning"
          title={ms.failed}
          detail={errorMessage(toApiError(query.error))}
          action={<Button label={ms.retry} size="sm" variant="plain" onPress={() => void query.refetch()} />}
        />
      );
    }
    return (
      <View style={{ gap: 14 }}>
        <SkeletonCard lines={4} />
        <SkeletonCard lines={2} />
        <SkeletonCard lines={5} />
      </View>
    );
  }
  const income = manager && !asMember ? metrics.income : undefined;
  return (
    <Animated.View entering={fade.entering} style={{ gap: 14 }}>
      <LiveLine at={metrics.at} stale={!online || query.isError} />
      {manager && metrics.income !== undefined ? (
        <SwitchRow
          label={ms.asMember}
          hint={asMember ? ms.asMemberOn : ms.asMemberOff}
          value={asMember}
          onChange={setAsMember}
          showWord
        />
      ) : null}
      {income === undefined ? null : <Income income={income} />}
      <Orders metrics={metrics} />
      <TopEntries metrics={metrics} entries={entries} />
      {metrics.giveAways === undefined ? null : (
        <GiveAways giveAways={metrics.giveAways} withMoney={income !== undefined} />
      )}
      <LimitedStock metrics={metrics} entries={entries} />
      <Channels metrics={metrics} />
    </Animated.View>
  );
}

function LiveLine({ at, stale }: { readonly at: string; readonly stale: boolean }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 2 }}
      accessibilityLiveRegion="polite"
    >
      <View
        aria-hidden
        style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: stale ? colors.text3 : colors.okStrong }}
      />
      <Text variant="label" size={14}>
        {stale ? ms.stale(clockTime(at)) : ms.live(clockTime(at))}
      </Text>
    </View>
  );
}

function Income({ income }: { readonly income: NonNullable<Metrics['income']> }): ReactNode {
  const { colors } = useTheme();
  const methods = largestFirst(income.byMethod, (row) => row.amountCents);
  const percents = shares(methods.map((row) => row.amountCents));
  const collected = cents(income.totalCents + income.refundsCents);
  return (
    <Card padding={16} style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <View style={{ gap: 6, flexShrink: 1 }}>
          <Text variant="h" size={18} accessibilityRole="header">
            {ms.income}
          </Text>
          <Text variant="amount" size={44} numberOfLines={1} adjustsFontSizeToFit>
            {formatEur(income.totalCents)}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 5,
            paddingHorizontal: 11,
            paddingVertical: 5,
            borderRadius: 999,
            backgroundColor: colors.infoBg,
          }}
        >
          <Glyph name="lock" color={colors.infoText} size={13} />
          <Text variant="label" size={12} color={colors.infoText}>
            {ms.managersOnly}
          </Text>
        </View>
      </View>
      <View style={{ gap: 10 }}>
        <Text variant="h" size={15}>
          {ms.byMethod}
        </Text>
        {methods.length === 0 ? (
          <Text variant="sub">{ms.noIncome}</Text>
        ) : (
          <BarList
            rows={methods.map((row, index) => ({
              key: methodKey(row),
              label: methodLabel(row.method, row.provider),
              value: row.amountCents,
              valueLabel: formatEur(row.amountCents),
              aside: percentLabel(percents[index] ?? 0),
            }))}
          />
        )}
      </View>
      <View style={{ gap: 6, paddingTop: 10, borderTopWidth: 2, borderColor: colors.line, borderStyle: 'dashed' }}>
        <Text variant="label">{ms.recon}</Text>
        <SummaryLine label={ms.collected} value={formatEur(collected)} />
        <SummaryLine label={ms.refunded} value={formatEur(cents(0 - income.refundsCents))} />
        <SummaryLine label={ms.total} value={formatEur(income.totalCents)} strong />
        {income.giveAwayCents > 0 ? <SummaryLine label={ms.giveAways} value={formatEur(income.giveAwayCents)} /> : null}
      </View>
    </Card>
  );
}

function Orders({ metrics }: { readonly metrics: Metrics }): ReactNode {
  const average = metrics.orders.averagePlacedToReadySeconds;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Card padding={14} style={{ flex: 1 }}>
          <Figure label={ms.waiting} value={String(metrics.orders.waiting)} hint={ms.waitingHint} />
        </Card>
        <Card padding={14} style={{ flex: 1 }}>
          <Figure
            label={ms.averageTime}
            value={average === undefined ? ms.noTime : formatDuration(average)}
            hint={ms.averageHint}
          />
        </Card>
      </View>
      <Card padding={14} style={{ flexDirection: 'row', justifyContent: 'space-around', gap: 10 }}>
        <Figure label={ms.ready} value={String(metrics.orders.ready)} size={26} />
        <Figure label={ms.handedOver} value={String(metrics.orders.handedOver)} size={26} />
        <Figure label={ms.cancelled} value={String(metrics.orders.cancelled)} size={26} />
      </Card>
    </View>
  );
}

/** The entry a figure is about: by id, or by name (an entry taken off the menu and added again). */
function entryOf(entries: readonly MenuEntry[] | undefined, id: string, name: string): MenuEntry | undefined {
  return entries?.find((candidate) => candidate.id === id) ?? entries?.find((candidate) => candidate.name === name);
}

function stickerFor(entries: readonly MenuEntry[] | undefined, id: string, name: string): ReactNode {
  const entry = entryOf(entries, id, name);
  return <Sticker source={entry === undefined ? undefined : entrySticker(entry)} size={40} />;
}

function TopEntries({
  metrics,
  entries,
}: {
  readonly metrics: Metrics;
  readonly entries: readonly MenuEntry[] | undefined;
}): ReactNode {
  const top = metrics.topEntries.slice(0, 5);
  return (
    <Card padding={16} style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <Text variant="h" size={18} accessibilityRole="header">
          {ms.top}
        </Text>
        <Text variant="sub">· {ms.units}</Text>
      </View>
      {top.length === 0 ? (
        <Text variant="sub">{ms.noSales}</Text>
      ) : (
        <BarList
          gap={14}
          rows={top.map((row) => ({
            key: row.menuEntryId,
            label: row.name,
            value: row.quantity,
            valueLabel: String(row.quantity),
            leading: stickerFor(entries, row.menuEntryId, row.name),
          }))}
        />
      )}
    </Card>
  );
}

/**
 * Give-aways, by who they went to («A qui?») and by collaborator: units for everyone, their value at menu price for
 * managers (the API leaves it out for the rest, and «Veure com a membre» hides it).
 */
function GiveAways({
  giveAways,
  withMoney,
}: {
  readonly giveAways: NonNullable<Metrics['giveAways']>;
  readonly withMoney: boolean;
}): ReactNode {
  const { colors } = useTheme();
  const collaborators = collaboratorFigures(giveAways.byCollaborator, withMoney);
  return (
    <Card padding={16} style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        <Text variant="h" size={18} accessibilityRole="header">
          {ms.giveAwaysTitle}
        </Text>
        <Text variant="sub">· {ms.giveAwaysToWhom}</Text>
      </View>
      {giveAways.byReason.length === 0 ? (
        <Text variant="sub">{ms.noGiveAways}</Text>
      ) : (
        <BarList
          rows={giveAways.byReason.map((row) => ({
            key: row.reason,
            label: ms.report.giveAwayReasons[row.reason],
            value: row.quantity,
            valueLabel: String(row.quantity),
            ...(withMoney && row.valueCents !== undefined ? { aside: formatEur(row.valueCents) } : {}),
          }))}
        />
      )}
      {collaborators.length === 0 ? null : (
        <View style={{ gap: 4, paddingTop: 10, borderTopWidth: 2, borderColor: colors.line, borderStyle: 'dashed' }}>
          <Text variant="label">{ms.byCollaborator}</Text>
          {collaborators.map((figure) => (
            <CollaboratorRow key={figure.key} figure={figure} />
          ))}
        </View>
      )}
    </Card>
  );
}

function LimitedStock({
  metrics,
  entries,
}: {
  readonly metrics: Metrics;
  readonly entries: readonly MenuEntry[] | undefined;
}): ReactNode {
  return (
    <Card padding={16} style={{ gap: 10 }}>
      <Text variant="h" size={18} accessibilityRole="header">
        {ms.stock}
      </Text>
      {metrics.limitedStock.length === 0 ? (
        <Text variant="sub">{ms.noLimited}</Text>
      ) : (
        metrics.limitedStock.map((row) => {
          const entry = entryOf(entries, row.menuEntryId, row.name);
          return (
            <View
              key={row.menuEntryId}
              {...readAs(ms.leftAria(row.name, row.remaining))}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}
            >
              <Sticker source={entry === undefined ? undefined : entrySticker(entry)} size={52} />
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text variant="name">{row.name}</Text>
                <Text variant="sub">{ms.stockHint}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
                <Text variant="amount" size={40} tone={row.remaining <= 5 ? 'warn' : 'default'}>
                  {String(row.remaining)}
                </Text>
                <Text variant="bodyStrong">{ms.left}</Text>
              </View>
            </View>
          );
        })
      )}
    </Card>
  );
}

function Channels({ metrics }: { readonly metrics: Metrics }): ReactNode {
  const { customer, member } = metrics.orders.byChannel;
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h" size={18} accessibilityRole="header">
        {ms.channel}
      </Text>
      {customer + member === 0 ? (
        <Text variant="sub">{ms.noOrders}</Text>
      ) : (
        <SplitBar
          parts={[
            { key: 'customer', label: ms.customers, value: customer },
            { key: 'member', label: ms.members, value: member },
          ]}
          legend={(part, share) => ms.channelLine(part.label, share, part.value)}
        />
      )}
    </Card>
  );
}
