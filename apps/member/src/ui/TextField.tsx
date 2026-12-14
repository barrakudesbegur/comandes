import { useEffect, useId, useState, type ComponentRef, type ReactNode, type Ref } from 'react';
import { Platform, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';

import type { Colors } from '@comandes/theme';

import { announce } from '@/platform/announce';
import { t } from '@/strings';
import { fieldBorder, useTheme } from '@/theme';

import { Button } from './Button.tsx';
import { Glyph } from './Glyph.tsx';
import { IconButton } from './IconButton.tsx';
import { Text } from './Text.tsx';
import { textStyle } from './typography.ts';

/**
 * Fields draw their own focus: one indicator, on the field's edge, from the theme. The input inside never shows the
 * browser's ring (a blue box inside the field, on the web): an `auto` outline ignores a zero width, so the style is set
 * too. WCAG 2.4.7 and 2.4.13: at least 2 px around the whole field, in `focus`, which contrasts 3:1 with the page.
 * Buttons (PressableScale) use it as well, under their own ring.
 */
export const NO_BROWSER_RING = { outlineStyle: 'solid', outlineWidth: 0 } as const;

/** The field's border and a ring just outside it, in `focus` while focused (4 pt in all); nothing otherwise. */
export function fieldRing(colors: Pick<Colors, 'focus'>, focused: boolean) {
  return focused
    ? ({ outlineColor: colors.focus, outlineWidth: 2, outlineStyle: 'solid', outlineOffset: 0 } as const)
    : NO_BROWSER_RING;
}

export interface TextFieldProps extends Omit<TextInputProps, 'style' | 'placeholderTextColor'> {
  readonly label?: string;
  readonly error?: string;
  readonly hint?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly ref?: Ref<ComponentRef<typeof TextInput>>;
}

/**
 * A labelled input (`.pa-field`, `.pa-in`): 52 px tall, 18 px corners, a 2 px border that turns to focus colour.
 *
 * Screen readers hear the label once, as the field's name, with the hint or the error after it (`accessibilityHint`
 * on native; `aria-describedby` and `aria-invalid` on the web). A new error is read out: from its live region on
 * Android and the web, and told to VoiceOver.
 */
export function TextField({ label, error, hint, style, onFocus, onBlur, ref, ...input }: TextFieldProps): ReactNode {
  const theme = useTheme();
  const { colors } = theme;
  const [focused, setFocused] = useState(false);
  const noteId = useId();
  const note = error ?? hint;
  useEffect(() => {
    if (error !== undefined) announce(error, { liveRegion: true });
  }, [error]);
  // React Native has no describedby or invalid; react-native-web passes them to the <input>.
  const webSemantics =
    Platform.OS === 'web'
      ? { ...(note === undefined ? {} : { 'aria-describedby': noteId }), 'aria-invalid': error !== undefined }
      : {};
  return (
    <View style={style}>
      {label === undefined ? null : (
        // The field itself carries the label, so this one is only seen.
        <Text variant="bodyStrong" size={14} aria-hidden style={{ marginBottom: 6 }}>
          {label}
        </Text>
      )}
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        {...(note === undefined || Platform.OS === 'web' ? {} : { accessibilityHint: note })}
        {...webSemantics}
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
            borderColor: error !== undefined ? colors.badText : focused ? colors.focus : fieldBorder(colors),
            backgroundColor: colors.surface,
            color: colors.text,
            ...fieldRing(colors, focused),
          },
        ]}
        {...input}
      />
      {/* Always there, so an error added to it is read (Android, web). */}
      <View collapsable={false} accessibilityLiveRegion="polite">
        {note === undefined ? null : (
          <Text
            variant="sub"
            nativeID={noteId}
            style={{ marginTop: 6 }}
            {...(error === undefined ? {} : { tone: 'bad' as const })}
          >
            {note}
          </Text>
        )}
      </View>
    </View>
  );
}

export interface SearchFieldProps extends Omit<TextInputProps, 'style' | 'value' | 'onChangeText'> {
  readonly value: string;
  readonly onChangeText: (text: string) => void;
  readonly style?: StyleProp<ViewStyle>;
}

/** A search box with a magnifier and a clear button (a ringed ✕, «Esborrar el text»). */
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
          borderColor: focused ? colors.focus : fieldBorder(colors),
          backgroundColor: colors.surface,
          ...fieldRing(colors, focused),
        },
        style,
      ]}
    >
      {/* Never squeezed: a web input won't shrink below its own width unless told (`minWidth: 0`, below). */}
      <View style={{ flexShrink: 0 }}>
        <Glyph name="search" color={colors.text3} size={20} />
      </View>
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
        style={[textStyle('body', 17), { flex: 1, minWidth: 0, minHeight: 44, color: colors.text, ...NO_BROWSER_RING }]}
        {...input}
      />
      {value === '' ? null : (
        // A ringed ✕, quieter than a screen's own ✕ or «Tancar» beside the box: this one only empties it.
        <IconButton
          glyph="clear"
          variant="ghost"
          accessibilityLabel={t.common.clearText}
          onPress={() => {
            onChangeText('');
          }}
        />
      )}
    </View>
  );
}

/**
 * Beside a search box that took over a toolbar (Nova's menu, Comandes): the way out, in words, «Tancar», so it never
 * reads as the box's own ✕, which only empties it.
 */
export function SearchCloseButton({
  onPress,
  accessibilityLabel,
}: {
  readonly onPress: () => void;
  readonly accessibilityLabel: string;
}): ReactNode {
  return (
    <Button
      label={t.common.close}
      accessibilityLabel={accessibilityLabel}
      variant="plain"
      size="sm"
      onPress={onPress}
    />
  );
}
