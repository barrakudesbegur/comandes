import type { Colors, ThemeName } from '@comandes/theme';

/**
 * Each member's colour on the assigned-tables map: token pairs that differ in hue and lightness in both themes
 * (MapBuilder.dc.html › members(): butter, rose, green, ink, then grape, lilac, peach, amber). Given by the member's
 * place in the roster sorted by name, so the first eight never share a colour.
 *
 * The amber stays light in dark mode too, so its ink there is `bg` rather than `text` (as on the bar view's age pill):
 * 11:1 instead of 1.4:1.
 */
const PAIRS: readonly (readonly [keyof Colors, keyof Colors])[] = [
  ['warnBg', 'warnText'],
  ['count', 'onCount'],
  ['okStrong', 'onOkStrong'],
  ['text', 'bg'],
  ['primary', 'onPrimary'],
  ['infoBg', 'infoText'],
  ['catFood', 'text'],
  ['ageWarn', 'text'],
];

export function memberColors(
  theme: { readonly name: ThemeName; readonly colors: Colors },
  index: number,
): { readonly fill: string; readonly ink: string } {
  const [fill, ink] = PAIRS[((index % PAIRS.length) + PAIRS.length) % PAIRS.length] ?? ['surface2', 'text'];
  const darkInk = theme.name === 'dark' && fill === 'ageWarn' ? 'bg' : ink;
  return { fill: theme.colors[fill], ink: theme.colors[darkInk] };
}
