/** Short toasts at the bottom: one line, a few seconds. Errors are the usual reason. */

export type ToastTone = 'neutral' | 'error' | 'success';

export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly tone: ToastTone;
}

let next = 0;

export const toasts: { list: Toast[] } = $state({ list: [] });

/** Errors stay longer: they often say what to do next, and need time to be read (or heard) in full. */
export function toast(message: string, tone: ToastTone = 'neutral', ms = tone === 'error' ? 6000 : 3200): void {
  next += 1;
  const id = next;
  // One at a time: a newer one replaces the older, so they never pile up over the buttons.
  toasts.list = [{ id, message, tone }];
  setTimeout(() => {
    toasts.list = toasts.list.filter((item) => item.id !== id);
  }, ms);
}

/** What screen readers should hear about a change that's already on screen (an order's new status, a success). */
export const announcer: { message: string } = $state({ message: '' });

export function announce(message: string): void {
  // Emptied first, so the same words said twice are announced twice.
  announcer.message = '';
  setTimeout(() => {
    announcer.message = message;
  }, 60);
}

/**
 * How many sheets are open. A sheet is a modal <dialog>: the page behind is inert (hidden from screen readers) and
 * under the top layer, so while one is open the toasts and announcements live inside it instead (Sheet.svelte).
 */
export const layers: { sheets: number } = $state({ sheets: 0 });
