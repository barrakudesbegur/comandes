import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { light } from '@comandes/theme';

import { fade, listItem, useReducedMotion } from '@/motion';
import { haptics } from '@/platform/haptics';
import { readString, storage, storageKeys } from '@/platform/storage';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Banner, Button, IconButton, PressableScale, Text, ToastHost } from '@/ui';
import { toast } from '@/ui/toast-store';

import { s } from '../strings.ts';
import { TapError, tapOffered, useTapToPay } from './context.ts';
import { canShowAppleEducation } from './education.ts';
import { EducationSteps } from './EducationSteps.tsx';
import { heroLayout, type HeroLayout } from './hero.ts';
import { introMode, IntroSeen, type IntroMode, type PermissionAsk } from './intro.ts';
import { askLocationPermission } from './location.ts';
import { askNotificationPermission, scheduleLaunchNotice } from './notify.ts';
import { pendingPermissions, PermissionsNote } from './PermissionsNote.tsx';
import { SetupProgress } from './SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

const IS_IPHONE = Platform.OS === 'ios' && !Platform.isPad;

type Step = 'intro' | 'permissions' | 'askAdmin' | 'steps' | 'done';
type Cta = keyof typeof s.intro.cta;

/** The close row above the Hero tile: the button and its gap. */
const TOP_ROW = 52;

/**
 * Tap to Pay on iPhone's announcement (Apple's review guide, 3.1–3.3, 3.5, 3.8.1, 3.9, 4.2, 6.2): a full-screen
 * modal, once per device for members on an iPhone that can take it (intro.ts says when), plus a one-time
 * notification with Apple's push copy (3.3, 6.3).
 *
 * It opens on Apple's «Hero» tile from the Marketing Toolkit (hero.ts), unaltered, with our call to action over its
 * placeholder pill: «Activa-ho ara» for an admin while Apple's terms wait (Apple's own sheet, then the education, then
 * «Tot a punt»), «Més informació» for anyone else then (an admin must turn it on, 3.8.1), «Primers passos» once it can
 * be used (the education, then «Tot a punt» with «Anar a cobrar», 3.9, or the setup progress, 3.9.1). Before iOS asks
 * for location (Stripe's SDK needs it) and notifications (5.12), «Abans de començar» says why: Apple's guide wants a
 * pre-alert, and the questions asked well before any payment (left to Stripe, location came after the PIN). Where the
 * toolkit's images aren't in the build, the same with Apple's copy as text and no artwork: no custom illustration may
 * depict Tap to Pay on iPhone or an iPhone.
 */
