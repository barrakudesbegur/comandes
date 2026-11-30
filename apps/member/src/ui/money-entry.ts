import { parseEur, ZERO_CENTS, type Cents } from '@comandes/domain';

export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | ',' | 'backspace';

/**
 * What a money keypad does with each key, kept pure for its tests: at most 4 euro digits and 2 decimals, a leading
 * zero replaced by the next digit, a second comma ignored.
 */
export function nextMoneyEntry(current: string, key: KeypadKey): string {
  if (key === 'backspace') return current.slice(0, -1);
  const [euros = '', decimals] = current.split(',');
  if (key === ',') return decimals === undefined ? `${euros === '' ? '0' : euros},` : current;
  if (decimals !== undefined) return decimals.length >= 2 ? current : `${current}${key}`;
  if (euros === '0') return key;
  return euros.length >= 4 ? current : `${current}${key}`;
}

/** The cents a typed entry is worth («7,5» → 750). Empty or half-typed («7,») reads as what's there so far. */
export function moneyEntryCents(text: string): Cents {
  return parseEur(text.endsWith(',') ? text.slice(0, -1) : text) ?? ZERO_CENTS;
}
