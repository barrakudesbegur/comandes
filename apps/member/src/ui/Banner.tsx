import { useEffect, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { EventId } from '@comandes/domain';

import { useLiveStatus, useOnline, usePendingChanges, type LiveStatus } from '@/api';
import { fade, listItem } from '@/motion';
import { announce } from '@/platform/announce';
import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph, type GlyphName } from './Glyph.tsx';
import { Text } from './Text.tsx';

export type BannerTone = 'info' | 'warn' | 'bad' | 'ok';

export interface BannerProps {
  readonly title: string;
  readonly detail?: string;
  readonly tone?: BannerTone;
  readonly glyph?: GlyphName;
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
      {glyph === undefined ? null : <Glyph name={glyph} color={palette.accent} size={loud ? 40 : 26} />}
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

/**
 * The header's connection pill (`.pa-live`): «Connectat» in green with a dot, «Connectant…» in amber, «Sense
 * connexió» in red. It follows the event's live socket, or just the network outside an event.
 */
export function ConnectionPill({ eventId }: { readonly eventId?: EventId | undefined }): ReactNode {
  const { colors } = useTheme();
  const online = useOnline();
  const live = useLiveStatus(eventId);
  const status: LiveStatus = !online ? 'offline' : eventId === undefined ? 'open' : live;
  const palette =
    status === 'open'
      ? { background: colors.okBg, foreground: colors.okText, dot: colors.okStrong }
      : status === 'offline'
        ? { background: colors.badBg, foreground: colors.badText, dot: colors.badText }
        : { background: colors.warnBg, foreground: colors.warnText, dot: colors.warnText };
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 6,
        paddingLeft: 10,
        paddingRight: 12,
        borderRadius: 999,
        backgroundColor: palette.background,
      }}
    >
      <View
        style={{
          width: 9,
          height: 9,
          borderRadius: 5,
          backgroundColor: palette.dot,
          outlineColor: colors.surface,
          outlineWidth: 3,
          outlineStyle: 'solid',
        }}
      />
      <Text variant="label" size={12.5} color={palette.foreground}>
        {liveLabel[status]}
      </Text>
    </View>
  );
}
