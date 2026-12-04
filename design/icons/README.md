# Icons

Hand-drawn stroke icons from Barrakudes' drink tokens (the 3D-printed coins, see the `tokens-3d-print` repo). They're used for menu categories and wherever a small drink-type icon is needed.

- Each file is fitted into a square canvas with even padding, so all of them render at the same optical size. Use them at 24 px or larger.
- Stroke weights are normalised per icon. Each icon's thickest stroke is 2.1/24 of its canvas, about 2 px when drawn at 24 px, and its thinner detail strokes keep their proportion to it. So a big drawing and a small one look equally heavy.
- Strokes use `currentColor`, so they take the text colour they sit in.
- The source paths came as `temp/coins svg paths/*.svg` (white strokes on a 380 px canvas). Some source file names didn't match the drawing, so each file here is named after what it shows, using the token ids:

| File | Shows | Source file |
|---|---|---|
| `icon-cervesa.svg` | beer mug | `coin-cervesa.svg` |
| `icon-combinat.svg` | tall glass with a straw | `coin-cubata.svg` |
| `icon-redbull.svg` | a can with wings and a halo | `coin-menjar.svg` |
| `icon-refresc.svg` | soft-drink bottle | `coin-refresc.svg` |
| `icon-xarrup.svg` | skull and crossbones (a shot) | `coin-snack.svg` |
| `icon-copa.svg` | cocktail glass | `coin-vi.svg` |
| `icon-aigua.svg` | water drop | `Frame 10.svg` |

## The no-under-18 sign

`sign-18.svg` marks what has alcohol: a light disc, a red ring, «18» and one red stroke from upper left to lower right over it. It's drawn in the light theme's colours, on a 32-unit square. It's not a category icon, so it isn't in `manifest.json`.

The apps don't load this file. They draw the sign from `packages/theme/src/age-sign.ts` with the theme's colours, so it works in light and dark and grows with the text. A test in `packages/theme` keeps the two in step. The «18» is Nunito Black's outlines, so the sign doesn't need the font.

## Regenerating

`normalize-icons.mjs` builds these files from the raw coin SVGs:

```sh
node design/icons/normalize-icons.mjs <source dir> <out dir> <ink-preview dir> coin-cervesa.svg …
```

It fits each drawing into a square canvas, recolours it to `currentColor` and evens out the stroke weight. The output is then renamed after what each file shows, as in the table above.
