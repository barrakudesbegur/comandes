import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { meQuery } from '@/api';
import { useEventEyebrow } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { BackChip, Button, Card, Glyph, Pill, Screen, Sheet, Text, type PillTone } from '@/ui';

import { s } from '../strings.ts';
import { TapError, useTapToPay, type TapStatus } from './context.ts';

function statusLine(status: TapStatus): { readonly label: string; readonly tone: PillTone; readonly detail?: string } {
  switch (status.kind) {
    case 'off':
      return { label: s.tapSettings.status.off, tone: 'neutral' };
    case 'disabled':
      return { label: s.tapSettings.status.disabled, tone: 'neutral' };
    case 'unsupported':
      return {
        label: s.tapSettings.status.unsupported,
        tone: 'bad',
        detail: `${status.info.message} ${s.tap.fallback}`,
      };
    case 'idle':
      return { label: s.tapSettings.status.idle, tone: 'neutral' };
    case 'connecting':
      return { label: s.tapSettings.status.connecting, tone: 'info' };
    case 'ready':
      return { label: s.tapSettings.status.ready, tone: 'ok' };
    case 'needsTerms':
      return {
        label: s.tapSettings.status.needsTerms,
        tone: 'warn',
        detail: status.canAccept ? s.tapSettings.termsDetail : s.tapSettings.termsAdminOnly,
      };
    case 'failed':
      return { label: s.tapSettings.status.failed, tone: 'bad', detail: status.info.message };
  }
}

/**
 * Tap to Pay's settings (screens.md › Tap to Pay setup): how it's doing, Apple's «How to Tap» education (or our steps
 * where Apple's can't show), accepting Apple's terms (admins, the first time), and connecting again. Apple requires the
 * education to be reachable from the settings: «Jo» and «Més» link here.
 */
export function TapToPaySettingsScreen(): ReactNode {
  const tap = useTapToPay();
  const { colors } = useTheme();
  const admin = useQuery(meQuery()).data?.member.admin === true;
  const eyebrow = useEventEyebrow();
  const [steps, setSteps] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const line = statusLine(tap.status);
  const usable = tap.status.kind !== 'off' && tap.status.kind !== 'disabled' && tap.status.kind !== 'unsupported';

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof TapError ? failure.info.message : t.errors.generic);
    }
  };

  return (
    <Screen title={s.tapSettings.title} {...(eyebrow === undefined ? {} : { eyebrow })}>
      {router.canGoBack() ? (
        <BackChip
          label={t.common.back}
          onPress={() => {
            router.back();
          }}
        />
      ) : null}
      <Card padding={18} style={{ gap: 10 }}>
        <Text variant="label">{s.tapSettings.statusTitle}</Text>
        <Pill label={line.label} tone={line.tone} size="md" />
        {line.detail === undefined ? null : <Text variant="body">{line.detail}</Text>}
        {error === undefined ? null : (
          <Text variant="bodyStrong" tone="bad" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </Card>
      <Button
        label={s.tapSettings.howTo}
        icon="tapToPay"
        variant="primary"
        accessibilityHint={s.tapSettings.howToDetail}
        onPress={() => {
          void tap.showEducation().then((shown) => {
            if (!shown) setSteps(true);
          });
        }}
      />
      {tap.status.kind === 'needsTerms' && admin ? (
        <Button label={s.tapSettings.terms} icon="shield" onPress={() => void run(tap.acceptTerms)} />
      ) : null}
      {usable && tap.status.kind !== 'ready' && tap.status.kind !== 'connecting' ? (
        <Button label={s.tapSettings.reconnect} icon="undo" variant="soft" onPress={() => void run(tap.prepare)} />
      ) : null}
      <Sheet
        open={steps}
        onClose={() => {
          setSteps(false);
        }}
        title={s.tapSettings.stepsTitle}
        footer={
          <Button
            label={s.tapSettings.understood}
            variant="primary"
            onPress={() => {
              setSteps(false);
            }}
          />
        }
      >
        <EducationSteps colors={colors} />
      </Sheet>
    </Screen>
  );
}

/** Our own «How to Tap», for Android and iOS before 18 (Apple's screens need iOS 18). */
function EducationSteps({ colors }: { readonly colors: ReturnType<typeof useTheme>['colors'] }): ReactNode {
  return (
    <View style={{ gap: 14 }}>
      <View
        style={{
          alignSelf: 'center',
          width: 140,
          height: 140,
          borderRadius: 70,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.primarySoft,
        }}
      >
        <Glyph name="tapToPay" size={84} color={colors.primary} />
      </View>
      {s.tapSettings.steps.map((step, index) => (
        <View key={step} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.primary,
            }}
          >
            <Text variant="bodyStrong" color={colors.onPrimary}>
              {String(index + 1)}
            </Text>
          </View>
          <Text variant="lead" style={{ flex: 1 }}>
            {step}
          </Text>
        </View>
      ))}
    </View>
  );
}
