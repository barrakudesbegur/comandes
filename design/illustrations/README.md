# Product illustrations

These are the catalog illustrations for comandes: one small picture for each drink, food item and bingo card, plus a fallback. The style is Barrakudes' own "ninos" doodle (`quina-musical/brand/ninos`), adapted with flat colour.

Every file is drawn once and works on **both light and dark themes**. Each one is a **sticker**: an ink drawing with a white die-cut rim around its silhouette, and nothing behind it.

This page is the guide for drawing more of them so they match the set.

## The look in one sentence

A chunky, slightly wobbly object, filled with one or two flat colours and outlined in ink, with two little ninos eyes on its "face", cut out like a sticker with a white rim.

## Rules

### Canvas
- `viewBox="0 0 240 240"`.
- No `width` or `height`.
- Transparent background.
- The subject is centred, with about 16px of margin on every side.

### Lines
- All outlines are **ink `#17132b`**.
- The main contour is about **10** wide, and details about **7**.
- Round caps and joins.

### The sticker rim
- Under the drawing, every shape is repeated in **white**, filled and stroked **28** wide (the 10 outline plus a **9** rim on each side), with round joins.
- That gives a white die-cut edge about 9px beyond the outline. It follows the silhouette and fills small gaps between parts.
- The rim is what makes one drawing work on both themes:
  - on dark grounds it separates the ink outline from the background;
  - on light ones it reads as a sticker edge.
- `build.py` adds it automatically. By hand, offset the silhouette by 9px in white under everything.
- In the app, a soft drop shadow (CSS or native) under the sticker is optional and is drawn by the UI, never in the SVG.

### Eyes
- Every item has the ninos' **two oval eyes**, side by side, on its face.
- They are the same shape in every file (`EYE_D` in `build.py`, taken from `figures/nino-cuiner.svg`).
- They are white with an ink outline.
- Keep them clear of other details by about 4px.

### Shapes
- Blobby and organic, with chunky proportions.
- No ruler-straight lines and no sharp corners.

### Fills
Flat colours from this palette only:

| Name | Hex | Typical use |
|---|---|---|
| red | `#e8363d` | cola can, pepperoni |
| orange | `#ff8200` | orange soda, amber drinks, crisps bag |
| gold | `#ffc531` | beer, lemon soda, special card |
| pale gold | `#ffe08a` | light beer, cheese |
| snow | `#fff6e5` | paper, foam |
| white | `#ffffff` | glass, ice, eyes |
| cyan | `#5cc8ff` | generic soft drink, water |
| light cyan | `#bde6ff` | solid glass (bases, stems), tonic |
| green | `#23a55a` | alcohol-free band, the custom amount's banknote |
| purple | `#b57bff` | bowls, props |
| pink | `#ff4fa3` | shot, ham |
| brown | `#7a4a2a` | cola drink, nuts |
| vermut | `#9e3326` | red vermouth: redder than brown, so it never reads as cola |
| dark | `#2b2540` | zero can, energy-drink can |
| grey | `#b9b2a3` | silver, placeholder |
| olive | `#9aad3c` | olives, green walnuts: green reads as a grape or a leaf |
| ratafia | `#6b2a12` | ratafia: a deep mahogany, darker and redder than brown, so it never reads as cola or rum |

### Glass
- Empty glass is white.
- Solid glass (bases, stems, feet) is light cyan.
- Every glass has a front rim line.

### Never
- Text, letters or numbers, except inside a brand's mark (below). The € on the custom amount's banknote is a sign, not text.
- Gradients, filters, `<style>`, classes, animation, `<image>`, `foreignObject`.
- A plate or background behind the drawing. The white rim is the only backing.

### Brands
Products are drawn as the brand people know: Coca-Cola red with its wave, Fanta's orange, Estrella's green and gold, Red Bull's blue and silver, Jäger's green bottle, and so on. Recognising the brand at a glance helps people pick fast.
- Redraw the brand's mark in our style rather than pasting it: simplified shapes, the same ink outline and line weights, flat colours, a few strokes for a wordmark.
- Keep only what reads at 48px. The colours, the label's shape and one simplified mark are usually enough; drop small text.
- The ninos eyes stay on the object. The brand is the costume, not the character.
- Brand colours outside the palette above are fine for the brand's own parts.

### Elements
Only `<path>`, `<ellipse>`, `<circle>`, `<rect>`, `<polygon>` and `<g>`, with presentation attributes.

### Size
- It must still read as a **48px thumbnail**.
- Keep detail low: about 3–5 inner details at most, and silhouettes that differ from their neighbours'.
- The 16px margin leaves room for the 9px rim.
- Products that differ only by colour (cans) are fine.

## Check every new drawing on both themes

Look at it at 48px and at 160px, on a light pastel ground (`#f4efff`) and on near-black (`#18171c`). It passes if:
- the silhouette is clear on both;
- nothing important is drawn in a colour close to the ground;
- the eyes read;
- the white rim is unbroken all round.

## Which illustration is shown

Any level of the catalog can have its own illustration. The most specific one that matches what was picked wins:

1. a **combination** of a variant and/or options (e.g. Combinat · Gin + Tònica → the gin tonic);
2. an **option** picked (Combinat · Red Bull → the cubata with its can);
3. the **variant** (Refresc · Fanta taronja → the orange can);
4. the **product**;
5. `placeholder`.

So draw the product first, then only the variants, options or combinations that people should *see* differently.

## File names

The prefix of each file name says which catalog level it belongs to:

| Prefix | Level | Example |
|---|---|---|
| `product-` | a product | `product-cervesa.svg` |
| `variant-` | one variant of a product | `variant-refresc-coca-cola.svg` |
| `option-` | one option of a product | `option-combinat-tonica.svg` |
| `combination-` | a combination | `combination-combinat-gin-tonica.svg` |
| `placeholder` | the fallback | `placeholder.svg` |
| `custom-amount` | a custom amount line, not a catalog level | `custom-amount.svg` |

Use lowercase, words separated by `-`, no accents.

## Making new ones

**With the generator.** `build.py` draws the whole set from hand-written paths.
- Its helpers only place, mirror, rotate and scale shapes (`blob`, `puff`, `eyes`…).
- Add a function for the new item, reusing the shared bits: the eyes, the highball glass, the can.
- Run `python3 build.py` to write every SVG into this folder.

**By hand,** in any vector tool. Follow the rules above, then export a plain SVG and clean it to the allowed elements.

**Either way:**
1. Check it on both grounds.
2. Add it to `manifest.json`.
3. Upload it in the catalog editor at the right level.

Admins can replace any illustration in the catalog editor; these files are only the starter set. `manifest.json` maps each key to its file and to its uploaded asset in the mockups canvas.
