import { useSyncExternalStore } from 'react';

import { storage, storageKeys } from '@/platform/storage';

import { parseMenuLayout, type MenuLayout } from './menu-layout.ts';

/**
 * The menu layout picked on this device (not per member or event): read from MMKV synchronously, so Nova's first
 * frame already has it, with no flash of the other one. Only the member's tap on the toggle writes it.
 */
let current: MenuLayout | undefined;
const listeners = new Set<() => void>();

function read(): MenuLayout {
  current ??= parseMenuLayout(storage.getString(storageKeys.menuLayout));
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setMenuLayout(layout: MenuLayout): void {
  current = layout;
  storage.set(storageKeys.menuLayout, layout);
  for (const listener of listeners) listener();
}

/** The layout and its setter, shared by every screen showing the menu on this device. */
export function useMenuLayout(): readonly [MenuLayout, (layout: MenuLayout) => void] {
  const layout = useSyncExternalStore(subscribe, read, read);
  return [layout, setMenuLayout];
}