export function TapToPayIntro(): ReactNode {
  const tap = useTapToPay();
  const eventId = useEventId();
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { colors } = useTheme();
  const [seen, setSeen] = useState(() => readString(storageKeys.tapToPayIntro, IntroSeen));
  /** Set once the member acts: the mode it opened in stays while it's open. */
  const [flow, setFlow] = useState<{ readonly mode: IntroMode; readonly step: Step } | undefined>(undefined);
  /** The permissions «Abans de començar» explains. */
  const [asks, setAsks] = useState<readonly PermissionAsk[]>([]);
  const [busy, setBusy] = useState(false);
  const [heroMissing, setHeroMissing] = useState(false);

  const eligible = IS_IPHONE && tapOffered(tap.status) && tap.status.kind !== 'idle';
  // Apple 3.3, 6.3: the one-time notification, once this iPhone can take it.
  useEffect(() => {
    if (eligible) void scheduleLaunchNotice(s.intro.noticeTitle, s.intro.noticeBody);
  }, [eligible]);

  const shownMode = introMode(tap.status, seen, IS_IPHONE);
  const mode = flow?.mode ?? shownMode;
  const step = flow?.step ?? 'intro';
  if (mode === undefined) return null;

  const canAccept = tap.status.kind === 'needsTerms' && tap.status.canAccept;
  const ready = tap.status.kind === 'ready';
  const progress = tap.status.kind === 'connecting' ? tap.status.progress : undefined;
  const percent = progress === undefined ? undefined : Math.round(progress * 100);
  const cta: Cta = mode === 'terms' && canAccept ? 'enable' : mode === 'terms' && !ready ? 'learnMore' : 'start';

  const finish = (mark: IntroSeen, thenSell = false): void => {
    storage.set(storageKeys.tapToPayIntro, mark);
    setSeen(mark);
    setFlow(undefined);
    if (thenSell) router.navigate({ pathname: '/[eventId]/nova', params: { eventId } });
  };

  /** «Ara no»: seen in the mode it opened in (an admin who waits sees it once more when it's ready). */
  const later = (): void => {
    finish(step === 'intro' || step === 'permissions' ? mode : 'ready');
  };

  /**
   * Apple 4.2: the education, Apple's own where it can show, ours otherwise, over «Tot a punt» (3.9) or the setup
   * progress (3.9.1). Not awaited: on iOS 18.6.2 Apple's sheet never reported its dismissal (1 Dec, filming for the
   * review), which left the announcement waiting on the Hero tile. So the next step is already there underneath.
   */
  const educate = (): void => {
    setFlow({ mode, step: canShowAppleEducation() ? 'done' : 'steps' });
    void tap.showEducation().then((shown) => {
      if (!shown) setFlow({ mode, step: 'steps' });
    });
  };

  const act = async (): Promise<void> => {
    if (cta === 'learnMore') {
      setFlow({ mode, step: 'askAdmin' });
      return;
    }
    setBusy(true);
    const pending = await pendingPermissions();
    setBusy(false);
    if (pending.length > 0) {
      setAsks(pending);
      setFlow({ mode, step: 'permissions' });
      return;
    }
    await run();
  };

  /** The system's questions (explained first, when any is left), then Apple's terms for an admin, then the education. */
  const run = async (): Promise<void> => {
    setBusy(true);
    setFlow({ mode, step: step === 'permissions' ? 'permissions' : 'intro' });
    try {
      await askLocationPermission();
      await askNotificationPermission();
      void scheduleLaunchNotice(s.intro.noticeTitle, s.intro.noticeBody);
      if (cta === 'enable') {
        await tap.acceptTerms();
        haptics.success();
      }
      educate();
    } catch (failure) {
      setFlow({ mode, step: 'intro' });
      // Closing Apple's sheet isn't an error worth a message.
      if (!(failure instanceof TapError && failure.info.kind === 'cancelled')) {
        haptics.error();
        toast.error(failure instanceof TapError ? failure.info.message : t.errors.generic);
      }
    } finally {
      setBusy(false);
    }
  };

  const hero = step === 'intro' && !heroMissing;
  const box = {
    width: window.width - insets.left - insets.right,
    height: window.height - insets.top - insets.bottom - TOP_ROW,
  };

  return (
    // A full-screen layer in the app's own view, not a native <Modal>: Apple's «How to Tap» sheet, presented over a
    // native modal, took that modal down with it when swiped away while React still showed it, which flashed «Tot a
    // punt», closed it and left an invisible layer swallowing every tap (1 Dec, iOS 18.6.2). iPhone only, so no back
    // button to handle.
    <Animated.View
      entering={reduced ? fade.entering : SlideInDown.duration(280)}
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { zIndex: 1000 }]}
    >
      {/* The Hero tile is white in either theme, so its screen is too. */}
      {hero ? <StatusBar style="dark" /> : null}
      <View
        style={{
          flex: 1,
          backgroundColor: hero ? light.colors.surface : colors.bg,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        }}
      >
        {hero ? (
          <>
            <View style={{ height: TOP_ROW, flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 12 }}>
              <IconButton glyph="close" accessibilityLabel={s.intro.later} onPress={later} disabled={busy} />
            </View>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <HeroTile
                layout={heroLayout(box.width, box.height)}
                label={s.intro.cta[cta]}
                hint={s.intro.ctaHint[cta]}
                busy={busy}
                onPress={() => void act()}
                onMissing={() => {
                  setHeroMissing(true);
                }}
              />
            </View>
          </>
        ) : (
          <View style={{ flex: 1, paddingHorizontal: 20, paddingVertical: 12 }}>
            <ScrollView contentContainerStyle={{ gap: 18, paddingVertical: 12, maxWidth: 560, alignSelf: 'center' }}>
              <Animated.View key={step} entering={listItem.entering} style={{ gap: 18 }}>
                {step === 'intro' ? (
                  <>
                    <Text variant="title" accessibilityRole="header">
                      {s.intro.headline}
                    </Text>
                    <Text variant="lead">{s.intro.body}</Text>
                    <Text variant="sub">{s.intro.legal}</Text>
                    {mode === 'ready' && !ready ? <SetupProgress percent={percent} /> : null}
                  </>
                ) : step === 'permissions' ? (
                  <>
                    <Text variant="title" accessibilityRole="header">
                      {s.permissions.title}
                    </Text>
                    <PermissionsNote asks={asks} />
                  </>
                ) : step === 'askAdmin' ? (
                  <>
                    <Text variant="title" accessibilityRole="header">
                      {TAP_TO_PAY_NAME}
                    </Text>
                    <Banner tone="warn" glyph="lock" title={s.tap.askAdmin(TAP_TO_PAY_NAME)} announce />
                  </>
                ) : step === 'steps' ? (
                  <>
                    <Text variant="title" accessibilityRole="header">
                      {s.tapSettings.stepsTitle(TAP_TO_PAY_NAME)}
                    </Text>
                    <EducationSteps />
                  </>
                ) : (
                  <>
                    <Text variant="title" accessibilityRole="header">
                      {ready ? s.intro.readyTitle : TAP_TO_PAY_NAME}
                    </Text>
                    {ready ? (
                      <Text variant="lead" tone="secondary">
                        {s.intro.readyLead}
                      </Text>
                    ) : (
                      <SetupProgress percent={percent} />
                    )}
                  </>
                )}
              </Animated.View>
            </ScrollView>
            <View style={{ gap: 10, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
              {step === 'intro' ? (
                <>
                  <Button
                    label={s.intro.cta[cta]}
                    variant="primary"
                    size="lg"
                    loading={busy}
                    accessibilityHint={s.intro.ctaHint[cta]}
                    onPress={() => void act()}
                  />
                  <Button label={s.intro.later} variant="soft" disabled={busy} onPress={later} />
                </>
              ) : step === 'permissions' ? (
                <>
                  <Button
                    label={s.permissions.continue}
                    variant="primary"
                    size="lg"
                    loading={busy}
                    onPress={() => void run()}
                  />
                  <Button label={s.intro.later} variant="soft" disabled={busy} onPress={later} />
                </>
              ) : step === 'askAdmin' ? (
                <Button
                  label={s.intro.understood}
                  variant="primary"
                  size="lg"
                  onPress={() => {
                    finish('terms');
                  }}
                />
              ) : step === 'steps' ? (
                <Button
                  label={s.intro.understood}
                  variant="primary"
                  size="lg"
                  onPress={() => {
                    setFlow({ mode, step: 'done' });
                  }}
                />
              ) : (
                <>
                  <Button
                    label={s.intro.tryIt}
                    variant="primary"
                    size="lg"
                    disabled={!ready}
                    onPress={() => {
                      finish('ready', true);
                    }}
                  />
                  <Button
                    label={s.intro.close}
                    variant="soft"
                    onPress={() => {
                      finish('ready');
                    }}
                  />
                </>
              )}
            </View>
          </View>
        )}
      </View>
      <ToastHost layered />
    </Animated.View>
  );
}

