/**
 * Phones still on a build made before the switch to our update servers (ADR 0016) take their updates from EAS Update
 * until the cut on 28 Dec, and none after it. Once the new builds are in the stores, those updates are published with
 * `EXPO_PUBLIC_NEW_BUILD_AVAILABLE=1`, and the app asks its member to install the new one (shell/UpdateBanner.tsx).
 * Pure, so it's tested on its own (test/new-build.test.ts).
 *
 * Such a build is told by its update URL: Expo's `u.expo.dev`. Ours point at `comandes-updates…`.
 */

/** «Comandes» on iPhone: TestFlight's public link (docs/plan-expo-cloud.md › Decisions, 9). */
export const TESTFLIGHT_URL = 'https://testflight.apple.com/join/3SDTK6Nu';
/** «Comandes» on Android: its Play listing. */
export const PLAY_URL = 'https://play.google.com/store/apps/details?id=org.barrakudesbegur.comandes';

/** Production's app ids (app.config.ts › VARIANTS): on iPhone, the organization's and the personal account's. */
const PRODUCTION_IOS_IDS: ReadonlySet<string> = new Set([
  'org.barrakudesbegur.comandes',
  'org.barrakudesbegur.comandes.personal',
]);
const PRODUCTION_ANDROID_ID = 'org.barrakudesbegur.comandes';

export interface NewBuildState {
  /** `Platform.OS`. */
  readonly platform: string;
  /** The installed app's bundle id or package (`Application.applicationId`). */
  readonly applicationId: string | null | undefined;
  /** The update URL of the running update's config (`Constants.expoConfig.updates.url`). */
  readonly updateUrl: string | undefined;
  /** `process.env.EXPO_PUBLIC_NEW_BUILD_AVAILABLE`, as the update was published. */
  readonly newBuildAvailable: string | undefined;
}

export interface NewBuildLink {
  readonly store: 'testflight' | 'play';
  readonly url: string;
}

/** A build made before the switch: it asks Expo's servers for updates. */
export function isLegacyBuild(updateUrl: string | undefined): boolean {
  return updateUrl !== undefined && /^https:\/\/u\.expo\.dev(?:[/?#]|$)/u.test(updateUrl);
}

/**
 * Where to get the new build, when this phone should: an old build, once the new one is out. Production only: prova's
 * testers install by hand, and get no banner.
 */
export function newBuildLink(state: NewBuildState): NewBuildLink | undefined {
  if (state.newBuildAvailable !== '1' || !isLegacyBuild(state.updateUrl)) return undefined;
  const id = state.applicationId ?? '';
  if (state.platform === 'ios' && PRODUCTION_IOS_IDS.has(id)) return { store: 'testflight', url: TESTFLIGHT_URL };
  if (state.platform === 'android' && id === PRODUCTION_ANDROID_ID) return { store: 'play', url: PLAY_URL };
  return undefined;
}
