import type { ColorName, Rgba, Shadow } from './tokens.ts';

/** `rgba(91, 63, 214, 0.12)`: the colour syntax both CSS and React Native parse. */
export function rgba({ r, g, b, a }: Rgba): string {
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(a)})`;
}

/** `0px 6px 18px rgba(…)`: a CSS `box-shadow`, also valid for React Native's `boxShadow` style. */
export function boxShadow(shadow: Shadow): string {
  return `${String(shadow.x)}px ${String(shadow.y)}px ${String(shadow.blur)}px ${rgba(shadow.color)}`;
}

/** `drop-shadow(0px 3px 5px rgba(…))`: a CSS `filter`, for sticker illustrations. */
export function dropShadow(shadow: Shadow): string {
  return `drop-shadow(${boxShadow(shadow)})`;
}

/** The CSS variable of a colour: `surface2` → `--surface-2`, `onPrimary` → `--on-primary`. */
export function cssVariable(name: ColorName): `--${string}` {
  const kebab = name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`).replace(/(\D)(\d)/gu, '$1-$2');
  return `--${kebab}`;
}
