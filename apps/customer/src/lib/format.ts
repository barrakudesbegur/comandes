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

/** `queda 1`, `queden 3`: what's left of a limited entry. */
export function left(count: number): string {
  return count === 1 ? 'queda 1' : `queden ${String(count)}`;
}

/** The same, starting a sentence or a badge: `Queda 1`, `Queden 3`. */
export function leftTitle(count: number): string {
  const text = left(count);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** `Només en queda 1`, `Només en queden 3`. */
export function onlyLeft(count: number): string {
  return `Només en ${left(count)}`;
}
