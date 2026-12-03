import type { ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { listItem } from '@/motion';
import { useTheme } from '@/theme';
import { Button, Glyph, PressableScale, Text } from '@/ui';

import type { BarConnection, BarDemo } from './device.tsx';
import { tb } from './strings.ts';

/**
 * Above the queue (BarView › `.q-head`): «Per fer · 6 tiquets · les més antigues primer», and, while the socket is
 * down, the reconnecting banner. The banner sits in this row, beside the title, so it never covers a ticket: the
 * queue stays readable and usable while it reconnects (ADR 0007).
 */
export function QueueHead({
  inset = 22,
  count,
  connection,
  pending,
  onReconnect,
  demo,
}: {
  /** The space on its left, the queue's: less on a phone. */
  readonly inset?: number;
  readonly count: number;
  readonly connection: BarConnection;
  readonly pending: number;
  readonly onReconnect: () => void;
  readonly demo: BarDemo | undefined;
}): ReactNode {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingTop: 4,
        paddingBottom: 12,
        paddingLeft: inset,
        paddingRight: Math.min(18, inset),
        minHeight: 60,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12, flexShrink: 1 }}>
        <Text variant="heading" size={28} accessibilityRole="header">
          {tb.queue.title}
        </Text>
        <Text variant="bodyStrong" tone="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
          {`${tb.queue.count(count)} · ${tb.queue.oldestFirst}`}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {connection === 'open' ? null : (
          <Animated.View entering={listItem.entering} exiting={listItem.exiting}>
            <ReconnectBanner connection={connection} pending={pending} onReconnect={onReconnect} />
          </Animated.View>
        )}
        {demo === undefined ? null : <DemoControls demo={demo} />}
      </View>
    </View>
  );
}

function ReconnectBanner({
  connection,
  pending,
  onReconnect,
}: {
  readonly connection: Exclude<BarConnection, 'open'>;
  readonly pending: number;
  readonly onReconnect: () => void;
}): ReactNode {
  const { colors } = useTheme();
  const offline = connection === 'offline';
  const detail =
    pending > 0
      ? tb.connection.pending(pending)
      : offline
        ? tb.connection.offlineDetail
        : tb.connection.reconnectingDetail;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 48,
        paddingLeft: 14,
        paddingRight: 6,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: offline ? colors.badBg : colors.warnBg,
        maxWidth: 560,
      }}
    >
      <Glyph name="offline" color={offline ? colors.badText : colors.warnText} size={22} />
      <View style={{ flexShrink: 1 }}>
        <Text variant="bodyStrong" color={offline ? colors.badText : colors.warnText} numberOfLines={1}>
          {offline ? tb.connection.offline : tb.connection.reconnecting}
        </Text>
        <Text variant="sub" color={colors.text} numberOfLines={1}>
          {detail}
        </Text>
      </View>
      {offline ? null : <Button label={tb.connection.retry} variant="plain" size="sm" onPress={onReconnect} />}
    </View>
  );
}

/** The demo's buttons (dashed, like the mockup's «Simular nova comanda»): never in a real event. */
function DemoControls({ demo }: { readonly demo: BarDemo }): ReactNode {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <DashedButton label={tb.queue.simulate} glyph="plus" onPress={demo.simulateOrder} />
      <DashedButton
        label={demo.connected ? tb.demo.dropConnection : tb.demo.restoreConnection}
        glyph="offline"
        onPress={() => {
          demo.setConnected(!demo.connected);
        }}
      />
    </View>
  );
}

function DashedButton({
  label,
  glyph,
  onPress,
}: {
  readonly label: string;
  readonly glyph: 'plus' | 'offline';
  readonly onPress: () => void;
}): ReactNode {
  const { colors } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={label}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        minHeight: 44,
        paddingHorizontal: 16,
        borderRadius: 999,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: colors.text3,
      }}
    >
      <Glyph name={glyph} color={colors.text2} size={16} />
      <Text variant="bodyStrong" size={14} tone="secondary">
        {label}
      </Text>
    </PressableScale>
  );
}
