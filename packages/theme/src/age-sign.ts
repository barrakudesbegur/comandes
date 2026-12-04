/**
 * The no-under-18 sign on what has alcohol (design/icons/sign-18.svg), as data on a 32-unit square, so both apps
 * draw the same one from the theme's colours: a `tagBg` disc, an `ageSign` ring, «18» in the sticker ink, and one
 * `ageSign` stroke from upper left to lower right over the number (the ISO prohibition direction, as in 🔞).
 *
 * The digits are Nunito Black's «1» and «8» as outlines, 12 units tall and centred, so they look the same with or
 * without the font loaded. The stroke ends inside the ring, so it never leaves a gap at either end.
 * test/age-sign.test.ts keeps the reference SVG in step.
 */
export const ageSignShape = {
  /** The side of the square `viewBox`. */
  size: 32,
  disc: { cx: 16, cy: 16, r: 16 },
  /** Centred on `r`: 12 to 15 units out, which leaves a 1-unit light rim around it, like a die-cut sticker. */
  ring: { cx: 16, cy: 16, r: 13.5, width: 3 },
  digits:
    'M8.27 21.82Q7.66 21.82 7.34 21.5Q7.02 21.17 7.02 20.58Q7.02 19.99 7.34 19.67Q7.66 19.36 8.27 19.36H9.76V12.61H11.15L8.75 14.08Q8.32 14.34 7.94 14.28Q7.56 14.23 7.3 13.96Q7.04 13.7 6.95 13.32Q6.87 12.94 7.02 12.56Q7.17 12.18 7.61 11.91L9.89 10.5Q10.25 10.26 10.64 10.15Q11.03 10.03 11.46 10.03Q12.09 10.03 12.43 10.35Q12.78 10.68 12.78 11.29V19.36H14.1Q14.71 19.36 15.03 19.67Q15.35 19.99 15.35 20.58Q15.35 21.17 15.03 21.5Q14.71 21.82 14.1 21.82ZM20.54 22Q19.13 22 18.11 21.6Q17.09 21.19 16.54 20.43Q16 19.67 16 18.63Q16 17.79 16.34 17.15Q16.67 16.5 17.27 16.1Q17.86 15.69 18.62 15.61V16.09Q17.6 15.88 16.96 15.08Q16.31 14.29 16.31 13.19Q16.31 12.18 16.82 11.47Q17.34 10.76 18.29 10.38Q19.25 10 20.54 10Q21.84 10 22.79 10.38Q23.74 10.76 24.25 11.47Q24.76 12.18 24.76 13.19Q24.76 13.93 24.47 14.55Q24.19 15.17 23.68 15.56Q23.18 15.96 22.52 16.07V15.61Q23.64 15.78 24.36 16.59Q25.08 17.41 25.08 18.63Q25.08 19.67 24.53 20.43Q23.99 21.19 22.97 21.6Q21.96 22 20.54 22ZM20.54 19.72Q21.41 19.72 21.87 19.38Q22.34 19.05 22.34 18.4Q22.34 17.74 21.87 17.41Q21.41 17.08 20.54 17.08Q19.66 17.08 19.2 17.41Q18.74 17.74 18.74 18.4Q18.74 19.05 19.2 19.38Q19.66 19.72 20.54 19.72ZM20.54 14.79Q21.02 14.79 21.35 14.64Q21.68 14.49 21.85 14.2Q22.02 13.91 22.02 13.53Q22.02 12.95 21.63 12.62Q21.23 12.28 20.54 12.28Q19.84 12.28 19.46 12.62Q19.07 12.95 19.07 13.53Q19.07 14.11 19.46 14.45Q19.84 14.79 20.54 14.79Z',
  /** Upper left to lower right through the centre, from the ring's middle on one side to the other. */
  stroke: { x1: 6.45, y1: 6.45, x2: 25.55, y2: 25.55, width: 2.5 },
} as const;
