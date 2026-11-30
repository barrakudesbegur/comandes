import { cents, formatEur } from '@comandes/domain';

/** `7,50 €`, the Catalan way. */
export function eur(amount: number): string {
  return formatEur(cents(amount));
}

/** `+1,00 €` for an option's price change; empty when it's free. */
export function eurDelta(amount: number): string {
  if (amount === 0) return '';
  return amount > 0 ? `+${eur(amount)}` : eur(amount);
}

const timeFormat = new Intl.DateTimeFormat('ca-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' });

/** `20:47`, in the venue's time zone. */
export function clock(iso: string): string {
  return timeFormat.format(new Date(iso));
}

/** `1 producte`, `3 productes`. */
export function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}
