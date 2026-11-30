import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

/**
 * Haptics with meaning (CLAUDE.md › UI):
 * - `selection`: a pick or a toggle (a chip, a tab, a keypad key);
 * - `success`: money taken, an order ready, a handover;
 * - `warning`: sold out, a conflict, something that needs a second look;
 * - `error`: a failure.
 *
 * Native uses the Taptic Engine and Android's haptics. The web has no haptics, so it vibrates where the browser can
 * (Android Chrome) and does nothing elsewhere. A haptic never throws: feedback is never worth a crash.
 */
export type HapticKind = 'selection' | 'success' | 'warning' | 'error' | 'impact';

/** Vibration patterns for the web, in ms. Short, so they read as taps rather than alarms. */
const webPatterns: Readonly<Record<HapticKind, number | number[]>> = {
  selection: 8,
  impact: 12,
  success: [14, 60, 22],
  warning: [24, 80, 24],
  error: [40, 60, 40, 60, 40],
};

function vibrateOnWeb(kind: HapticKind): void {
  if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
  try {
    navigator.vibrate(webPatterns[kind]);
  } catch {
    // Some browsers throw when vibration is blocked by a permissions policy. Feedback is optional.
  }
}

function play(kind: HapticKind): void {
  if (Platform.OS === 'web') {
    vibrateOnWeb(kind);
    return;
  }
  const run = (): Promise<void> => {
    switch (kind) {
      case 'selection':
        return Haptics.selectionAsync();
      case 'impact':
        return Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      case 'success':
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      case 'warning':
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      case 'error':
        return Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  };
  run().catch(() => {
    // Haptics can fail (low power mode, no engine). Ignore it.
  });
}

export const haptics = {
  selection: (): void => {
    play('selection');
  },
  impact: (): void => {
    play('impact');
  },
  success: (): void => {
    play('success');
  },
  warning: (): void => {
    play('warning');
  },
  error: (): void => {
    play('error');
  },
  play,
};
