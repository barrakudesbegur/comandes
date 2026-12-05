import { useEffect, useId, useSyncExternalStore } from 'react';

import { announce, isScreenReaderOn } from '@/platform/announce';

/**
 * Toasts, outside React so anything can raise one: a screen, a mutation's rollback, the live socket. `<ToastHost>`
 * (mounted once in the root layout) draws them. One toast shows at a time; a new one replaces it.
 *
 *     toast.show({ message: 'Comanda 12 llesta', action: { label: t.common.undo, onPress: undo } });
 *     toast.error('No ha anat bé. Torna-ho a provar.');
 */
export type ToastTone = 'ok' | 'error' | 'info';

export interface ToastAction {
  readonly label: string;
  readonly onPress: () => void;
}

export interface ToastOptions {
  readonly message: string;
  readonly tone?: ToastTone;
  /** A button on the toast, such as «Desfer». The toast stays longer when it has one. */
  readonly action?: ToastAction;
  /**
   * In ms. Defaults: 3 s, 6 s for errors, 5 s with an action, or 20 s with an action while a screen reader is on, so
   * there's time to reach the button (WCAG 2.2.1).
   */
  readonly duration?: number;
}

export interface Toast extends Required<Omit<ToastOptions, 'action'>> {
  readonly id: number;
  readonly action: ToastAction | undefined;
}

let current: Toast | null = null;
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function dismiss(id?: number): void {
  if (current === null || (id !== undefined && current.id !== id)) return;
  current = null;
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
  emit();
}

function defaultDuration(tone: ToastTone, hasAction: boolean): number {
  if (hasAction) return isScreenReaderOn() ? 20_000 : 5000;
  return tone === 'error' ? 6000 : 3000;
}

function show(options: ToastOptions): number {
  const tone = options.tone ?? 'ok';
  const duration = options.duration ?? defaultDuration(tone, options.action !== undefined);
  const id = nextId;
  nextId += 1;
  current = { id, message: options.message, tone, duration, action: options.action };
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    dismiss(id);
  }, duration);
  emit();
  // The host draws it inside a live region, which Android and the web read; iOS is told.
  announce(options.message, { assertive: tone === 'error', liveRegion: true });
  return id;
}

export const toast = {
  show,
  error: (message: string): number => show({ message, tone: 'error' }),
  info: (message: string): number => show({ message, tone: 'info' }),
  dismiss,
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot(): Toast | null {
  return current;
}

export function useCurrentToast(): Toast | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

// Where toasts sit ----------------------------------------------------------------------------------------------

/**
 * How far above the bottom edge toasts sit, so they clear what floats there: 108 px over the phone's tab bar (as in
 * the mockups), 24 px elsewhere. The layout that owns the floating bar sets it while it's mounted.
 */
const DEFAULT_OFFSET = 24;
let offset = DEFAULT_OFFSET;
const offsetListeners = new Set<() => void>();

export function setToastOffset(value: number | undefined): void {
  offset = value ?? DEFAULT_OFFSET;
  for (const listener of offsetListeners) listener();
}

function subscribeOffset(listener: () => void): () => void {
  offsetListeners.add(listener);
  return () => {
    offsetListeners.delete(listener);
  };
}

function readOffset(): number {
  return offset;
}

export function useToastOffsetValue(): number {
  return useSyncExternalStore(subscribeOffset, readOffset, readOffset);
}

/**
 * More lift for the root's toasts while a banner floats where they'd sit («Hi ha una versió nova»,
 * shell/UpdateBanner.tsx): its height and the gap above it. 0 without one.
 */
let lift = 0;

export function setToastLift(value: number): void {
  lift = value;
  for (const listener of offsetListeners) listener();
}

function readLift(): number {
  return lift;
}

export function useToastLiftValue(): number {
  return useSyncExternalStore(subscribeOffset, readLift, readLift);
}

// Which host draws ----------------------------------------------------------------------------------------------

/**
 * Sheets and dialogs are modals, drawn in a window of their own: toasts drawn by the root's host would sit under them,
 * dimmed and hidden from screen readers. So each open modal mounts a host of its own, and only the newest host draws;
 * the root's draws when no modal is open.
 */
let layers: readonly string[] = [];
const layerListeners = new Set<() => void>();
const ROOT_LAYER = 'root';

function setLayers(next: readonly string[]): void {
  layers = next;
  for (const listener of layerListeners) listener();
}

function subscribeLayers(listener: () => void): () => void {
  layerListeners.add(listener);
  return () => {
    layerListeners.delete(listener);
  };
}

function readTopLayer(): string {
  return layers.at(-1) ?? ROOT_LAYER;
}

/** Whether the calling host is the one that draws. `layered`: a modal's host; otherwise the root's. */
export function useIsTopToastLayer(layered: boolean): boolean {
  const id = useId();
  useEffect(() => {
    if (!layered) return;
    setLayers([...layers, id]);
    return () => {
      setLayers(layers.filter((layer) => layer !== id));
    };
  }, [layered, id]);
  const top = useSyncExternalStore(subscribeLayers, readTopLayer, readTopLayer);
  return top === (layered ? id : ROOT_LAYER);
}
