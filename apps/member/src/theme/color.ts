import { rgba, type Rgba } from '@comandes/theme';

/** A theme colour (`#rrggbb`) with an alpha, for scrims and translucent layers the tokens don't name. */
export function withAlpha(color: string, alpha: number): string {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/iu.exec(color);
  if (match === null) return color;
  const [, r = '0', g = '0', b = '0'] = match;
  return rgba({ r: Number.parseInt(r, 16), g: Number.parseInt(g, 16), b: Number.parseInt(b, 16), a: alpha });
}

/** A token's `Rgba` without its alpha, as an opaque colour (for tinting a shadow layer, faded with opacity). */
export function opaque(color: Rgba): string {
  return rgba({ ...color, a: 1 });
}
