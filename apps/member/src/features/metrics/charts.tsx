import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';

import { springs } from '@/motion';
import { useTheme } from '@/theme';
import { Pill, readAs, Text } from '@/ui';

import { barWidths, percentLabel, shares, type CollaboratorFigure } from './format.ts';

/**
 * The metrics' charts (Metrics.dc.html), kept honest and simple: horizontal bars measured from zero on a grey track,
 * every bar labelled with its value, one hue (the theme's grape) so colour never has to be decoded, and figures in
 * the text colours, never the bar's. Light and dark come from the theme tokens.
 */

const BAR = 14;

/** A block of the split bar prints its share inside only from this share up; below, the legend says it. */
const LABEL_MIN_SHARE = 12;

/** A bar growing to its length with a quick spring (none with reduced motion). */
function Fill({ width }: { readonly width: number }): ReactNode {
  const { colors } = useTheme();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withSpring(width, springs.gentle));
  }, [progress, width]);
  const style = useAnimatedStyle(() => ({ width: `${String(progress.get())}%` }));
  return <Animated.View style={[{ height: BAR, borderRadius: 999, backgroundColor: colors.primary }, style]} />;
}

function Track({ width }: { readonly width: number }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      aria-hidden
      style={{ flex: 1, minWidth: 0, height: BAR, borderRadius: 999, backgroundColor: colors.surface2 }}
    >
      {width > 0 ? <Fill width={width} /> : null}
    </View>
  );
}

export interface BarRow {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  /** What the bar's end says: «812,50 €», «214». */
  readonly valueLabel: string;
  /** Grey, right of the label: a share («39%») or a detail. */
  readonly aside?: string;
  /** A sticker before the row (top entries). */
  readonly leading?: ReactNode;
  /** A grey line under the bar. */
  readonly note?: string;
}

