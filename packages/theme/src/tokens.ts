/**
 * The "Pastel" look (design/theme/README.md) as data: the single source of every colour, font, radius and shadow
 * in the apps. The member app reads these objects; the customer app gets them as CSS variables (./css.ts).
 * design/theme/tokens.css is the designer's copy, and test/parity.test.ts keeps the two in step.
 */

/** An sRGB colour with alpha, kept as numbers so it renders as CSS and as a React Native colour alike. */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** 0–1. */
  readonly a: number;
}

/** A shadow, rendered as CSS `box-shadow` or `drop-shadow()`, or as React Native's `boxShadow`. */
export interface Shadow {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly color: Rgba;
}

/** Every colour of one theme. Each key matches a CSS variable: `surface2` is `--surface-2`, `okBg` is `--ok-bg`. */
export interface Colors {
  /** Page ground (lilac in light). */
  readonly bg: string;
  /** Chips, sheets, the tab bar, inputs. */
  readonly surface: string;
  /** Wells, pressed states, secondary buttons. */
  readonly surface2: string;
  /** Hairlines, dashed separators. */
  readonly line: string;
  readonly text: string;
  /** Secondary text. */
  readonly text2: string;
  /** Tertiary labels, tab labels. */
  readonly text3: string;
  /** Grape: the main action, the active chip, the "+". */
  readonly primary: string;
  readonly onPrimary: string;
  /** Selected rows, soft buttons. */
  readonly primarySoft: string;
  readonly focus: string;
  /** Tab and list count badges. */
  readonly count: string;
  readonly onCount: string;
  readonly okBg: string;
  readonly okText: string;
  readonly okStrong: string;
  readonly onOkStrong: string;
  readonly warnBg: string;
  readonly warnText: string;
  readonly badBg: string;
  readonly badText: string;
  readonly infoBg: string;
  readonly infoText: string;
  /** Order age: fresh, getting old, late. */
  readonly ageOk: string;
  readonly ageWarn: string;
  readonly ageLate: string;
  readonly onAgeLate: string;
  /** Product cards by category: mint (soft drinks, water). */
  readonly catDrink: string;
  /** Butter: beer, clara, wine. */
  readonly catBeer: string;
  /** Lilac: combinats, xarrups. */
  readonly catMix: string;
  /** Peach: food. */
  readonly catFood: string;
  /** Rose: bingo cards, tokens. */
  readonly catCard: string;
  /** Sold out or unavailable. */
  readonly catOff: string;
  /** The light sticker badges on cards (they stay light in dark). */
  readonly tagBg: string;
  /**
   * The ring and stroke of the no-under-18 sign on what has alcohol. The sign sits on `tagBg`, light in both themes,
   * so this red is the same in both: 6.5:1 on light's `tagBg`, 5.9:1 on dark's.
   */
  readonly ageSign: string;
  /**
   * «Amb què pagaràs?»'s notes, in their own colours (the ECB's: grey, red, blue, orange), the same in both themes,
   * drawn as plain shapes that can't pass for a real note (Decision ECB/2013/10). `onNote` is the value on them, large
   * and bold: 3:1 or more on each.
   */
  readonly note5: string;
  readonly note10: string;
  readonly note20: string;
  readonly note50: string;
  readonly onNote: string;
  /** Its coins: the gold of the 50 cents and of each euro's ring or centre, the silver of the other part. */
  readonly coinGold: string;
  readonly coinSilver: string;
  /** The value on a coin: dark ink on gold or silver in both themes. */
  readonly onCoin: string;
  /** A kept card's little picture: a light card face in both themes, so the brand's own colours read on it. */
  readonly cardFace: string;
  /** What's typed on it, in the card form (ADR 0021): dark ink in both themes. */
  readonly onCardFace: string;
}

export type ColorName = keyof Colors;

export interface Theme {
  readonly name: ThemeName;
  readonly colors: Colors;
  readonly shadows: {
    /** Cards. */
    readonly card: Shadow;
    /** Small raised things: chips, the tab bar. */
    readonly small: Shadow;
    /** Under sticker illustrations (a drop shadow that follows the die-cut outline). */
    readonly sticker: Shadow;
  };
  /**
   * The category icons are dark strokes. In dark they turn white: CSS uses `iconFilter`,
   * React Native tints the icon with `iconTint` (null keeps the icon's own colours).
   */
  readonly iconFilter: string;
  readonly iconTint: string | null;
}

export type ThemeName = 'light' | 'dark';

