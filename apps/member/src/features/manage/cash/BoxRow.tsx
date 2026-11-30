import type { ReactNode } from 'react';
import { View } from 'react-native';

import { boxShadow } from '@comandes/theme';

import { useTheme } from '@/theme';
import { Glyph, Pill, PressableScale, Text } from '@/ui';

import type { CashBox } from '../data/types.ts';
import { differenceLabel, differenceOf } from './count.ts';
import { cashStrings as c } from './strings.ts';

/** Whether a box had any cash at all: a float, a payment or a refund. One without needs no count. */
export function hasActivity(box: CashBox): boolean {
  return box.floatCents !== undefined || box.paymentsCents > 0 || box.refundsCents > 0;
}

/** The difference pill of a counted box: «Quadra» green, «Sobren» amber, «Falten» red. */
export function DifferencePill({
  differenceCents,
  size,
}: {
  readonly differenceCents: number;
  readonly size?: 'sm' | 'md';
}): ReactNode {
  const gap = differenceOf(differenceCents);
  return (
    <Pill
      label={differenceLabel(gap)}
      tone={gap.kind === 'even' ? 'ok' : gap.kind === 'over' ? 'warn' : 'bad'}
      {...(size === undefined ? {} : { size })}
    />
  );
}

/**
 * One box (CloseEvent.dc.html › `.box`): a dot that turns into a green tick once counted, its name, its kind and
 * what it should hold, the count and its difference, and «Comptar» or «Revisar».
 */
export function BoxRow({
  box,
  onPress,
  footer,
}: {
  readonly box: CashBox;
  readonly onPress?: () => void;
  readonly footer?: ReactNode;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const counted = box.count;
  const kind = c.kind[box.kind];
  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View
        aria-hidden
        style={{
          width: 42,
          height: 42,
          borderRadius: 21,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: counted === undefined ? colors.surface2 : colors.okStrong,
          borderWidth: counted === undefined ? 2 : 0,
          borderColor: colors.line,
        }}
      >
        {counted === undefined ? null : <Glyph name="check" color={colors.onOkStrong} size={20} strokeWidth={3.2} />}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <Text variant="name" size={19}>
          {box.label}
        </Text>
        <Text variant="sub">{c.expectedLine(kind, box.expectedCents)}</Text>
        {counted === undefined ? null : (
          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            <Text variant="bodyStrong" size={14}>
              {c.countedLine(counted.countedCents)}
            </Text>
            <DifferencePill differenceCents={counted.differenceCents} />
          </View>
        )}
      </View>
      {onPress === undefined ? null : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
          <Text variant="bodyStrong" size={14}>
            {counted === undefined ? c.count : c.review}
          </Text>
          <Glyph name="chevronRight" color={colors.text} size={16} />
        </View>
      )}
    </View>
  );
  const shell = { borderRadius: 24, backgroundColor: colors.surface, boxShadow: boxShadow(theme.shadows.card) };
  const label = c.boxAria(
    box.label,
    box.expectedCents,
    counted === undefined
      ? undefined
      : `${c.countedLine(counted.countedCents)}, ${differenceLabel(differenceOf(counted.differenceCents))}`,
  );
  return onPress === undefined ? (
    <View
      style={[shell, { minHeight: 84, gap: 12, paddingVertical: 12, paddingLeft: 12, paddingRight: 14 }]}
      accessible
      accessibilityLabel={label}
    >
      {content}
      {footer}
    </View>
  ) : (
    <View style={shell}>
      <PressableScale
        onPress={onPress}
        scaleTo={0.985}
        accessibilityLabel={label}
        style={{ paddingVertical: 12, paddingLeft: 12, paddingRight: 14, minHeight: 84, justifyContent: 'center' }}
      >
        {content}
      </PressableScale>
      {footer === undefined ? null : <View style={{ paddingHorizontal: 12, paddingBottom: 12 }}>{footer}</View>}
    </View>
  );
}
