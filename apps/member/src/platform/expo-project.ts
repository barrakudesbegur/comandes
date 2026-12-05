/**
 * The app's project on Expo (ADR 0016). Nothing native points at Expo any more: only Expo Push still asks for this id,
 * to make the Expo push token the API keeps as a standby next to the device's own (src/platform/push.ts), and
 * app.config.ts's `LEGACY_EAS` branch writes it where today's builds have it. Both go at the cut on 28 Dec
 * (docs/plan-expo-cloud.md). Not secret: it was in every update URL.
 */
export const EXPO_PROJECT_ID = '617d4c56-3e84-4d89-80dc-2a596791282c';
