# The "Pastel" look

comandes' visual style, chosen by the user on 30 Nov 2026 from eight alternatives (mockups canvas › Looks). It's soft, friendly and bubbly: candy-coloured product cards on a lilac ground, sticker illustrations, a grape primary colour, and two clearly different fonts.

It has a **light** and a **dark** theme. Both are defined in [`tokens.css`](tokens.css), and every colour comes from those variables.

## Type
- **Bricolage Grotesque** (600/700/800): the display font, for titles, product names, prices, big order numbers, section headings and chips.
- **Nunito** (600/700/800): body text, labels, badges, buttons, tabs, inputs.
- Never write "×" in a font that lacks it. It's safe in both of these.

## Shape and depth
- **Cards** have a 26px radius and no border, with a soft tinted shadow (`--shadow`).
- **Chips and primary buttons** are pills (radius 999).
- **Sheets** have a 28px top radius.
- **Touch targets** are at least 44px. Primary buttons are 56px tall.
- **Badges on cards** are small light pills (`--tag-bg`), slightly tilted (−4°/+3°), like stickers.
- **Alcohol** wears the no-under-18 sign (`../icons/sign-18.svg`), a round sticker: the `--tag-bg` disc, an `--age-sign` ring, «18» in the sticker ink, and an `--age-sign` stroke from upper left to lower right over it.

## Colour
- **Product cards** take their category's colour (`--cat-*`): mint for soft drinks and water, butter for beer and wine, lilac for combinats and shots, peach for food, rose for bingo cards and tokens. Sold-out or unavailable cards use `--cat-off`.
- **Grape** (`--primary`) marks the main action on each screen, the active chip and the "+".
- **Status pills** use the `--ok`, `--warn`, `--bad` and `--info` pairs.
- **Dark theme:** a neutral near-black ground (not purple), deep versions of the category colours, and light sticker badges.

## Illustrations and icons
- **Product illustrations** are the sticker SVGs in `../illustrations/`. Use them as they are, with no plate or disc behind them. `--sticker-shadow` may sit under them.
- **Category icons** are in `../icons/`. They're dark strokes, and `--icon-filter` turns them white in dark.

## Navigation (member app)
Tab bar "B":
- a floating rounded white bar (`--surface`) with two tabs, Comandes and Per portar;
- a raised grape "+" ("Nova") in the middle, between them;
- count badges in `--count`.

The profile (what were the "Jo" and "Més" tabs) is the member's round photo at the top right of each tab's header, beside the connection badge, an icon in a 44 px circle on `--ok-bg`, `--warn-bg` or `--bad-bg`.

## Themes in the apps
- Follow the device's setting by default.
- The member app can override it in the profile, and the override is kept per device.
