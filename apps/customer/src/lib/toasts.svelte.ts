/** Short toasts at the bottom: one line, a few seconds. Errors are the usual reason. */

export type ToastTone = 'neutral' | 'error' | 'success';

export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly tone: ToastTone;
}

let next = 0;

export const toasts: { list: Toast[] } = $state({ list: [] });

export function toast(message: string, tone: ToastTone = 'neutral', ms = 3200): void {
  next += 1;
  const id = next;
  // One at a time: a newer one replaces the older, so they never pile up over the buttons.
  toasts.list = [{ id, message, tone }];
  setTimeout(() => {
    toasts.list = toasts.list.filter((item) => item.id !== id);
  }, ms);
}
