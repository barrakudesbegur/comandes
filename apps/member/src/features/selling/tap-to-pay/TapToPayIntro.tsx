import { router } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { Image, Platform, StyleSheet } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';

import { fade, useReducedMotion } from '@/motion';
import { haptics } from '@/platform/haptics';
import { pushEnabled, registerForPush } from '@/platform/push';
import { readString, storage, storageKeys } from '@/platform/storage';
import { useEventId } from '@/shell/event-context';
import { t } from '@/strings';
import { SetupWizard, Text, ToastHost, useWizardStage, WIZARD_BUTTON, type WizardStep } from '@/ui';
import { toast } from '@/ui/toast-store';

import locationArt from '../../../../assets/setup/location.svg';
import notificationsArt from '../../../../assets/setup/notifications.svg';
import readyArt from '../../../../assets/setup/ready.svg';
import setupArt from '../../../../assets/setup/setup.svg';
import termsArt from '../../../../assets/setup/terms.svg';
import { s } from '../strings.ts';
import { progressPercent, TapError, tapOffered, useTapToPay } from './context.ts';
import { canShowAppleEducation } from './education.ts';
import { EducationSteps } from './EducationSteps.tsx';
import { heroButton, heroLayout, type HeroLayout } from './hero.ts';
import {
  introMode,
  IntroSeen,
  nextStep,
  setupPlan,
  type IntroMode,
  type PermissionAsk,
  type SetupStep,
} from './intro.ts';
import { askLocationPermission } from './location.ts';
import { askNotificationPermission, scheduleLaunchNotice } from './notify.ts';
import { pendingPermissions } from './permissions.ts';
import { useTapSetupRequests } from './setup-request.ts';
import { SetupProgress } from './SetupProgress.tsx';
import { TAP_TO_PAY_NAME } from './tap-name.ts';

const IS_IPHONE = Platform.OS === 'ios' && !Platform.isPad;

interface Flow {
  readonly mode: IntroMode;
  readonly plan: readonly SetupStep[];
  readonly at: SetupStep;
}

/**
 * Tap to Pay on iPhone's setup, as one full-screen wizard (ui/SetupWizard.tsx; Apple's review guide, 3.1–3.3, 3.5,
 * 3.8, 3.9, 4.2, 6.2): every step alike, one full-width button with the step's own label, always in the same place.
 * It opens by itself once per device on Apple's «Hero» tile (intro.ts says when), and from «Perfil › Tap to Pay a
 * l’iPhone › Activar» or «Configurar» without it (setup-request.ts). Plus a one-time notification with Apple's push copy (3.3, 6.3).
 *
 * 1. `hero`: the toolkit's «Hero» tile, unaltered, with the button over its «[Your CTA]» pill (hero.ts) and Apple's
 *    call to action on it. ✕ is «Ara no».
 * 2. `location`, `notifications`, whichever iOS would still ask: a pre-alert each, then iOS's own question. Apple's
 *    guide wants permissions explained first and asked "well in advance of the checkout flow" (left to Stripe's SDK,
 *    location came after the PIN); Apple's HIG wants a pre-alert to have one button, «Continuar», and no way out.
 * 3. `terms`, for an admin while they wait: what they are, then Apple's own sheet (3.5, 3.8).
 * 4. Apple's «How to Tap» opens over the wizard on its way to the last step (4.2), or our steps (`education`) where it
 *    can't.
 * 5. `done`: «Tot a punt» · «Anar a cobrar» (3.9), or Apple's setup progress until then (3.9.1).
 *
 * Its pictures are ours (assets/setup) except Apple's tile: no illustration of ours may depict Tap to Pay on iPhone
 * or an iPhone. Where the tile's images aren't in the build, its step is Apple's copy as text, with no picture.
 */
