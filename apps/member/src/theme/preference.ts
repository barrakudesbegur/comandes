import { Appearance, Platform } from 'react-native';
import { z } from 'zod';

import { readString, storage, storageKeys } from '@/platform/storage';

/**
 * The per-device theme override, set in Jo (screens.md › Light and dark themes). It's kept on this device only, so a
 * bar tablet can stay dark in a dark tent while members' phones follow their own setting.
 */
export const ThemePreference = z.enum(['system', 'light', 'dark']);
export type ThemePreference = z.output<typeof ThemePreference>;

export function loadThemePreference(): ThemePreference {
  return readString(storageKeys.themePreference, ThemePreference) ?? 'system';
}

export function saveThemePreference(preference: ThemePreference): void {
  storage.set(storageKeys.themePreference, preference);
  applyNativeAppearance(preference);
}

/**
 * Native views the app doesn't draw (the keyboard, alerts, form sheets, the status bar's default) follow the app's
 * colour scheme only if React Native is told about the override. The web has nothing to tell.
 */
export function applyNativeAppearance(preference: ThemePreference): void {
  if (Platform.OS === 'web') return;
  Appearance.setColorScheme(preference === 'system' ? 'unspecified' : preference);
}
