import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Linking, Platform, Share, View } from 'react-native';

import type { EventId } from '@comandes/domain';

import { errorMessage, toApiError, useOptimisticMutation } from '@/api';
import { backend } from '@/features/manage/data/backend';
import { eventSettingsQuery } from '@/features/manage/data/queries';
import { guardChange } from '@/features/manage/guard';
import { syncSheet } from '@/features/manage/mutations';
import { haptics } from '@/platform/haptics';
import { Button, Text, toast } from '@/ui';

import { csvFileName } from './format.ts';
import { ms } from './strings.ts';

/**
 * The report's two links (Metrics.dc.html, CloseEvent.dc.html): the event's Google Sheet, and the CSV for the
 * treasurer. Without a sheet yet, the first one asks the API to make it (`POST …/sheet/sync`) and then opens it.
 */

function readAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Could not read the CSV'));
    };
    reader.readAsText(blob);
  });
}

/** Saves the CSV: a download on the web, the share sheet on a phone (the text, to save or send). */
async function saveCsv(csv: unknown, name: string): Promise<void> {
  if (Platform.OS === 'web') {
    const blob = csv instanceof Blob ? csv : new Blob([String(csv)], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 2000);
    return;
  }
  const text = csv instanceof Blob ? await readAsText(csv) : String(csv);
  await Share.share({ title: ms.csvShare, message: text });
}

export function useReportLinks(eventId: EventId): {
  readonly openSheet: () => void;
  readonly downloadCsv: () => void;
  readonly hasSheet: boolean;
  readonly syncing: boolean;
  readonly downloading: boolean;
  readonly status: string;
} {
  const event = useQuery(eventSettingsQuery(eventId)).data;
  const sync = useOptimisticMutation(syncSheet);
  const [downloading, setDownloading] = useState(false);
  const [status, setStatus] = useState('');

  const open = (url: string): void => {
    setStatus(ms.sheetOpening);
    void Linking.openURL(url);
  };

  const openSheet = (): void => {
    const url = event?.sheetUrl;
    if (url !== undefined) {
      open(url);
      return;
    }
    void (async () => {
      const guard = await guardChange({
        title: ms.sheetSyncAsk,
        message: ms.sheetSyncDetail,
        confirmLabel: ms.sheetSyncYes,
        action: 'sheet.sync',
        eventId,
      });
      if (guard === null) return;
      sync.mutate(
        { eventId, ...guard },
        {
          onSuccess: (result) => {
            open(result.sheetUrl);
          },
        },
      );
    })();
  };

  const downloadCsv = (): void => {
    const name = csvFileName(event?.slug ?? 'informe', new Date());
    setDownloading(true);
    void (async () => {
      try {
        const csv = await backend.reports.getReportCsv({ params: { eventId } });
        await saveCsv(csv, name);
        haptics.success();
        setStatus(ms.csvDone(name));
      } catch (error) {
        haptics.error();
        toast.error(errorMessage(toApiError(error)));
      } finally {
        setDownloading(false);
      }
    })();
  };

  return {
    openSheet,
    downloadCsv,
    hasSheet: event?.sheetUrl !== undefined,
    syncing: sync.isPending,
    downloading,
    status,
  };
}

/** The two buttons, side by side when there's room, with what just happened under them. */
export function ReportLinks({
  eventId,
  stacked = false,
}: {
  readonly eventId: EventId;
  readonly stacked?: boolean;
}): ReactNode {
  const links = useReportLinks(eventId);
  return (
    <View style={{ gap: 10 }} accessibilityLabel={ms.reportLinks}>
      <View style={stacked ? { gap: 10 } : { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <Button
          label={links.hasSheet ? ms.sheet : ms.sheetSync}
          icon="external"
          loading={links.syncing}
          onPress={links.openSheet}
          style={stacked ? undefined : { flexGrow: 1, flexBasis: 160 }}
        />
        <Button
          label={ms.csv}
          icon="download"
          loading={links.downloading}
          onPress={links.downloadCsv}
          style={stacked ? undefined : { flexGrow: 1, flexBasis: 160 }}
        />
      </View>
      <View accessibilityLiveRegion="polite" style={{ minHeight: 20 }}>
        {links.status === '' ? null : (
          <Text variant="label" tone="secondary" align="center">
            {links.status}
          </Text>
        )}
      </View>
    </View>
  );
}
