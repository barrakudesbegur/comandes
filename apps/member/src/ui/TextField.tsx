import { useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import { t } from '@/strings';
import { useTheme } from '@/theme';

import { Glyph } from './Glyph.tsx';
import { IconButton } from './IconButton.tsx';
import { Text } from './Text.tsx';
import { textStyle } from './typography.ts';

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'placeholderTextColor'> {
  readonly label?: string;
  readonly error?: string;
  readonly hint?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
}

/** A labelled input (`.pa-field`, `.pa-in`): 52 px tall, 18 px corners, a 2 px border that turns to focus colour. */
export function TextField({ label, error, hint, style, onFocus, onBlur, ref, ...input }: TextFieldProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: 6 }, style]}>
      {label === undefined ? null : (
        <Text variant="bodyStrong" size={14}>
          {label}
        </Text>
      )}
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        placeholderTextColor={colors.text3}
        selectionColor={colors.primary}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[
          textStyle('body', 17),
          {
            minHeight: 52,
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderWidth: 2,
            borderRadius: 18,
            borderColor: error !== undefined ? colors.badText : focused ? colors.focus : colors.line,
            backgroundColor: colors.surface,
            color: colors.text,
            outlineWidth: 0,
          },
        ]}
        {...input}
      />
      {error !== undefined ? (
        <Text variant="sub" tone="bad" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint !== undefined ? (
        <Text variant="sub">{hint}</Text>
      ) : null}
    </View>
  );
}

export interface SearchFieldProps extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly style?: StyleProp<ViewStyle>;
}

/** A search box with a magnifier and a clear button. */
export function SearchField({ value, onChangeText, style, placeholder, ...input }: SearchFieldProps): ReactNode {
  const { colors } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          minHeight: 52,
          paddingLeft: 14,
          paddingRight: 4,
          borderWidth: 2,
          borderRadius: 18,
          borderColor: focused ? colors.focus : colors.line,
          backgroundColor: colors.surface,
        },
        style,
      ]}
    >
      <Glyph name="search" color={colors.text3} size={20} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder ?? t.common.search}
        placeholderTextColor={colors.text3}
        selectionColor={colors.primary}
        accessibilityLabel={placeholder ?? t.common.search}
        returnKeyType="search"
        autoCorrect={false}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        style={[textStyle('body', 17), { flex: 1, minHeight: 44, color: colors.text, outlineWidth: 0 }]}
        {...input}
      />
      {value === '' ? null : (
        <IconButton
          glyph="close"
          variant="ghost"
          accessibilityLabel={t.common.clear}
          onPress={() => {
            onChangeText('');
          }}
        />
      )}
    </View>
  );
}
