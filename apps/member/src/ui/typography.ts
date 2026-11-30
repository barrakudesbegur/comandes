import type { TextStyle } from 'react-native';

import type { FontRole, FontWeight } from '@comandes/theme';

import { fontFamily } from '@/theme';

/**
 * The type scale, read off the mockups' text roles (`.pa-title`, `.pa-h`, `.pa-sub`, `.pa-lbl`, `.pa-amt`…):
 * Bricolage Grotesque for titles, names, prices and big numbers; Nunito for everything else.
 */
interface Variant {
  readonly role: FontRole;
  readonly weight: FontWeight;
  readonly size: number;
  readonly lineHeight: number;
  /** In em, like the CSS. */
  readonly tracking?: number;
  readonly tabular?: boolean;
}

export const variants = {
  /** "Fet!", "Tot fet": a success or empty state's title. */
  hero: { role: 'display', weight: 700, size: 40, lineHeight: 44, tracking: -0.01 },
  /** A screen's title in its header. */
  title: { role: 'display', weight: 700, size: 32, lineHeight: 36, tracking: -0.01 },
  /** A sheet's or a dialog's title. */
  heading: { role: 'display', weight: 700, size: 26, lineHeight: 30, tracking: -0.01 },
  /** A section on a screen ("Les que portes"). */
  section: { role: 'display', weight: 700, size: 20, lineHeight: 26 },
  /** A group heading inside a card or a sheet ("Quin?", "Lliurament"). */
  h: { role: 'display', weight: 700, size: 17, lineHeight: 22 },
  /** A product's name. */
  name: { role: 'display', weight: 600, size: 17, lineHeight: 20 },
  /** Running text. */
  body: { role: 'body', weight: 700, size: 15, lineHeight: 20 },
  bodyStrong: { role: 'body', weight: 800, size: 15, lineHeight: 20 },
  /** Bigger strong text: a table, a place, a list row's title. */
  lead: { role: 'body', weight: 800, size: 17, lineHeight: 22 },
  /** Secondary text under a title. */
  sub: { role: 'body', weight: 700, size: 13, lineHeight: 18 },
  /** A field's or a figure's label ("A cobrar"). */
  label: { role: 'body', weight: 800, size: 13, lineHeight: 18 },
  /** The smallest text: tab labels, timestamps. */
  caption: { role: 'body', weight: 700, size: 12, lineHeight: 16 },
  /** Money. Pass `size` for the big ones. */
  amount: { role: 'display', weight: 700, size: 20, lineHeight: 24, tracking: -0.01, tabular: true },
  /** An order number. Pass `size` for the big ones. */
  number: { role: 'display', weight: 700, size: 38, lineHeight: 38, tracking: -0.02, tabular: true },
} as const satisfies Record<string, Variant>;

export type TextVariant = keyof typeof variants;

/** The style of a variant, optionally at another size (the line height scales with it). */
export function textStyle(variant: TextVariant, size?: number): TextStyle {
  const definition: Variant = variants[variant];
  const fontSize = size ?? definition.size;
  const lineHeight = Math.round((definition.lineHeight / definition.size) * fontSize);
  return {
    fontFamily: fontFamily(definition.role, definition.weight),
    fontSize,
    lineHeight,
    ...(definition.tracking === undefined ? {} : { letterSpacing: definition.tracking * fontSize }),
    ...(definition.tabular === true ? { fontVariant: ['tabular-nums'] } : {}),
  };
}
