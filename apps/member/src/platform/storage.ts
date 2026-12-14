import { createMMKV } from 'react-native-mmkv';
import type { z } from 'zod';

/**
 * The app's key-value storage: MMKV (react-native-mmkv 4, on Nitro modules). It's synchronous, so the theme override
 * and the cached queries are there on the first frame, with no flash and no spinner; and it's the fastest store on
 * React Native. On the web it's backed by localStorage. expo-sqlite's kv-store was the alternative, but its web build
 * needs cross-origin isolation headers (COOP/COEP) that the member web build doesn't want.
 *
 * Secrets never go here: session tokens live in expo-secure-store (src/auth/session.ts).
 *
 * Every read is validated with Zod (CLAUDE.md › Typing): storage is a boundary, and an old build may have written
 * another shape. A value that doesn't parse is dropped.
 */
export const storage = createMMKV({ id: 'comandes' });

export function readJson<T extends z.ZodType>(key: string, schema: T): z.output<T> | undefined {
  const raw = storage.getString(key);
  if (raw === undefined) return undefined;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // Not JSON: fall through and drop it.
  }
  storage.remove(key);
  return undefined;
}

export function writeJson(key: string, value: unknown): void {
  storage.set(key, JSON.stringify(value));
}

export function readString<T extends z.ZodType<string>>(key: string, schema: T): z.output<T> | undefined {
  const raw = storage.getString(key);
  if (raw === undefined) return undefined;
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  storage.remove(key);
  return undefined;
}

/** The keys the app uses, in one place so two features never collide. */
export const storageKeys = {
  themePreference: 'theme.preference',
  queryCache: 'query.cache',
  liveSeq: (eventId: string) => `live.seq.${eventId}`,
  pinSkipped: (memberId: string) => `pin.skipped.${memberId}`,
  /** The event last picked in the list. Written, not read yet: at launch only the only open event opens by itself. */
  lastEvent: 'events.last',
  /** Perfil › Avisos: whether this device wants member pushes (on unless turned off). */
  pushEnabled: 'push.enabled',
  /** The bar view: the acting member on a shared device, the station on a personal tablet, the struck lines. */
  barActing: (eventId: string) => `bar.acting.${eventId}`,
  barStation: (eventId: string) => `bar.station.${eventId}`,
  barStruck: (eventId: string, stationId: string) => `bar.struck.${eventId}.${stationId}`,
  /** «Ara no» on the offer to make this wide screen a station's tablet: it doesn't show again on this device. */
  tabletModeDismissed: 'bar.tabletMode.dismissed',
  /**
   * Tap to Pay on iPhone's announcement on this device (Apple's review guide, 3.3): `terms` once it was shown while
   * Apple's terms waited for an admin, `ready` once shown when it could be used. Not Apple's terms themselves: whether
   * they're accepted always comes from Apple (1.6).
   */
  tapToPayIntro: 'tapToPay.intro',
  /** Tap to Pay on iPhone's one-time launch notification (3.3, 6.3) was scheduled on this device. */
  tapToPayNotice: 'tapToPay.notice',
  /** «Vistes fa poc» in «Cercar»: the orders last opened on this device at an event (features/orders/recent.ts). */
  ordersRecent: (eventId: string) => `orders.recent.${eventId}`,
  /** «Ordena i agrupa» on this device, for Comandes and «Cercar» (features/orders/arrange-store.ts). */
  ordersArrange: 'orders.arrange',
  /** Nova's menu layout on this device: `cards` or `drawings` (features/selling/menu/menu-layout.ts). */
  menuLayout: 'menu.layout',
  /** When the app last reloaded for an update (ms): never two within a minute (platform/update-rules.ts). */
  updatesLastReload: 'updates.lastReload',
} as const;
