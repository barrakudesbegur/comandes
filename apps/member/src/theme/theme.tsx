import { createContext, use, useState, type ReactNode } from 'react';
import { StyleSheet, useColorScheme, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';

import { radii, sizes, themes, type Theme, type ThemeName } from '@comandes/theme';

/**
 * Light and dark come from @comandes/theme, the single source of the tokens. Styling is plain StyleSheet plus this
 * context (not Unistyles): no native module or Babel plugin, the same code on web, and the React Compiler memoizes
 * the rest. A theme change re-renders the tree, which happens only when the device or the override flips.
 */
export type ThemePreference = 'system' | ThemeName;

export interface AppTheme extends Theme {
  readonly radii: typeof radii;
  readonly sizes: typeof sizes;
}

const appThemes: Readonly<Record<ThemeName, AppTheme>> = {
  light: { ...themes.light, radii, sizes },
  dark: { ...themes.dark, radii, sizes },
};

interface ThemeContextValue {
  readonly theme: AppTheme;
  readonly preference: ThemePreference;
  readonly setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

interface ThemeProviderProps {
  readonly children: ReactNode;
  /** The override kept on this device ("Jo"), once the app has loaded it. Follows the device by default. */
  readonly initialPreference?: ThemePreference;
}

export function ThemeProvider({ children, initialPreference = 'system' }: ThemeProviderProps): ReactNode {
  const scheme = useColorScheme();
  const [preference, setPreference] = useState<ThemePreference>(initialPreference);
  const name: ThemeName = preference === 'system' ? (scheme === 'dark' ? 'dark' : 'light') : preference;
  const value: ThemeContextValue = { theme: appThemes[name], preference, setPreference };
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
