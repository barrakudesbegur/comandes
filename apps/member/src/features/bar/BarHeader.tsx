import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { boxShadow } from '@comandes/theme';

import { springs } from '@/motion';
import { fontFamily, useTheme } from '@/theme';
import { Button, Glyph, IconButton, PressableScale, Text } from '@/ui';

import type { BarConnection } from './device.tsx';
import { tb } from './strings.ts';

/**
 * The bar view's header (BarView › `.hdr`): the event, the station's name big, who is acting, the «Comandes de
 * clients» switch, the connection, «Cercar», «Estoc», «Cobrades» and «Venda».
 */
export interface BarHeaderProps {
  readonly eyebrow: string | undefined;
  readonly station: string;
  /**
   * Before the station's name, at every width: the way back out («Sortir») on someone's own phone or tablet, where
   * people look for it first.
   */
  readonly leading?: ReactNode;
  /** The acting member chip on a shared device; other things (station change, «Fer-la compartida») otherwise. */
  readonly left?: ReactNode;
  readonly ordering: { readonly paused: boolean; readonly onPress: () => void } | undefined;
  readonly connection: BarConnection;
  readonly onSale: (() => void) | undefined;
  /** «Cercar»: any order of the event, and where it is now (docs/plan-order-finder.md). */
  readonly onFind?: (() => void) | undefined;
  /** «Cobrades»: the orders and sales this station took money for, to refund one. */
  readonly onPaid?: (() => void) | undefined;
  /** «Estoc»: the shared counts (the Nestea cans), for a manager; a shared tablet asks for one first. */
  readonly onStock?: (() => void) | undefined;
  /** «Menú»: prices and availability («Esgotat») of the menu's products, for a manager; a shared tablet asks a PIN. */
  readonly onMenu?: (() => void) | undefined;
  readonly compact: boolean;
  /**
   * A phone's width: two rows, the station and who's acting on top, the actions below, with «Estoc», «Menú» and
   * «Cobrades» as icons.
   */
  readonly narrow?: boolean;
}

export function BarHeader({
  eyebrow,
  station,
  leading,
  left,
  ordering,
  connection,
  onSale,
  onFind,
  onPaid,
  onStock,
  onMenu,
  compact,
  narrow = false,
}: BarHeaderProps): ReactNode {
  if (narrow) {
    return (
      <NarrowHeader
        eyebrow={eyebrow}
        station={station}
        leading={leading}
        left={left}
        ordering={ordering}
        connection={connection}
        onSale={onSale}
        onFind={onFind}
        onPaid={onPaid}
        onStock={onStock}
        onMenu={onMenu}
      />
    );
  }
  return (
    <View
      style={{
        minHeight: 84,
        flexDirection: 'row',
        flexWrap: compact ? 'wrap' : 'nowrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 22,
        paddingVertical: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20, flexShrink: 1 }}>
        {leading}
        <View style={{ flexShrink: 1 }}>
          {eyebrow === undefined ? null : (
            <Text variant="sub" numberOfLines={1}>
              {eyebrow}
            </Text>
          )}
          <Text
            variant="title"
            size={34}
            accessibilityRole="header"
            numberOfLines={1}
            style={{ fontFamily: fontFamily('display', 800), lineHeight: 38 }}
          >
            {station}
          </Text>
        </View>
        {left}
      </View>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          // On a small tablet the actions go on a second row rather than run off the edge, as «Venda» did.
          ...(compact ? { maxWidth: '100%' } : {}),
        }}
      >
        {ordering === undefined ? null : (
          <OrderingSwitch paused={ordering.paused} onPress={ordering.onPress} compact={compact} />
        )}
        <ConnectionState state={connection} />
        {onFind === undefined ? null : (
          <Button
            label={tb.header.find}
            accessibilityLabel={tb.header.findAria}
            variant="soft"
            icon="search"
            onPress={onFind}
          />
        )}
        {onStock === undefined ? null : (
          <Button
            label={tb.header.stock}
            accessibilityLabel={tb.header.stockAria}
            variant="soft"
            icon="stock"
            onPress={onStock}
          />
        )}
        {onMenu === undefined ? null : (
          <Button
            label={tb.header.menu}
            accessibilityLabel={tb.header.menuAria}
            variant="soft"
            icon="menu"
            onPress={onMenu}
          />
        )}
        {onPaid === undefined ? null : (
          <Button
            label={tb.header.paid}
            accessibilityLabel={tb.header.paidAria}
            variant="soft"
            icon="undo"
            onPress={onPaid}
          />
        )}
        {onSale === undefined ? null : (
          <Button
            label={tb.header.sale}
            accessibilityLabel={tb.header.saleAria}
            variant="primary"
            icon="plusBold"
            onPress={onSale}
            style={{ minWidth: 120 }}
          />
        )}
      </View>
    </View>
  );
}

