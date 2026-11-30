/**
 * Android's back button, for a flow with steps inside one screen. Elsewhere there's no such button (and React Native
 * Web logs an error when BackHandler is merely touched), so this does nothing; useAndroidBack.android.ts does it.
 */
export function useAndroidBack(_active: boolean, _onBack: () => void): void {
  // No hardware back button outside Android.
}
