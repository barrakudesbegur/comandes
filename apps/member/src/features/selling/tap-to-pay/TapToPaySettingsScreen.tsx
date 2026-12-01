import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import Animated from 'react-native-reanimated';

import { arrival } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useEventEyebrow, useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { BackChip, Banner, Button, Card, Pill, Screen, Sheet, Text, type PillTone } from '@/ui';

import { s } from '../strings.ts';
import { progressPercent, TapError, tapOffered, useTapToPay, type TapStatus } from './context.ts';
import { EducationSteps } from './EducationSteps.tsx';
import { askLocationPermission } from './location.ts';
import { askNotificationPermission } from './notify.ts';
import { PermissionsNote, usePendingPermissions } from './PermissionsNote.tsx';
import { SetupProgress } from './SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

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
        ...(status.canAccept ? { detail: s.tapSettings.termsDetail } : {}),
      };
    case 'failed':
      return { label: s.tapSettings.status.failed, tone: 'bad', detail: status.info.message };
  }
}

/**
 * Tap to Pay's settings (screens.md › Tap to Pay setup; Apple's review guide): how it's doing, with Apple's setup
 * progress while it configures the phone (3.9.1); turning it on outside the checkout (3.6) by accepting Apple's
 * terms, admins only (3.5, 3.8), after saying which system permissions it will ask for and why (Apple's pre-alert;
 * PermissionsNote), anyone else told to ask an admin (3.8.1); Apple's «How to Tap» education (or our
 * steps where Apple's can't show), right after the terms (4.2) and here for later (4.3); then «Tot a punt» with a way
 * to try it (3.9). «Jo» links here.
 */
export function TapToPaySettingsScreen(): ReactNode {
  const tap = useTapToPay();
  const eventId = useEventId();
  const eyebrow = useEventEyebrow();
  const [steps, setSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [justEnabled, setJustEnabled] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const status = tap.status;
  const line = statusLine(status);
  const offered = tapOffered(status);
  const percent = progressPercent(status);
  // Read again once «Activar» has asked.
  const asks = usePendingPermissions(busy);

  const educate = async (): Promise<void> => {
    if (!(await tap.showEducation())) setSteps(true);
  };

  const run = async (action: () => Promise<unknown>): Promise<void> => {
    setError(undefined);
    setBusy(true);
    try {
      await action();
    } catch (failure) {
      if (failure instanceof TapError && failure.info.kind === 'cancelled') return;
      haptics.error();
      setError(failure instanceof TapError ? failure.info.message : t.errors.generic);
    } finally {
      setBusy(false);
    }
  };

  const enable = (): Promise<void> =>
    run(async () => {
      await askLocationPermission();
      await askNotificationPermission();
      await tap.acceptTerms();
      haptics.success();
      setJustEnabled(true);
      // Apple 4.2: the education right after the terms.
      await educate();
    });

  return (
    <Screen title={TAP_TO_PAY_NAME} {...(eyebrow === undefined ? {} : { eyebrow })}>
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
        {status.kind === 'connecting' ? <SetupProgress percent={percent} align="left" /> : null}
        {error === undefined ? null : (
          <Text variant="bodyStrong" tone="bad" accessibilityLiveRegion="polite">
            {error}
          </Text>
        )}
      </Card>
      {status.kind === 'needsTerms' ? (
        status.canAccept ? (
          <>
            {asks.length === 0 ? null : (
              <Card padding={18}>
                <PermissionsNote asks={asks} />
              </Card>
            )}
            <Button
              label={s.tapSettings.terms(TAP_TO_PAY_NAME)}
              icon="tapToPay"
              variant="primary"
              size="lg"
              loading={busy}
              accessibilityHint={s.tapSettings.termsDetail}
              onPress={() => void enable()}
            />
          </>
        ) : (
          <Banner tone="warn" glyph="lock" title={s.tap.askAdmin(TAP_TO_PAY_NAME)} />
        )
      ) : null}
      {justEnabled && status.kind === 'ready' ? (
        <Animated.View entering={arrival.entering}>
          <Card padding={18} style={{ gap: 10 }}>
            <Text variant="section">{s.tapSettings.readyTitle}</Text>
            <Text variant="body">{s.tapSettings.readyDetail}</Text>
            <Button
              label={s.tapSettings.tryIt}
              variant="ok"
              onPress={() => {
                router.navigate({ pathname: '/[eventId]/nova', params: { eventId } });
              }}
            />
          </Card>
        </Animated.View>
      ) : null}
      <Button
        label={s.tapSettings.howTo}
        icon="info"
        variant={status.kind === 'needsTerms' && status.canAccept ? 'plain' : 'primary'}
        accessibilityHint={s.tapSettings.howToDetail}
        onPress={() => void educate()}
      />
      {offered &&
      (status.kind === 'idle' || status.kind === 'failed' || (status.kind === 'needsTerms' && !status.canAccept)) ? (
        <Button
          label={s.tapSettings.reconnect}
          icon="undo"
          variant="soft"
          loading={busy}
          onPress={() => void run(tap.prepare)}
        />
      ) : null}
      <Sheet
        open={steps}
        onClose={() => {
          setSteps(false);
        }}
        title={s.tapSettings.stepsTitle(TAP_TO_PAY_NAME)}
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
        <EducationSteps />
      </Sheet>
    </Screen>
  );
}
