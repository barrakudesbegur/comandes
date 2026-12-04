import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, type EventId } from '@comandes/domain';

import { errorMessage, toApiError } from '@/api';
import { differenceLabel, differenceOf } from '@/features/manage/cash/count';
import { reportQuery } from '@/features/manage/data/queries';
import type { Report } from '@/features/manage/data/types';
import { fade } from '@/motion';
import { Banner, Button, Card, Divider, Pill, SkeletonCard, Text } from '@/ui';

import { BarList, CollaboratorRow, Figure, SummaryLine } from './charts.tsx';
import {
  clockTime,
  collaboratorFigures,
  largestFirst,
  methodKey,
  methodLabel,
  percentLabel,
  shares,
} from './format.ts';
import { ms } from './strings.ts';

/**
 * The full report (screens.md › Metrics › After the event): sales by entry, method, member, station and cash box,
 * give-aways and refunds with their reasons, units sold, VAT, and the orders the closing handed over unpaid.
 */
export function ReportView({ eventId }: { readonly eventId: EventId }): ReactNode {
  const query = useQuery(reportQuery(eventId));
  if (query.isPending) {
    return (
      <View style={{ gap: 14 }}>
        <SkeletonCard lines={3} />
        <SkeletonCard lines={4} />
      </View>
    );
  }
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
  return <ReportBody report={query.data} />;
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactNode {
  return (
    <Card padding={16} style={{ gap: 14 }}>
      <Text variant="h" size={18} accessibilityRole="header">
        {title}
      </Text>
      {children}
    </Card>
  );
}

function Nothing(): ReactNode {
  return <Text variant="sub">{ms.report.none}</Text>;
}

function ReportBody({ report }: { readonly report: Report }): ReactNode {
  const entries = largestFirst(report.salesByEntry, (row) => row.grossCents);
  const methods = largestFirst(report.byMethod, (row) => row.paymentsCents);
  const methodShares = shares(methods.map((row) => row.paymentsCents));
  const members = largestFirst(report.byMember, (row) => row.paymentsCents);
  const stations = largestFirst(report.byStation, (row) => row.grossCents);
  return (
    <Animated.View entering={fade.entering} style={{ gap: 14 }}>
      <Card padding={16} style={{ gap: 12 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
          <Text variant="h" size={18} accessibilityRole="header">
            {report.final ? ms.report.final : ms.report.provisional}
          </Text>
          <Pill label={ms.report.generated(clockTime(report.generatedAt))} tone={report.final ? 'ok' : 'info'} />
        </View>
        {report.final ? null : <Text variant="sub">{ms.report.provisionalHint}</Text>}
        <Figure label={ms.report.unitsSold} value={String(report.unitsSold)} />
      </Card>

      <Section title={ms.report.byEntry}>
        {entries.length === 0 ? (
          <Nothing />
        ) : (
          <BarList
            rows={entries.map((row) => ({
              // An entry sold at several price labels has a row for each (ADR 0013).
              key: `${row.menuEntryId}|${row.priceLabel ?? ''}`,
              label: row.priceLabel === undefined ? row.name : `${row.name} · ${row.priceLabel}`,
              value: row.grossCents,
              valueLabel: formatEur(row.grossCents),
              aside: ms.report.entryLine(row.quantity, row.giveAwayQuantity),
            }))}
          />
        )}
      </Section>

      <Section title={ms.report.byMethod}>
        {methods.length === 0 ? (
          <Nothing />
        ) : (
          <BarList
            rows={methods.map((row, index) => ({
              key: methodKey(row),
              label: methodLabel(row.method, row.provider),
              value: row.paymentsCents,
              valueLabel: formatEur(row.paymentsCents),
              aside: percentLabel(methodShares[index] ?? 0),
              note: ms.report.methodLine(row.count, row.refundsCents > 0 ? formatEur(row.refundsCents) : undefined),
            }))}
          />
        )}
      </Section>

      <Section title={ms.report.byMember}>
        {members.length === 0 ? (
          <Nothing />
        ) : (
          <BarList
            rows={members.map((row) => ({
              key: row.memberId,
              label: row.name,
              value: row.paymentsCents,
              valueLabel: formatEur(row.paymentsCents),
              aside: ms.report.memberLine(row.orders),
            }))}
          />
        )}
      </Section>

      <Section title={ms.report.byStation}>
        {stations.length === 0 ? (
          <Nothing />
        ) : (
          <BarList
            rows={stations.map((row) => ({
              key: row.stationId,
              label: row.name,
              value: row.grossCents,
              valueLabel: formatEur(row.grossCents),
              aside: ms.report.stationLine(row.orders, row.units),
            }))}
          />
        )}
      </Section>

      <Section title={ms.report.byCashBox}>
        {report.byCashBox.length === 0 ? (
          <Nothing />
        ) : (
          <View>
            {report.byCashBox.map((row, index) => {
              const counted = row.countedCents;
              const gap = row.differenceCents === undefined ? undefined : differenceOf(row.differenceCents);
              return (
                <View key={row.cashBoxId}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text variant="bodyStrong">{row.label}</Text>
                      <Text variant="sub">
                        {counted === undefined
                          ? ms.report.boxExpected(formatEur(row.expectedCents))
                          : ms.report.boxCounted(formatEur(counted), formatEur(row.expectedCents))}
                      </Text>
                    </View>
                    {gap === undefined ? (
                      <Pill label={ms.report.notCounted} tone="neutral" />
                    ) : (
                      <Pill
                        label={differenceLabel(gap)}
                        tone={gap.kind === 'even' ? 'ok' : gap.kind === 'over' ? 'warn' : 'bad'}
                      />
                    )}
                  </View>
                  {index < report.byCashBox.length - 1 ? <Divider /> : null}
                </View>
              );
            })}
          </View>
        )}
      </Section>

      <Section title={ms.report.giveAways}>
        {report.giveAways.length === 0 ? (
          <Nothing />
        ) : (
          report.giveAways.map((row) => (
            <SummaryLine
              key={row.reason}
              label={ms.report.giveAwayReasons[row.reason]}
              detail={ms.report.giveAwayLine(row.quantity)}
              value={formatEur(row.valueCents)}
            />
          ))
        )}
      </Section>

      {report.giveAwaysByCollaborator === undefined || report.giveAwaysByCollaborator.length === 0 ? null : (
        <Section title={ms.report.byCollaborator}>
          <View style={{ gap: 4 }}>
            {collaboratorFigures(report.giveAwaysByCollaborator, true).map((figure) => (
              <CollaboratorRow key={figure.key} figure={figure} />
            ))}
          </View>
        </Section>
      )}

      <Section title={ms.report.refunds}>
        {report.refunds.length === 0 ? (
          <Nothing />
        ) : (
          report.refunds.map((row) => (
            <SummaryLine
              key={row.reason}
              label={ms.report.refundReasons[row.reason]}
              detail={ms.report.refundLine(row.count)}
              value={formatEur(row.amountCents)}
            />
          ))
        )}
      </Section>

      <Section title={ms.report.vat}>
        {report.vat.length === 0 ? (
          <Nothing />
        ) : (
          report.vat.map((row) => (
            <SummaryLine
              key={String(row.vatRate)}
              label={ms.report.vatRate(row.vatRate)}
              detail={ms.report.vatLine(formatEur(row.baseCents), formatEur(row.vatCents))}
              value={formatEur(row.grossCents)}
            />
          ))
        )}
      </Section>

      {report.unpaidAutoClosed.length === 0 ? null : (
        <Section title={ms.report.unpaid}>
          {report.unpaidAutoClosed.map((row) => (
            <SummaryLine
              key={row.orderId}
              label={ms.report.unpaidLine(row.number)}
              value={formatEur(row.balanceCents)}
              tone="bad"
            />
          ))}
          <SummaryLine
            label={ms.total}
            strong
            tone="bad"
            value={formatEur(cents(report.unpaidAutoClosed.reduce((sum, row) => sum + row.balanceCents, 0)))}
          />
        </Section>
      )}
    </Animated.View>
  );
}