/**
 * Apple's «Hero» tile (hero.ts), as Apple made it, with our call to action exactly over its «[Your CTA]» pill: white,
 * a thin dark outline, dark text, the same pill, and at least 44 pt to tap. The image is a bundle resource the build
 * adds when it has it (plugins/with-apple-tap-to-pay-assets.ts); without it, `onMissing` and the text version shows.
 */
function HeroTile({
  layout,
  label,
  hint,
  busy,
  onPress,
  onMissing,
}: {
  readonly layout: HeroLayout;
  readonly label: string;
  readonly hint: string;
  readonly busy: boolean;
  readonly onPress: () => void;
  readonly onMissing: () => void;
}): ReactNode {
  const { cta } = layout;
  return (
    <View style={{ width: layout.width, height: layout.height }}>
      <Image
        // A file in the app bundle: React Native resolves a bare name against the bundle's resources.
        source={{ uri: layout.file }}
        style={{ width: layout.width, height: layout.height }}
        resizeMode="contain"
        onError={onMissing}
        accessible
        accessibilityRole="image"
        accessibilityLabel={`${s.intro.headline}. ${s.intro.body} ${s.intro.legal}`}
      />
      <PressableScale
        onPress={onPress}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ busy }}
        hitSlop={{ top: layout.slop, bottom: layout.slop, left: 8, right: 8 }}
        containerStyle={{ position: 'absolute', left: cta.left, top: cta.top, width: cta.width, height: cta.height }}
        style={{
          width: cta.width,
          height: cta.height,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: cta.height / 2,
          borderWidth: layout.outline,
          borderColor: light.colors.text,
          backgroundColor: light.colors.surface,
          paddingHorizontal: 6,
        }}
      >
        {busy ? (
          <ActivityIndicator color={light.colors.text} size="small" />
        ) : (
          <Text
            variant="body"
            size={layout.fontSize}
            color={light.colors.text}
            numberOfLines={1}
            adjustsFontSizeToFit
            align="center"
          >
            {label}
          </Text>
        )}
      </PressableScale>
    </View>
  );
}