function NarrowHeader({
  eyebrow,
  station,
  leading,
  left,
  ordering,
  connection,
  onSale,
  onFind,
  onPaid,
  onStock,
  onMenu,
}: Omit<BarHeaderProps, 'compact' | 'narrow'>): ReactNode {
  return (
    <View style={{ gap: 8, paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {leading}
        {left}
        <View style={{ flex: 1, minWidth: 0 }}>
          {eyebrow === undefined ? null : (
            <Text variant="sub" numberOfLines={1}>
              {eyebrow}
            </Text>
          )}
          <Text
            variant="title"
            size={26}
            accessibilityRole="header"
            numberOfLines={1}
            style={{ fontFamily: fontFamily('display', 800), lineHeight: 30 }}
          >
            {station}
          </Text>
        </View>
        <ConnectionState state={connection} dotOnly />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        {ordering === undefined ? null : <OrderingSwitch paused={ordering.paused} onPress={ordering.onPress} compact />}
        <View style={{ flex: 1 }} />
        {onFind === undefined ? null : (
          <IconButton glyph="search" variant="soft" accessibilityLabel={tb.header.findAria} onPress={onFind} />
        )}
        {onStock === undefined ? null : (
          <IconButton glyph="stock" variant="soft" accessibilityLabel={tb.header.stockAria} onPress={onStock} />
        )}
        {onMenu === undefined ? null : (
          <IconButton glyph="menu" variant="soft" accessibilityLabel={tb.header.menuAria} onPress={onMenu} />
        )}
        {onPaid === undefined ? null : (
          <IconButton glyph="undo" variant="soft" accessibilityLabel={tb.header.paidAria} onPress={onPaid} />
        )}
        {onSale === undefined ? null : (
          <Button
            label={tb.header.sale}
            accessibilityLabel={tb.header.saleAria}
            variant="primary"
            size="sm"
            icon="plusBold"
            onPress={onSale}
          />
        )}
      </View>
    </View>
  );
}

/** «Comandes de clients: obertes» with a lock and a switch (`.switch`): only managers, with their PIN. */
function OrderingSwitch({
  paused,
  onPress,
  compact,
}: {
  readonly paused: boolean;
  readonly onPress: () => void;
  readonly compact: boolean;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const knob = useSharedValue(paused ? 0 : 1);
  useEffect(() => {
    knob.set(withSpring(paused ? 0 : 1, springs.snappy));
  }, [knob, paused]);
  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: knob.get() * 18 }] }));
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityState={{ checked: !paused }}
      accessibilityLabel={tb.ordering.label}
      accessibilityHint={tb.ordering.hint}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        minHeight: 52,
        paddingLeft: 16,
        paddingRight: 8,
        borderRadius: 999,
        backgroundColor: paused ? colors.warnBg : colors.surface,
        boxShadow: boxShadow(theme.shadows.small),
      }}
    >
      <Glyph name="lock" color={colors.text} size={18} />
      <Text variant="bodyStrong" numberOfLines={1}>
        {compact ? '' : `${tb.ordering.label}: `}
        <Text variant="bodyStrong" style={{ fontFamily: fontFamily('body', 800) }}>
          {paused ? tb.ordering.paused : tb.ordering.open}
        </Text>
      </Text>
      <View
        style={{
          width: 50,
          height: 32,
          borderRadius: 999,
          justifyContent: 'center',
          paddingHorizontal: 4,
          backgroundColor: paused ? colors.text3 : colors.okStrong,
        }}
      >
        <Animated.View
          style={[
            {
              width: 24,
              height: 24,
              borderRadius: 12,
              backgroundColor: colors.surface,
              boxShadow: boxShadow(theme.shadows.small),
            },
            knobStyle,
          ]}
        />
      </View>
    </PressableScale>
  );
}

/** «Connectat» in green, «Reconnectant…» in amber, «Sense connexió» in red (`.conn`). */
export function ConnectionState({
  state,
  dotOnly = false,
}: {
  readonly state: BarConnection;
  /** Just the coloured dot, where there's no room for the words (a phone); screen readers still get them. */
  readonly dotOnly?: boolean;
}): ReactNode {
  const { colors } = useTheme();
  const palette = {
    open: { background: colors.okBg, foreground: colors.okText, dot: colors.okStrong, label: tb.connection.online },
    reconnecting: {
      background: colors.warnBg,
      foreground: colors.warnText,
      dot: colors.warnText,
      label: tb.connection.reconnecting,
    },
    offline: {
      background: colors.badBg,
      foreground: colors.badText,
      dot: colors.badText,
      label: tb.connection.offline,
    },
  }[state];
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      {...(dotOnly ? { accessibilityLabel: palette.label } : {})}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        minHeight: 36,
        paddingLeft: 12,
        paddingRight: dotOnly ? 12 : 14,
        borderRadius: 999,
        backgroundColor: palette.background,
      }}
    >
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          backgroundColor: palette.dot,
          outlineColor: colors.surface,
          outlineWidth: 3,
          outlineStyle: 'solid',
        }}
      />
      {dotOnly ? null : (
        <Text variant="bodyStrong" size={14} color={palette.foreground}>
          {palette.label}
        </Text>
      )}
    </View>
  );
}
