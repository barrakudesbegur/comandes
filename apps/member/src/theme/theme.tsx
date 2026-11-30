import { createContext, use, useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';

import { motion, radii, sizes, stickerTilt, themes, type Theme, type ThemeName } from '@comandes/theme';

import { applyNativeAppearance, loadThemePreference, saveThemePreference, type ThemePreference } from './preference.ts';

/**
 * Light and dark come from @comandes/theme, the single source of the tokens. Styling is plain StyleSheet plus this
 * context (not Unistyles): no native module or Babel plugin, the same code on web, and the React Compiler memoizes
 * the rest. A theme change re-renders the tree, which happens only when the device or the override flips.
 */
export type { ThemePreference };

export interface AppTheme extends Theme {
  readonly radii: typeof radii;
  readonly sizes: typeof sizes;
  readonly motion: typeof motion;
  readonly stickerTilt: typeof stickerTilt;
  /** Spacing steps, in px: the gaps and paddings the mockups use. */
  readonly space: typeof space;
}

/** The mockups' spacing, so screens share one rhythm. */
const space = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 24, xxxl: 32 } as const;

const appThemes: Readonly<Record<ThemeName, AppTheme>> = {
  light: { ...themes.light, radii, sizes, motion, stickerTilt, space },
  dark: { ...themes.dark, radii, sizes, motion, stickerTilt, space },
};

interface ThemeContextValue {
  readonly theme: AppTheme;
  readonly preference: ThemePreference;
  readonly setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

interface ThemeProviderProps {
  readonly children: ReactNode;
  /** Forces a theme for this subtree, whatever the device or the override say (the component gallery uses it). */
  readonly forced?: ThemeName;
}

export function ThemeProvider({ children, forced }: ThemeProviderProps): ReactNode {
  const scheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>(loadThemePreference);

  useEffect(() => {
    applyNativeAppearance(preference);
  }, [preference]);

  const choose = (next: ThemePreference): void => {
    saveThemePreference(next);
    setPreference(next);
  };

  const followed: ThemeName = preference === 'system' ? (scheme === 'dark' ? 'dark' : 'light') : preference;
  const name = forced ?? followed;
  const value: ThemeContextValue = { theme: appThemes[name], preference, setPreference: choose };
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

/** A subtree in one theme, inside an app that may show the other (the gallery's side-by-side columns). */
export function ThemeScope({ name, children }: { readonly name: ThemeName; readonly children: ReactNode }): ReactNode {
  const parent = useThemeContext();
  const value: ThemeContextValue = { ...parent, theme: appThemes[name] };
  return <ThemeContext value={value}>{children}</ThemeContext>;
}

function useThemeContext(): ThemeContextValue {
  const value = use(ThemeContext);
  if (value === null) throw new Error('useTheme needs a <ThemeProvider> above it');
  return value;
}

export function useTheme(): AppTheme {
  return useThemeContext().theme;
}

export function useThemePreference(): Pick<ThemeContextValue, 'preference' | 'setPreference'> {
  const { preference, setPreference } = useThemeContext();
  return { preference, setPreference };
}

/**
 * Themed styles, created once per theme:
 *
 *     const useStyles = makeStyles((theme) => ({ card: { backgroundColor: theme.colors.surface } }));
 *     const styles = useStyles();
 */
type NamedStyles<T> = { readonly [Key in keyof T]: ViewStyle | TextStyle | ImageStyle };

export function makeStyles<T extends NamedStyles<T>>(factory: (theme: AppTheme) => T & NamedStyles<T>): () => T {
  const cache = new WeakMap<AppTheme, T>();
  return function useStyles(): T {
    const theme = useTheme();
    const cached = cache.get(theme);
    if (cached !== undefined) return cached;
    const created = StyleSheet.create(factory(theme));
    cache.set(theme, created);
    return created;
  };
}
