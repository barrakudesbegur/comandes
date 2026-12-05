import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import Animated, { FadeOutDown, ReduceMotion, SlideInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { announce } from '@/platform/announce';
import { haptics } from '@/platform/haptics';
import { PHONE_CONTENT_MAX_WIDTH } from '@/platform/layout';
import { newBuildLink, type NewBuildLink } from '@/platform/new-build';
import { applyUpdateNow, usePendingUpdate } from '@/platform/updates';
import { t } from '@/strings';
import { useTheme } from '@/theme';
import { Button, Glyph, IconButton, setToastLift, Text, toast, useToastOffsetValue, type GlyphName } from '@/ui';

/**
 * The app's own notices about itself, floating where toasts sit (over the tab bar), above every screen but under
 * sheets:
 * - «Hi ha una versió nova» while a downloaded update waits for a safe moment (platform/updates.ts). «Actualitza»
 *   applies it now, unless changes are still sending or something holds it (a payment, unsaved edits): then a toast
 *   says so;
 * - «Instal·la la versió nova de l'app» on a build from before our update servers, once the new one is out
 *   (platform/new-build.ts), with the way to TestFlight or Google Play. It can be closed for this session.
 *
 * Toasts rise above it while it's there.
 */
const entering = SlideInDown.springify()
  .duration(springs.snappy.duration)
  .dampingRatio(0.8)
  .reduceMotion(ReduceMotion.System);
const exiting = FadeOutDown.duration(160).reduceMotion(ReduceMotion.System);

/** The space between the banner and a toast above it. */
const GAP = 8;

// Read once: the build and the running update don't change until a reload.
const NEW_BUILD: NewBuildLink | undefined = newBuildLink({
  platform: Platform.OS,
  applicationId: Application.applicationId,
  updateUrl: Constants.expoConfig?.updates?.url,
  newBuildAvailable: process.env.EXPO_PUBLIC_NEW_BUILD_AVAILABLE,
});

/** «Tancar» on the new-build banner holds until the app restarts. */
let newBuildClosed = false;

export function UpdateBanner(): ReactNode {
  const pending = usePendingUpdate();
  const [closed, setClosed] = useState(newBuildClosed);
  const showNewBuild = !pending && NEW_BUILD !== undefined && !closed;
  const shown = pending || showNewBuild;
  const insets = useSafeAreaInsets();
  const offset = useToastOffsetValue();

  useEffect(() => {
    if (!shown) setToastLift(0);
    return () => {
      setToastLift(0);
    };
  }, [shown]);

  if (!shown) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 16, right: 16, bottom: offset + insets.bottom, alignItems: 'center' }}
    >
      {pending ? (
        <PendingUpdate key="update" />
      ) : NEW_BUILD === undefined ? null : (
        <NewBuild
          key="build"
          link={NEW_BUILD}
          onClose={() => {
            newBuildClosed = true;
            setClosed(true);
          }}
        />
      )}
    </View>
  );
}

function PendingUpdate(): ReactNode {
  const { colors } = useTheme();
  useEffect(() => {
    announce(t.updates.ready);
  }, []);
  const apply = (): void => {
    const verdict = applyUpdateNow({ bg: colors.bg, primary: colors.primary });
    if (verdict === 'apply') return;
    haptics.warning();
    toast.info(verdict === 'unsent' ? t.updates.unsent : t.updates.busy);
  };
  return (
    <Card glyph="download" title={t.updates.ready}>
      <Button
        label={t.updates.apply}
        variant="primary"
        size="sm"
        accessibilityHint={t.updates.applyHint}
        onPress={apply}
      />
    </Card>
  );
}

function NewBuild({ link, onClose }: { readonly link: NewBuildLink; readonly onClose: () => void }): ReactNode {
  const { colors } = useTheme();
  useEffect(() => {
    announce(t.updates.newBuild);
  }, []);
  const testflight = link.store === 'testflight';
  return (
    <Card glyph="download" title={t.updates.newBuild}>
      <Button
        label={testflight ? t.updates.testflight : t.updates.play}
        variant="tint"
        size="sm"
        icon="external"
        accessibilityLabel={testflight ? t.updates.openTestflight : t.updates.openPlay}
        onPress={() => {
          void Linking.openURL(link.url).catch(() => undefined);
        }}
      />
      <IconButton
        glyph="close"
        variant="ghost"
        color={colors.text2}
        accessibilityLabel={t.common.close}
        onPress={onClose}
      />
    </Card>
  );
}

function Card({
  glyph,
  title,
  children,
}: {
  readonly glyph: GlyphName;
  readonly title: string;
  readonly children: ReactNode;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
      role="status"
      accessibilityLiveRegion="polite"
      onLayout={(event) => {
        setToastLift(event.nativeEvent.layout.height + GAP);
      }}
      style={{
        width: '100%',
        maxWidth: PHONE_CONTENT_MAX_WIDTH,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 6,
        paddingRight: 6,
        paddingLeft: 12,
        borderRadius: 22,
        backgroundColor: colors.surface,
        boxShadow: boxShadow(theme.shadows.card),
      }}
    >
      <View
        aria-hidden
        style={{
          width: 30,
          height: 30,
          borderRadius: 15,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.infoBg,
        }}
      >
        <Glyph name={glyph} color={colors.infoText} size={18} />
      </View>
      <Text variant="bodyStrong" color={colors.text} style={{ flex: 1, paddingVertical: 6 }}>
        {title}
      </Text>
      {children}
    </Animated.View>
  );
}
