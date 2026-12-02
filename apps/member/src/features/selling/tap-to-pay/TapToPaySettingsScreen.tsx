import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';

import { haptics } from '@/platform/haptics';
import { useEventEyebrow } from '@/shell/event-context';
import { t } from '@/strings';
import { BackChip, Banner, Button, Card, Pill, Screen, Sheet, Text, type PillTone } from '@/ui';

import { s } from '../strings.ts';
import { progressPercent, TapError, tapOffered, useTapToPay, type TapStatus } from './context.ts';
import { EducationSteps } from './EducationSteps.tsx';
import type { PermissionAsk } from './intro.ts';
import { pendingPermissions } from './permissions.ts';
import { openTapSetup } from './setup-request.ts';
import { SetupProgress } from './SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

const IS_IPHONE = Platform.OS === 'ios' && !Platform.isPad;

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
 * progress while it configures the phone (3.9.1); turning it on outside the checkout (3.6), admins only (3.5, 3.8),
 * through the same setup wizard as the announcement, past its Hero (TapToPayIntro.tsx: the permissions explained
 * first, Apple's terms, Apple's «How to Tap» right after them (4.2), then «Tot a punt», 3.9), anyone else told to ask
 * an admin (3.8.1); and the education here for later (4.3), Apple's or our steps where Apple's can't show. «Jo» links
 * here.
 *
 * On iPhone, whoever skipped the setup (✕ on the announcement) can open it here while iOS still has a permission to
 * ask, «Configurar Tap to Pay a l’iPhone»: the pre-alerts come here rather than at a payment (Apple's guide: asked "well
 * in advance of the checkout flow").
 */
export function TapToPaySettingsScreen(): ReactNode {
  const tap = useTapToPay();
  const eyebrow = useEventEyebrow();
  const [steps, setSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const status = tap.status;
  const line = statusLine(status);
  const offered = tapOffered(status);
  const percent = progressPercent(status);
  /** What iOS would still ask, read again whenever the screen shows or the app comes back (iOS's question answered). */
  const [asks, setAsks] = useState<readonly PermissionAsk[]>([]);
  const readAsks = useCallback(() => {
    if (!IS_IPHONE) return;
    void pendingPermissions().then(setAsks);
  }, []);
  useFocusEffect(readAsks);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') readAsks();
    });
    return () => {
      subscription.remove();
    };
  }, [readAsks]);
  const termsForMe = status.kind === 'needsTerms' && status.canAccept;
  // «Activar» opens the same wizard, permissions first, so it's either one or the other.
  const setUp = IS_IPHONE && offered && asks.length > 0 && !termsForMe;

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
          <Button
            label={s.tapSettings.terms(TAP_TO_PAY_NAME)}
            icon="tapToPay"
            variant="primary"
            size="lg"
            accessibilityHint={s.tapSettings.termsDetail}
            onPress={openTapSetup}
          />
        ) : (
          <Banner tone="warn" glyph="lock" title={s.tap.askAdmin(TAP_TO_PAY_NAME)} />
        )
      ) : null}
      {setUp ? (
        <Button
          label={s.tapSettings.setup(TAP_TO_PAY_NAME)}
          icon="tapToPay"
          variant="primary"
          size="lg"
          accessibilityHint={s.tapSettings.setupDetail}
          onPress={openTapSetup}
        />
      ) : null}
      <Button
        label={s.tapSettings.howTo}
        icon="info"
        variant={termsForMe || setUp ? 'plain' : 'primary'}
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
