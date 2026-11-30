import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState } from 'react-native';

const TAG = 'comandes-bar-view';

/**
 * Keeps the screen on while the bar view is open: the tablet runs it for hours. expo-keep-awake's own hook throws on
 * the web when the browser refuses or hasn't granted the lock yet, and the browser drops the lock whenever the page
 * is hidden; so this asks again each time the app comes back, and never fails the screen over it.
 */
export function useScreenAwake(): void {
  useEffect(() => {
    const acquire = (): void => {
      activateKeepAwakeAsync(TAG).catch(() => {
        // No wake lock here (an iframe, an old browser, low power mode): the screen may dim, nothing else.
      });
    };
    acquire();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') acquire();
    });
    return () => {
      subscription.remove();
      deactivateKeepAwake(TAG).catch(() => {
        // It was never granted: nothing to release.
      });
    };
  }, []);
}