/** Bars, one per row, each measured against the longest (`.bars`). */
export function BarList({ rows, gap = 12 }: { readonly rows: readonly BarRow[]; readonly gap?: number }): ReactNode {
  const widths = barWidths(rows.map((row) => row.value));
  return (
    <View style={{ gap }} accessibilityRole="list">
      {rows.map((row, index) => (
        <View
          key={row.key}
          {...readAs([row.label, row.valueLabel, row.aside].filter((part) => part !== undefined).join(', '))}
          style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}
        >
          {row.leading}
          <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <Text
                variant={row.leading === undefined ? 'bodyStrong' : 'name'}
                size={row.leading === undefined ? 14 : 16}
                numberOfLines={1}
                style={{ flexShrink: 1 }}
              >
                {row.label}
              </Text>
              {row.aside === undefined ? null : (
                <Text variant="label" tone="secondary" size={14}>
                  {row.aside}
                </Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Track width={widths[index] ?? 0} />
              <Text variant="amount" size={16} style={{ minWidth: 40, textAlign: 'right' }} numberOfLines={1}>
                {row.valueLabel}
              </Text>
            </View>
            {row.note === undefined ? null : <Text variant="sub">{row.note}</Text>}
          </View>
        </View>
      ))}
    </View>
  );
}

export interface SplitPart {
  readonly key: string;
  readonly label: string;
  readonly value: number;
}

/**
 * One whole split in two or three parts (`.stack`): customer against member orders. Widths follow the values, each
 * part prints its share inside when there's room, and a legend names the parts with their shares and counts.
 */
export function SplitBar({
  parts,
  legend,
}: {
  readonly parts: readonly SplitPart[];
  /** The legend's line for a part. `share` is given only when its block is too narrow to print it. */
  readonly legend: (part: SplitPart, share: string | undefined) => string;
}): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const percents = shares(parts.map((part) => part.value));
  const fills = [colors.primary, colors.primarySoft, colors.catCard] as const;
  const inks = [colors.onPrimary, colors.text, colors.text] as const;
  const visible = parts
    .map((part, index) => ({ part, share: percents[index] ?? 0, index }))
    .filter((item) => item.share > 0);
  return (
    <View style={{ gap: 12 }}>
      <View
        aria-hidden
        style={{
          flexDirection: 'row',
          gap: 3,
          height: 42,
          padding: 3,
          borderRadius: 999,
          backgroundColor: colors.surface,
          borderWidth: 2,
          borderColor: colors.primary,
        }}
      >
        {visible.map(({ part, share, index }, position) => (
          <View
            key={part.key}
            style={{
              flexGrow: share,
              flexBasis: 0,
              justifyContent: 'center',
              alignItems: position === 0 ? 'flex-start' : 'flex-end',
              paddingHorizontal: 12,
              borderTopLeftRadius: position === 0 ? 999 : 8,
              borderBottomLeftRadius: position === 0 ? 999 : 8,
              borderTopRightRadius: position === visible.length - 1 ? 999 : 8,
              borderBottomRightRadius: position === visible.length - 1 ? 999 : 8,
              backgroundColor: fills[index % fills.length],
            }}
          >
            {share >= LABEL_MIN_SHARE ? (
              <Text variant="bodyStrong" color={inks[index % inks.length] ?? colors.text} numberOfLines={1}>
                {percentLabel(share)}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
      <View style={{ gap: 7 }} accessibilityRole="list">
        {parts.map((part, index) => (
          <View key={part.key} accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <View
              aria-hidden
              style={{
                width: 18,
                height: 18,
                borderRadius: 6,
                backgroundColor: fills[index % fills.length],
                borderWidth: index === 0 ? 0 : 2,
                borderColor: colors.primary,
              }}
            />
            <Text variant="bodyStrong" size={14} style={{ flex: 1 }}>
              {legend(part, (percents[index] ?? 0) >= LABEL_MIN_SHARE ? undefined : percentLabel(percents[index] ?? 0))}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** A big figure with its label and a grey hint (`.lab`, `.fig`, `.hint`). */
export function Figure({
  label,
  value,
  hint,
  size = 44,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint?: string;
  readonly size?: number;
  readonly tone?: 'warn' | 'bad' | 'ok';
}): ReactNode {
  return (
    <View {...readAs([label, value, hint].filter((part) => part !== undefined).join(', '))} style={{ gap: 4 }}>
      <Text variant="label">{label}</Text>
      <Text
        variant="amount"
        size={size}
        {...(tone === undefined ? {} : { tone })}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>
      {hint === undefined ? null : <Text variant="sub">{hint}</Text>}
    </View>
  );
}

/** A two-column line of a summary (`.rep li`, `.recon li`): a label and its figure, with an optional strong total. */
export function SummaryLine({
  label,
  value,
  strong = false,
  tone,
  detail,
}: {
  readonly label: string;
  readonly value: string;
  readonly strong?: boolean;
  readonly tone?: 'bad' | 'warn' | 'ok';
  readonly detail?: string;
}): ReactNode {
  return (
    <View
      {...readAs(`${label}: ${value}`)}
      style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 28 }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text variant={strong ? 'bodyStrong' : 'body'} size={14} tone={strong ? 'default' : 'secondary'}>
          {label}
        </Text>
        {detail === undefined ? null : <Text variant="caption">{detail}</Text>}
      </View>
      <Text variant="amount" size={16} {...(tone === undefined ? {} : { tone })}>
        {value}
      </Text>
    </View>
  );
}

/**
 * One collaborator in the figures: name and what they do, the units given and how their allowance stands (in the
 * warning or the bad tone once used up or past it), and the value or the units on the right.
 */
export function CollaboratorRow({ figure }: { readonly figure: CollaboratorFigure }): ReactNode {
  const tone = figure.tone === 'bad' ? 'bad' : figure.tone === 'warn' ? 'warn' : undefined;
  return (
    <View {...readAs(figure.aria)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 }}>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <Text variant="bodyStrong" size={15} numberOfLines={1} style={{ flexShrink: 1 }}>
            {figure.name}
          </Text>
          {figure.kind === undefined ? null : <Pill label={figure.kind} tone="info" />}
        </View>
        <Text variant="caption" {...(tone === undefined ? {} : { tone })}>
          {figure.detail}
        </Text>
      </View>
      <Text variant="amount" size={16}>
        {figure.value}
      </Text>
    </View>
  );
}
