import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { BackHandler } from 'react-native';

/**
 * While `active` and the screen is focused, Android's back button calls `onBack` instead of leaving the screen. Only
 * while focused: Nova stays mounted behind the other tabs and the profile, and their back must stay theirs.
 */
export function useAndroidBack(active: boolean, onBack: () => void): void {
  useFocusEffect(
    useCallback(() => {
      if (!active) return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        onBack();
        return true;
      });
      return () => {
        subscription.remove();
      };
    }, [active, onBack]),
  );
}