export function TapToPayIntro(): ReactNode {
  const tap = useTapToPay();
  const eventId = useEventId();
  const reduced = useReducedMotion();
  const stage = useWizardStage();
  const [seen, setSeen] = useState(() => readString(storageKeys.tapToPayIntro, IntroSeen));
  /** Set once the member acts, or when the profile opens it: the mode it started in stays while it's open. */
  const [flow, setFlow] = useState<Flow | undefined>(undefined);
  /** What iOS would still ask, read when the Hero shows: the dots count those steps. */
  const [asks, setAsks] = useState<readonly PermissionAsk[]>([]);
  const [busy, setBusy] = useState(false);
  const [heroMissing, setHeroMissing] = useState(false);
  const requests = useTapSetupRequests();
  const handledRef = useRef(requests);

  const eligible = IS_IPHONE && tapOffered(tap.status) && tap.status.kind !== 'idle';
  // Apple 3.3, 6.3: the one-time notification, once this iPhone can take it.
  useEffect(() => {
    if (eligible) void scheduleLaunchNotice(s.intro.noticeTitle, s.intro.noticeBody);
  }, [eligible]);

  const shownMode = introMode(tap.status, seen, IS_IPHONE);
  useEffect(() => {
    if (shownMode === undefined) return;
    let live = true;
    void pendingPermissions().then((pending) => {
      if (live) setAsks(pending);
    });
    return () => {
      live = false;
    };
  }, [shownMode]);

  const canAccept = tap.status.kind === 'needsTerms' && tap.status.canAccept;
  const ready = tap.status.kind === 'ready';
  const at = flow?.at ?? 'hero';

  // «Tot a punt» arriving while it's on screen: the success it is.
  useEffect(() => {
    if (ready && at === 'done') haptics.success();
  }, [ready, at]);

  const planFor = (mode: IntroMode, hero: boolean, pending: readonly PermissionAsk[]): readonly SetupStep[] =>
    setupPlan({ hero, asks: pending, terms: mode === 'terms' && canAccept, ourEducation: !canShowAppleEducation() });

  /**
   * To a step. On the way to the last one, Apple's «How to Tap» opens first (4.2), and «Tot a punt» only once it's
   * closed (3.9: the screen inviting to try it comes after the tutorial). Awaited now that the education module hosts
   * Apple's sheet in its own layer and always reports its dismissal (the 1 Dec freeze on iOS 18.6.2 came from a native
   * modal under it). If it can't show after all, our steps instead.
   */
  const go = (next: Flow): void => {
    // Not before Apple's terms (4.2: the education follows them): «Configurar» by someone who can't accept them.
    const termsPending = next.mode === 'ready' && tap.status.kind === 'needsTerms';
    if (next.at !== 'done' || next.plan.includes('education') || termsPending) {
      setFlow(next);
      return;
    }
    setBusy(true);
    void tap
      .showEducation()
      .catch(() => false)
      .then((shown) => {
        setBusy(false);
        setFlow(shown ? next : { ...next, at: 'education' });
      });
  };

  const advance = (from: Flow): void => {
    go({ ...from, at: nextStep(from.plan, from.at) });
  };

  // «Perfil › Activar» or «Configurar»: the same wizard, past the Hero, as things stand when it's asked for.
  const openFromSettings = useEffectEvent((): void => {
    const mode: IntroMode = canAccept ? 'terms' : 'ready';
    void pendingPermissions().then((pending) => {
      const plan = planFor(mode, false, pending);
      go({ mode, plan, at: plan[0] ?? 'done' });
    });
  });
  useEffect(() => {
    if (requests === handledRef.current) return;
    handledRef.current = requests;
    if (IS_IPHONE) openFromSettings();
  }, [requests]);

  const mode = flow?.mode ?? shownMode;
  if (mode === undefined) return null;
  const plan = flow?.plan ?? planFor(mode, true, asks);
  const cta = mode === 'terms' ? 'enable' : 'start';

  const finish = (mark: IntroSeen, thenSell = false): void => {
    storage.set(storageKeys.tapToPayIntro, mark);
    setSeen(mark);
    setFlow(undefined);
    if (thenSell) router.navigate({ pathname: '/[eventId]/nova', params: { eventId } });
  };

  /** ✕ before it's done: seen in the mode it started in (an admin who waits sees it once more when it's ready). */
  const later = (): void => {
    finish(mode);
  };

  const fail = (failure: unknown): void => {
    // Closing Apple's sheet isn't an error worth a message.
    if (failure instanceof TapError && failure.info.kind === 'cancelled') return;
    haptics.error();
    toast.error(failure instanceof TapError ? failure.info.message : t.errors.generic);
  };

  const begin = async (): Promise<void> => {
    setBusy(true);
    const pending = await pendingPermissions();
    setBusy(false);
    const started = planFor(mode, true, pending);
    go({ mode, plan: started, at: nextStep(started, 'hero') });
  };

  const ask = async (which: PermissionAsk, current: Flow): Promise<void> => {
    setBusy(true);
    try {
      if (which === 'location') {
        await askLocationPermission();
      } else {
        await askNotificationPermission();
        void scheduleLaunchNotice(s.intro.noticeTitle, s.intro.noticeBody);
        // Sign-in left the question to this step on a Tap to Pay iPhone (platform/push.ts): register the token now.
        if (pushEnabled()) void registerForPush(false).catch(() => undefined);
      }
    } finally {
      setBusy(false);
    }
    advance(current);
  };

  const accept = async (current: Flow): Promise<void> => {
    setBusy(true);
    try {
      await tap.acceptTerms();
      haptics.success();
      advance(current);
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  };

  const retry = async (): Promise<void> => {
    setBusy(true);
    try {
      await tap.prepare();
    } catch (failure) {
      fail(failure);
    } finally {
      setBusy(false);
    }
  };

  const hero = heroLayout(stage.width, stage.height);
  const button = heroButton(hero, stage.width, WIZARD_BUTTON);
  const current: Flow = flow ?? { mode, plan, at: 'hero' };
  // Apple's terms not accepted after all (the sheet closed): back to them.
  const shown: SetupStep = at === 'done' && canAccept ? 'terms' : at;
  const step = describe(shown);

  function describe(which: SetupStep): WizardStep {
    switch (which) {
      case 'hero':
        return {
          key: 'hero',
          ...(heroMissing
            ? {
                title: s.intro.headline,
                body: s.intro.body,
                extra: <Text variant="sub">{s.intro.legal}</Text>,
              }
            : {
                white: true,
                backdrop: (
                  <HeroImage
                    layout={hero}
                    left={(stage.width - hero.width) / 2}
                    onMissing={() => {
                      setHeroMissing(true);
                    }}
                  />
                ),
              }),
          action: {
            label: s.intro.cta[cta],
            hint: s.intro.ctaHint[cta],
            loading: busy,
            onPress: () => void begin(),
          },
          close: { label: s.intro.later, onPress: later },
        };
      case 'location':
      case 'notifications':
        return {
          key: which,
          art: which === 'location' ? locationArt : notificationsArt,
          title: s.setup[which].title,
          body: s.setup[which].body,
          ...configuring(),
          action: { label: s.setup.continue, loading: busy, onPress: () => void ask(which, current) },
        };
      case 'terms':
        return {
          key: 'terms',
          art: termsArt,
          title: s.setup.terms.title,
          body: s.setup.terms.body,
          ...configuring(),
          action: {
            label: s.setup.terms.action,
            hint: s.intro.ctaHint.enable,
            loading: busy,
            onPress: () => void accept({ ...current, at: 'terms' }),
          },
          close: { label: s.intro.later, onPress: later },
        };
      case 'education':
        return {
          key: 'education',
          title: s.tapSettings.stepsTitle(TAP_TO_PAY_NAME),
          extra: <EducationSteps />,
          action: {
            label: s.intro.understood,
            onPress: () => {
              setFlow({ ...current, at: 'done' });
            },
          },
        };
      case 'done':
        return done();
    }
  }

  /**
   * 3.9.1: while Apple sets the phone up, every setup step shows how far it is, so the first setup's progress is seen
   * even when it's over before the last step.
   */
  function configuring(): Pick<WizardStep, 'extra'> {
    const percent = progressPercent(tap.status);
    if (tap.status.kind !== 'connecting' || percent === undefined) return {};
    return { extra: <SetupProgress percent={percent} align="left" /> };
  }

  function done(): WizardStep {
    const close = {
      label: s.intro.close,
      onPress: () => {
        finish('ready');
      },
    };
    if (tap.status.kind === 'needsTerms') {
      // «Configurar» by someone who can't accept Apple's terms: the permissions are asked, the rest waits for an admin
      // (3.8.1). Closed without counting as seen, so the announcement still shows once it can be used.
      return {
        key: 'askAdmin',
        art: termsArt,
        title: s.setup.terms.title,
        body: s.tap.askAdmin(TAP_TO_PAY_NAME),
        action: {
          label: s.intro.close,
          onPress: () => {
            setFlow(undefined);
          },
        },
      };
    }
    if (ready) {
      return {
        key: 'ready',
        art: readyArt,
        title: s.intro.readyTitle,
        body: s.intro.readyLead,
        action: {
          label: s.intro.tryIt,
          onPress: () => {
            finish('ready', true);
          },
        },
        close,
      };
    }
    if (tap.status.kind === 'failed') {
      return {
        key: 'failed',
        art: setupArt,
        title: s.setup.failed,
        body: tap.status.info.message,
        action: { label: s.tapSettings.reconnect, loading: busy, onPress: () => void retry() },
        close,
      };
    }
    const percent = progressPercent(tap.status);
    return {
      key: 'setup',
      art: setupArt,
      title: s.setup.setup.title,
      body: s.setup.setup.body,
      extra: <SetupProgress percent={percent} align="left" label={false} />,
      action: {
        label: percent === undefined ? s.setup.setup.waiting : s.tap.configuring(percent),
        loading: true,
        disabled: true,
        onPress: () => undefined,
      },
      close,
    };
  }

  const index = Math.max(0, plan.indexOf(shown === 'education' && !plan.includes('education') ? 'done' : shown));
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
      <SetupWizard
        step={step}
        index={index}
        count={plan.length}
        progressLabel={s.setup.progress(index + 1, plan.length)}
        button={button}
        footer={<ToastHost layered />}
      />
    </Animated.View>
  );
}

/**
 * Apple's «Hero» tile (hero.ts), as Apple made it, from the stage's top: the wizard's button lies over its «[Your
 * CTA]» pill. The image is a bundle resource the build adds when it has it (plugins/with-apple-tap-to-pay-assets.ts);
 * without it, `onMissing` and the text version shows.
 */
function HeroImage({
  layout,
  left,
  onMissing,
}: {
  readonly layout: HeroLayout;
  readonly left: number;
  readonly onMissing: () => void;
}): ReactNode {
  return (
    <Image
      // A file in the app bundle: React Native resolves a bare name against the bundle's resources.
      source={{ uri: layout.file }}
      style={{ position: 'absolute', left, top: 0, width: layout.width, height: layout.height }}
      resizeMode="contain"
      onError={onMissing}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`${s.intro.headline}. ${s.intro.body} ${s.intro.legal}`}
    />
  );
}
