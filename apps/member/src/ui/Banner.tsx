import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useLiveStatus, useOnline, usePendingChanges, type LiveStatus } from '@/api';
import { fade, listItem, useReducedMotion, usePop } from '@/motion';
import { announce } from '@/platform/announce';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { Badge } from './Pill.tsx';
import { PressableScale } from './PressableScale.tsx';
import { Text } from './Text.tsx';
import { toast } from './toast-store.ts';

export type BannerTone = 'info' | 'warn' | 'bad' | 'ok';

export interface BannerProps {
  readonly title: string;
  readonly detail?: string;
  readonly tone?: BannerTone;
  readonly glyph?: GlyphName;
  /** Drawn in place of `glyph`: the no-under-18 sign in the handover. */
  readonly icon?: ReactNode;
  /** A big title, like "Demana el DNI". */
  readonly loud?: boolean;
  readonly action?: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
  /**
   * Reads it out when it appears or changes, for a banner that shows up while someone is looking at the screen
   * («Demana el DNI» in the handover). Leave it off for banners that are part of a screen from the start.
   */
  readonly announce?: boolean;
}

/**
 * A coloured notice inside a screen (`.pa-banner`): "Demana el DNI", "Cal un responsable", offline. Errors are an
 * `alert`; the rest a `status`.
 */
export function Banner({
  title,
  detail,
  tone = 'info',
  glyph,
  icon,
  loud = false,
  action,
  style,
  announce: shouldAnnounce = false,
}: BannerProps): ReactNode {
  const { colors } = useTheme();
  useEffect(() => {
    if (shouldAnnounce) announce(detail === undefined ? title : `${title}. ${detail}`, { assertive: tone === 'bad' });
  }, [shouldAnnounce, title, detail, tone]);
  const palette = {
    info: { background: colors.infoBg, accent: colors.infoText },
    warn: { background: colors.warnBg, accent: colors.warnText },
    bad: { background: colors.badBg, accent: colors.badText },
    ok: { background: colors.okBg, accent: colors.okText },
  }[tone];
  return (
    <View
      role={tone === 'bad' ? 'alert' : 'status'}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingVertical: 14,
          paddingHorizontal: 16,
          borderRadius: 22,
          backgroundColor: palette.background,
        },
        style,
      ]}
    >
      {icon ?? (glyph === undefined ? null : <Glyph name={glyph} color={palette.accent} size={loud ? 40 : 26} />)}
      <View style={{ flex: 1, gap: loud ? 4 : 2 }}>
        <Text
          variant={loud ? 'heading' : 'bodyStrong'}
          size={loud ? 24 : 15}
          color={loud ? palette.accent : colors.text}
        >
          {title}
        </Text>
        {detail === undefined ? null : (
          <Text variant="body" size={14} color={colors.text}>
            {detail}
          </Text>
        )}
      </View>
      {action}
    </View>
  );
}

/** Whether going offline has been read out, so each screen's banner doesn't say it again. */
let offlineAnnounced = false;

/**
 * The offline banner (ADR 0007): shown while the device has no network, with how many changes are waiting to be sent.
 * It slides in and out; nothing else on the screen moves abruptly. Losing the connection is read out once.
 */
export function OfflineBanner({ style }: { readonly style?: StyleProp<ViewStyle> }): ReactNode {
  const online = useOnline();
  const pending = usePendingChanges();
  useEffect(() => {
    if (online) {
      offlineAnnounced = false;
    } else if (!offlineAnnounced) {
      offlineAnnounced = true;
      announce(t.connection.offlineBanner);
    }
  }, [online]);
  if (online) return null;
  return (
    <Animated.View entering={listItem.entering} exiting={fade.exiting} layout={listItem.layout} style={style}>
      <Banner
        tone="warn"
        glyph="offline"
        title={t.connection.offlineBanner}
        {...(pending > 0 ? { detail: t.connection.pending(pending) } : {})}
      />
    </Animated.View>
  );
}

