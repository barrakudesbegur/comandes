import { useEffect } from 'react';
import { BackHandler } from 'react-native';

/** While `active`, Android's back button calls `onBack` instead of leaving the screen. */
export function useAndroidBack(active: boolean, onBack: () => void): void {
  useEffect(() => {
    if (!active) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onBack();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, [active, onBack]);
}
