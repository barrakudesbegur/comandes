import '@/features/mutations';

import { useFonts } from 'expo-font';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider, type Theme } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { type ReactNode, useEffect } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ApiProvider } from '@/api';
import { useAuthStatus } from '@/auth/session';
import { ActingAskHost } from '@/features/bar/ActingMember';
import { ApprovalHost } from '@/features/bar/Approval';
import { configureNotifications } from '@/platform/push';
import { noteActivity, useOverTheAirUpdates } from '@/platform/updates';
import { UpdateBanner } from '@/shell/UpdateBanner';
import { fontAssets, ThemeProvider, useTheme, type AppTheme } from '@/theme';
import { DialogHost, ToastHost } from '@/ui';

void SplashScreen.preventAutoHideAsync();
// The native splash fades into the first screen (iOS; Android 12+ draws its own exit).
SplashScreen.setOptions({ duration: 250, fade: true });
configureNotifications();

function navigationTheme(theme: AppTheme): Theme {
  const base = theme.name === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    colors: {
      primary: theme.colors.primary,
      background: theme.colors.bg,
      card: theme.colors.surface,
      text: theme.colors.text,
      border: theme.colors.line,
      notification: theme.colors.count,
    },
  };
}

/**
 * The navigation tree (ARCHITECTURE.md › Routes). Signed out, only `(auth)` exists; signed in, only `(app)`. When
 * the session ends (sign-out, or a refresh the API refuses), the guard takes the member back to sign-in by itself.
 * `/auth` (the OAuth redirect) and `/dev/ui` (the component gallery, dev builds only) are always reachable.
 *
 * The hosts sit above every screen: toasts, `confirm()` dialogs, a manager's PIN approval (`requestApproval()` from the
 * bar feature) and «Qui ets?» (`withActor()`, for a change on a shared device with nobody picked), which any screen on
 * a shared device may need. So does the banner about a new version.
 */
function Navigation(): ReactNode {
  const theme = useTheme();
  const status = useAuthStatus();
  useOverTheAirUpdates();
  return (
    <NavigationThemeProvider value={navigationTheme(theme)}>
      <StatusBar style={theme.name === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.bg } }}>
        <Stack.Protected guard={status === 'signedIn'}>
          <Stack.Screen name="(app)" />
        </Stack.Protected>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
        <Stack.Screen name="index" />
        <Stack.Screen name="auth" />
        <Stack.Screen name="dev/ui" />
      </Stack>
      <ActingAskHost />
      <ApprovalHost />
      <UpdateBanner />
      <ToastHost />
      <DialogHost />
    </NavigationThemeProvider>
  );
}

export default function RootLayout(): ReactNode {
  const [fontsLoaded, fontError] = useFonts(fontAssets);
  const ready = fontsLoaded || fontError !== null;

  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  if (!ready) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }} onTouchStart={noteActivity}>
      <SafeAreaProvider>
        <ThemeProvider>
          <ApiProvider>
            <Navigation />
          </ApiProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