const liveLabel: Readonly<Record<LiveStatus, string>> = {
  open: t.connection.online,
  connecting: t.connection.connecting,
  offline: t.connection.offline,
  closed: t.connection.connecting,
};

const liveGlyph: Readonly<Record<LiveStatus, GlyphName>> = {
  open: 'wifi',
  connecting: 'refresh',
  offline: 'offline',
  closed: 'refresh',
};

/** The badge's diameter: the same as the profile button beside it, and a whole tap target. */
export const CONNECTION_BADGE_SIZE = 44;

/** One turn of the «Connectant…» arrows, while it reconnects. */
const SPIN_MS = 1100;

/**
 * The header's connection badge (`.pa-live`, as an icon): Wi-Fi arcs in green when connected, turning arrows in amber
 * while it connects again, struck-through arcs in red with no connection (and the changes waiting to go, counted).
 * It follows the event's live socket, or just the network outside an event. A change pops it and swaps the icon with
 * a fade; a tap (or a long press) says it in words, as a toast, for whoever can't tell by the colour.
 */
export function ConnectionBadge({ eventId }: { readonly eventId?: EventId | undefined }): ReactNode {
  const { colors } = useTheme();
  const online = useOnline();
  const pending = usePendingChanges();
  const live = useLiveStatus(eventId);
  const reduced = useReducedMotion();
  const status: LiveStatus = !online ? 'offline' : eventId === undefined ? 'open' : live;
  const kind = status === 'closed' ? 'connecting' : status;
  const palette =
    kind === 'open'
      ? { background: colors.okBg, foreground: colors.okText }
      : kind === 'offline'
        ? { background: colors.badBg, foreground: colors.badText }
        : { background: colors.warnBg, foreground: colors.warnText };
  const words = !online && pending > 0 ? `${liveLabel[status]} · ${t.connection.pending(pending)}` : liveLabel[status];

  // A pop when the state changes (not on the first draw).
  const [changes, setChanges] = useState(0);
  const lastKindRef = useRef(kind);
  useEffect(() => {
    if (kind !== lastKindRef.current) setChanges((n) => n + 1);
    lastKindRef.current = kind;
  }, [kind]);
  const pop = usePop(changes, 0.12);

  // The arrows turn while it connects; with reduced motion they hold still.
  const turn = useSharedValue(0);
  useEffect(() => {
    if (kind !== 'connecting' || reduced) {
      cancelAnimation(turn);
      turn.set(0);
      return;
    }
    turn.set(withRepeat(withTiming(360, { duration: SPIN_MS, easing: Easing.linear }), -1, false));
  }, [kind, reduced, turn]);
  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${String(turn.get())}deg` }] }));

  const say = (): void => {
    toast.show({ message: words, tone: 'info' });
  };

  return (
    <PressableScale
      onPress={say}
      onLongPress={say}
      accessibilityLabel={words}
      accessibilityHint={t.connection.badgeHint}
      accessibilityLiveRegion="polite"
      scaleTo={0.92}
      // The label is there for screen readers; with the largest text sizes, a long press shows it big (iOS).
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={words}
    >
      <Animated.View
        style={[
          {
            width: CONNECTION_BADGE_SIZE,
            height: CONNECTION_BADGE_SIZE,
            borderRadius: CONNECTION_BADGE_SIZE / 2,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: palette.background,
          },
          pop,
        ]}
      >
        <Animated.View
          key={kind}
          entering={fade.entering}
          exiting={fade.exiting}
          style={kind === 'connecting' ? spin : undefined}
        >
          <Glyph name={liveGlyph[status]} color={palette.foreground} size={22} />
        </Animated.View>
        {kind === 'offline' && pending > 0 ? (
          <Badge count={pending} style={{ position: 'absolute', top: -4, right: -6 }} />
        ) : null}
      </Animated.View>
    </PressableScale>
  );
}
