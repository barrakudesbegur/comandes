import { boxShadow, cssVariable, dropShadow } from './format.ts';
import { fonts, isColorName, radii, sizes, themes, type Theme } from './tokens.ts';

export interface ThemeCssOptions {
  /**
   * The font family names the page loads. The defaults match @fontsource-variable, with the static names and
   * the system fonts as fallbacks.
   */
  readonly displayFamily?: string;
  readonly bodyFamily?: string;
}

function declarations(theme: Theme): string[] {
  const colors = Object.keys(theme.colors).flatMap((name) =>
    isColorName(name) ? [`${cssVariable(name)}: ${theme.colors[name]};`] : [],
  );
  return [
    `color-scheme: ${theme.name};`,
    ...colors,
    `--shadow: ${boxShadow(theme.shadows.card)};`,
    `--shadow-sm: ${boxShadow(theme.shadows.small)};`,
    `--sticker-shadow: ${dropShadow(theme.shadows.sticker)};`,
    `--icon-filter: ${theme.iconFilter};`,
  ];
}

function block(selector: string, lines: readonly string[], indent = ''): string {
  return `${indent}${selector} {\n${lines.map((line) => `${indent}  ${line}`).join('\n')}\n${indent}}`;
}

/**
 * The theme as CSS variables, with the same names as design/theme/tokens.css. It follows the device's setting,
 * and `data-theme="light|dark"` on any element (usually <html>) overrides it.
 */
export function themeCss(options: ThemeCssOptions = {}): string {
  const display = options.displayFamily ?? `'${fonts.display.family} Variable', '${fonts.display.family}'`;
  const body = options.bodyFamily ?? `'${fonts.body.family} Variable', '${fonts.body.family}'`;
  const shared = [
    `--font-display: ${display}, ${body}, system-ui, sans-serif;`,
    `--font-body: ${body}, system-ui, sans-serif;`,
    `--radius-card: ${String(radii.card)}px;`,
    `--radius-sheet: ${String(radii.sheet)}px;`,
    `--radius-pill: ${String(radii.pill)}px;`,
    `--touch-target: ${String(sizes.touchTarget)}px;`,
    `--primary-button: ${String(sizes.primaryButton)}px;`,
  ];
  return [
    block(':root', shared),
    block(':root, [data-theme="light"]', declarations(themes.light)),
    `@media (prefers-color-scheme: dark) {\n${block(':root:not([data-theme="light"])', declarations(themes.dark), '  ')}\n}`,
    block('[data-theme="dark"]', declarations(themes.dark)),
    '',
  ].join('\n\n');
}
