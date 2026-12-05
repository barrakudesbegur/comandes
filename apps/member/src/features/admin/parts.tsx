import type { UseQueryResult } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { cents, formatEur, parseEur, type Cents } from '@comandes/domain';

import { errorMessage, isApiError } from '@/api';
import { fade } from '@/motion';
import { haptics } from '@/platform/haptics';
import { useHoldUpdates } from '@/platform/update-holds';
import { useTheme } from '@/theme';
import { Banner, Button, Card, Chip, Skeleton, Text, TextField, toast } from '@/ui';

import { a } from './strings.ts';

/** Pieces admin's screens share: loading and failure states, a secret shown once, chip pickers, money fields. */

/** A query's loading skeleton or its failure (with «Tornar-ho a provar»); the children once it has data. */
export function Loaded<T>({
  query,
  children,
  lines = 3,
}: {
  readonly query: UseQueryResult<T>;
  readonly children: (data: T) => ReactNode;
  readonly lines?: number;
}): ReactNode {
  if (query.data !== undefined) {
    return <Animated.View entering={fade.entering}>{children(query.data)}</Animated.View>;
  }
  if (query.isError) {
    const error: unknown = query.error;
    return (
      <Banner
        tone="bad"
        glyph="warning"
        title={a.failed}
        {...(isApiError(error) ? { detail: errorMessage(error) } : {})}
        action={
          <Button
            label={a.retry}
            size="sm"
            variant="plain"
            onPress={() => {
              void query.refetch();
            }}
          />
        }
      />
    );
  }
  return (
    <View style={{ gap: 10 }}>
      {Array.from({ length: lines }, (_, index) => (
        <Skeleton key={index} height={64} radius={22} />
      ))}
    </View>
  );
}

/** Copies text where the platform lets us (the web); elsewhere the text is selectable for a long press. */
export function copyText(text: string): void {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return;
  navigator.clipboard.writeText(text).then(
    () => {
      haptics.success();
      toast.show({ message: a.copied });
    },
    () => undefined,
  );
}

/** A key or secret, in a monospace well, with «Copiar» on the web. */
export function KeyText({ value, label }: { readonly value: string; readonly label: string }): ReactNode {
  const { colors } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingLeft: 14,
        paddingRight: 6,
        paddingVertical: 6,
        borderRadius: 16,
        backgroundColor: colors.surface2,
      }}
    >
      <Text
        selectable
        accessibilityLabel={label}
        style={{ flex: 1, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 14 }}
      >
        {value}
      </Text>
      {Platform.OS === 'web' ? (
        <Button
          label={a.copy}
          size="sm"
          variant="plain"
          icon="copy"
          onPress={() => {
            copyText(value);
          }}
        />
      ) : null}
    </View>
  );
}

/** A secret shown once (a new secret key, a webhook's signing secret), with a clear warning. */
export function SecretOnce({
  title,
  secret,
  onDone,
}: {
  readonly title: string;
  readonly secret: string;
  readonly onDone: () => void;
}): ReactNode {
  return (
    <Card padding={16} style={{ gap: 12 }}>
      <Text variant="h">{title}</Text>
      <Banner tone="warn" glyph="warning" title={a.apiClients.secretOnce} />
      <KeyText value={secret} label={title} />
      <Button label={a.apiClients.secretKept} variant="primary" icon="check" onPress={onDone} />
    </Card>
  );
}

export interface ChoiceOption<V extends string> {
  readonly value: V;
  readonly label: string;
}

/** A row of chips to pick one value from. */
export function ChoiceChips<V extends string>({
  options,
  value,
  onChange,
  style,
}: {
  readonly options: readonly ChoiceOption<V>[];
  readonly value: V | undefined;
  readonly onChange: (value: V) => void;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]} accessibilityRole="radiogroup">
      {options.map((option) => (
        <Chip
          key={option.value}
          label={option.label}
          variant="soft"
          selected={option.value === value}
          onPress={() => {
            onChange(option.value);
          }}
        />
      ))}
    </View>
  );
}

/** A row of chips to pick several values from. */
export function MultiChips<V extends string>({
  options,
  values,
  onChange,
}: {
  readonly options: readonly ChoiceOption<V>[];
  readonly values: readonly V[];
  readonly onChange: (values: V[]) => void;
}): ReactNode {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((option) => {
        const on = values.includes(option.value);
        return (
          <Chip
            key={option.value}
            label={option.label}
            variant="soft"
            selected={on}
            {...(on ? { glyph: 'check' as const } : {})}
            onPress={() => {
              onChange(on ? values.filter((value) => value !== option.value) : [...values, option.value]);
            }}
          />
        );
      })}
    </View>
  );
}

/** The text a money field starts with: «2,50». */
export function moneyText(amount: Cents | number | undefined): string {
  if (amount === undefined) return '';
  return formatEur(cents(Math.round(amount)), { symbol: false });
}

/** A field for an amount in euros. `allowNegative` for an option's price change. */
export function MoneyField({
  label,
  value,
  onChange,
  allowNegative = false,
  error,
  style,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (text: string) => void;
  readonly allowNegative?: boolean;
  readonly error?: string;
  readonly style?: StyleProp<ViewStyle>;
}): ReactNode {
  return (
    <TextField
      label={label}
      value={value}
      onChangeText={onChange}
      keyboardType={allowNegative ? 'numbers-and-punctuation' : 'decimal-pad'}
      inputMode="decimal"
      placeholder="0,00"
      {...(error === undefined ? {} : { error })}
      {...(style === undefined ? {} : { style })}
    />
  );
}

/** Reads a money field: cents, or `undefined` if it isn't an amount. A leading «-» or «−» makes it negative. */
export function readMoney(text: string, allowNegative = false): number | undefined {
  const trimmed = text.trim();
  const negative = allowNegative && /^[-−]/u.test(trimmed);
  const amount = parseEur(negative ? trimmed.slice(1) : trimmed);
  if (amount === undefined) return undefined;
  return negative ? amount * -1 : amount;
}

/** A label above its control, for groups that aren't a single TextField. */
export function FieldGroup({
  label,
  children,
  hint,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly hint?: string;
}): ReactNode {
  return (
    <View style={{ gap: 8 }}>
      <Text variant="bodyStrong" size={14}>
        {label}
      </Text>
      {children}
      {hint === undefined ? null : <Text variant="sub">{hint}</Text>}
    </View>
  );
}

/** Local form state with a dirty flag. Unsaved edits hold updates (no reload under them). */
export function useForm<T extends object>(
  initial: T,
): {
  readonly values: T;
  readonly set: <K extends keyof T>(key: K, value: T[K]) => void;
  readonly reset: (next: T) => void;
  readonly dirty: boolean;
} {
  const [state, setState] = useState({ values: initial, dirty: false });
  useHoldUpdates(state.dirty);
  return {
    values: state.values,
    dirty: state.dirty,
    set: (key, value) => {
      setState((current) => ({ values: { ...current.values, [key]: value }, dirty: true }));
    },
    reset: (next) => {
      setState({ values: next, dirty: false });
    },
  };
}
