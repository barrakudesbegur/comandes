import { rgba, type Rgba } from '@comandes/theme';

/** A theme colour (`#rrggbb`) with an alpha, for scrims and translucent layers the tokens don't name. */
export function withAlpha(color: string, alpha: number): string {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color);
  if (match === null) return color;
  const [, r = '0', g = '0', b = '0'] = match;
  return rgba({ r: Number.parseInt(r, 16), g: Number.parseInt(g, 16), b: Number.parseInt(b, 16), a: alpha });
}

/** `a` mixed into `b` (`weight` 0–1 of `a`), like CSS `color-mix(in srgb, a weight, b)`. Both are `#rrggbb`. */
export function mix(a: string, b: string, weight: number): string {
  const parse = (color: string): readonly number[] | null => {
    const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color);
    if (match === null) return null;
    return match.slice(1).map((part) => Number.parseInt(part, 16));
  };
  const [ar = 0, ag = 0, ab = 0] = parse(a) ?? [];
  const [br = 0, bg = 0, bb = 0] = parse(b) ?? [];
  const at = (x: number, y: number): number => Math.round(x * weight + y * (1 - weight));
  return rgba({ r: at(ar, br), g: at(ag, bg), b: at(ab, bb), a: 1 });
}

/**
 * The edge of a field (an input, a search box): `text3` 75 % into `line`, as in the customer app. It's 3.7:1 on the
 * surface in light and 5.4:1 in dark, so the field can be found (WCAG 1.4.11), where `line` alone is 1.35:1.
 */
export function fieldBorder(colors: { readonly text3: string; readonly line: string }): string {
  return mix(colors.text3, colors.line, 0.75);
}

/** A token's `Rgba` without its alpha, as an opaque colour (for tinting a shadow layer, faded with opacity). */
export function opaque(color: Rgba): string {
  return rgba({ ...color, a: 1 });
}
