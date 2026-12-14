import { useSyncExternalStore } from 'react';
import { z } from 'zod';

import { readJson, storageKeys, writeJson } from '@/platform/storage';

import { DEFAULT_ARRANGEMENT, GROUP_KEYS, SORT_KEYS, type Arrangement } from './arrange.ts';

/**
 * «Ordena i agrupa», kept on this device (not per member or event), as Nova's menu layout is: a member who works by
 * table sets «Per taula» once. Checked with Zod on every read; a value an older build wrote that doesn't parse is
 * dropped for the default.
 */
const ArrangementSchema = z.object({ sort: z.enum(SORT_KEYS), group: z.enum(GROUP_KEYS) });

const listeners = new Set<() => void>();
let current: Arrangement | undefined;

function read(): Arrangement {
  current ??= readJson(storageKeys.ordersArrange, ArrangementSchema) ?? DEFAULT_ARRANGEMENT;
  return current;
}

export function setArrangement(next: Arrangement): void {
  current = next;
  writeJson(storageKeys.ordersArrange, next);
  for (const listener of listeners) listener();
}

export function useArrangement(): Arrangement {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, read);
}
