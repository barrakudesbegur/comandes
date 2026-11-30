import { PushSubscriptionInput } from '@comandes/contract';

import type { PushSubscriptionInput as PushSubscriptionBody } from './api/index.ts';

/**
 * Web Push for "Avisa'm". Android's browsers have it in any tab. On an iPhone it exists only in a web app added to
 * the Home Screen (iOS 16.4+), so a Safari tab gets the "add it to the Home Screen" hint instead of the button.
 */

export type PushSupport = 'supported' | 'denied' | 'needsHomeScreen' | 'unsupported';

export function isIos(): boolean {
  return (
    /iPad|iPhone|iPod/u.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

export function isStandalone(): boolean {
  const iosStandalone = 'standalone' in navigator && navigator.standalone === true;
  return iosStandalone || matchMedia('(display-mode: standalone)').matches;
}

export function pushSupport(): PushSupport {
  const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (capable) return Notification.permission === 'denied' ? 'denied' : 'supported';
  return isIos() && !isStandalone() ? 'needsHomeScreen' : 'unsupported';
}

function applicationServerKey(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Asks for permission and subscribes this phone. Returns the subscription as the API takes it, or why not. */
export async function subscribeToPush(
  vapidPublicKey: string,
): Promise<
  | { readonly ok: true; readonly body: PushSubscriptionBody }
  | { readonly ok: false; readonly reason: 'denied' | 'failed' }
> {
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return { ok: false, reason: 'denied' };
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey(vapidPublicKey),
      }));
    const parsed = PushSubscriptionInput.safeParse(subscription.toJSON());
    return parsed.success ? { ok: true, body: parsed.data } : { ok: false, reason: 'failed' };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Registers the service worker (push and the app shell). Skipped while the msw mock owns the worker slot. */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || import.meta.env.MODE === 'mock') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // No worker: no push and no offline shell, and everything else still works.
    });
  });
}