export const light: Theme = {
  name: 'light',
  colors: {
    bg: '#f4efff',
    surface: '#ffffff',
    surface2: '#efe9fb',
    line: '#e2daf5',
    text: '#2a2140',
    text2: '#5c566d',
    text3: '#6b6385',
    primary: '#5b3fd6',
    onPrimary: '#ffffff',
    primarySoft: '#e9e0ff',
    focus: '#5b3fd6',
    count: '#c4306a',
    onCount: '#ffffff',
    okBg: '#d6f5e6',
    okText: '#1d6b47',
    okStrong: '#1d7a4f',
    onOkStrong: '#ffffff',
    warnBg: '#fff1bf',
    warnText: '#a14a00',
    badBg: '#ffdcec',
    badText: '#b3261e',
    infoBg: '#e6dcff',
    infoText: '#5b3fd6',
    ageOk: '#d6f5e6',
    ageWarn: '#ffc531',
    ageLate: '#b3261e',
    onAgeLate: '#ffffff',
    catDrink: '#d6f5e6',
    catBeer: '#fff1bf',
    catMix: '#e6dcff',
    catFood: '#ffe0cf',
    catCard: '#ffdcec',
    catOff: '#ecebef',
    tagBg: '#ffffff',
    ageSign: '#b3261e',
    note5: '#6e7681',
    note10: '#c8424f',
    note20: '#2e66b8',
    note50: '#d2691a',
    onNote: '#ffffff',
    coinGold: '#e0b64a',
    coinSilver: '#c9ccd3',
    onCoin: '#3b2d0b',
    cardFace: '#ffffff',
    onCardFace: '#2a2140',
  },
  shadows: {
    card: { x: 0, y: 6, blur: 18, color: { r: 91, g: 63, b: 214, a: 0.12 } },
    small: { x: 0, y: 2, blur: 6, color: { r: 42, g: 33, b: 64, a: 0.1 } },
    sticker: { x: 0, y: 3, blur: 5, color: { r: 42, g: 33, b: 64, a: 0.16 } },
  },
  iconFilter: 'none',
  iconTint: null,
};

export const dark: Theme = {
  name: 'dark',
  colors: {
    bg: '#18171c',
    surface: '#24232a',
    surface2: '#2e2d35',
    line: '#3a3842',
    text: '#f2f0f6',
    text2: '#bdb9c6',
    text3: '#b8b5c2',
    primary: '#9b86ff',
    onPrimary: '#18171c',
    primarySoft: '#2c2450',
    focus: '#c9bbff',
    count: '#ff6fa8',
    onCount: '#18171c',
    okBg: '#1d3a30',
    okText: '#8ee6b8',
    okStrong: '#45c785',
    onOkStrong: '#18171c',
    warnBg: '#3a3218',
    warnText: '#ffd36b',
    badBg: '#3d1f30',
    badText: '#ff9bbf',
    infoBg: '#2c2450',
    infoText: '#c9bbff',
    ageOk: '#1d3a30',
    ageWarn: '#ffc531',
    ageLate: '#ff8a80',
    onAgeLate: '#18171c',
    catDrink: '#1d3a30',
    catBeer: '#3a3218',
    catMix: '#2c2450',
    catFood: '#40281f',
    catCard: '#3d1f30',
    catOff: '#26242e',
    tagBg: '#f6f0ff',
    ageSign: '#b3261e',
    note5: '#6e7681',
    note10: '#c8424f',
    note20: '#2e66b8',
    note50: '#d2691a',
    onNote: '#ffffff',
    coinGold: '#e0b64a',
    coinSilver: '#c9ccd3',
    onCoin: '#3b2d0b',
    cardFace: '#f4f2f8',
    onCardFace: '#2a2140',
  },
  shadows: {
    card: { x: 0, y: 6, blur: 18, color: { r: 0, g: 0, b: 0, a: 0.45 } },
    small: { x: 0, y: 2, blur: 6, color: { r: 0, g: 0, b: 0, a: 0.45 } },
    sticker: { x: 0, y: 3, blur: 6, color: { r: 0, g: 0, b: 0, a: 0.55 } },
  },
  iconFilter: 'brightness(0) invert(1)',
  iconTint: '#ffffff',
};

export const themes: Readonly<Record<ThemeName, Theme>> = { light, dark };

export function isColorName(name: string): name is ColorName {
  return Object.hasOwn(light.colors, name);
}

/** Corner radii, in px (pt on native). */
export const radii = {
  /** Product cards and other cards. */
  card: 26,
  /** The top corners of sheets. */
  sheet: 28,
  /** Chips and primary buttons. */
  pill: 999,
} as const;

/** Sizes the look fixes, in px (pt on native). */
export const sizes = {
  /** The smallest tap target. */
  touchTarget: 44,
  /** Primary buttons' height. */
  primaryButton: 56,
} as const;

/** The two fonts (design/theme/README.md › Type). Both have "×". */
export const fonts = {
  /** Titles, product names, prices, big order numbers, section headings, chips. */
  display: { family: 'Bricolage Grotesque', weights: [600, 700, 800] },
  /** Body text, labels, badges, buttons, tabs, inputs. */
  body: { family: 'Nunito', weights: [600, 700, 800] },
} as const;

export type FontRole = keyof typeof fonts;
export type FontWeight = (typeof fonts)[FontRole]['weights'][number];

/** The tilt of sticker badges on cards, in degrees. */
export const stickerTilt = { left: -4, right: 3 } as const;

/** Motion: quick springs (CLAUDE.md › UI). Durations in ms, for the rare non-spring transition. */
export const motion = {
  fast: 150,
  normal: 220,
  slow: 300,
} as const;
