import { useSyncExternalStore } from 'react';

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
  /** In ms. Defaults: 3 s, 5 s with an action, 4 s for errors. */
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

function show(options: ToastOptions): number {
  const tone = options.tone ?? 'ok';
  const duration = options.duration ?? (options.action !== undefined ? 5000 : tone === 'error' ? 4000 : 3000);
  const id = nextId;
  nextId += 1;
  current = { id, message: options.message, tone, duration, action: options.action };
  if (timer !== undefined) clearTimeout(timer);
  timer = setTimeout(() => {
    dismiss(id);
  }, duration);
  emit();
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
