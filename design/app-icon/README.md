# The app icon

The member app's icon, splash and web icons all come from one sticker: **the comanda**. It's an order ticket with a gold header, two order lines with bullets and a torn bottom edge, and the ninos' two oval eyes. It's drawn exactly like the catalog illustrations (`../illustrations/README.md`): ink outline, flat palette colours and a white die-cut rim. The rim is what lets the same sticker sit on every ground.

`build.py` draws it and writes everything below. Don't edit the outputs by hand. Change `build.py`, then run:

```sh
python3 design/app-icon/build.py      # needs rsvg-convert: brew install librsvg
```

It imports the shapes and the eyes from `../illustrations/build.py`, and reads the colours from `../theme/tokens.css`.

## Variants

Each build variant (`APP_VARIANT`, see `apps/member/app.config.ts`) has its own ground, so members can tell the apps apart on the home screen.

| Variant | Name | Ground | Dark ground (iOS) |
|---|---|---|---|
| `production` | comandes | grape, `--primary` | `--primary-soft` (dark) |
| `preview` | comandes prova | orange, from the sticker palette | `--cat-food` (dark) |
| `development` | comandes dev | green, from the sticker palette | `--ok-bg` (dark) |

The sticker stays the same in all three. The splash, the notification icon and the web icons use production's art.

## The mark

Wherever only a silhouette is drawn, the sticker becomes **the mark**: the comanda in one colour. The status bar draws it 24 dp tall, where the sticker's ink lines would be a pixel wide, so `build.py` redraws it on a 24 dp grid:
- upright, 16 × 22 dp;
- the header as a band, cut off by a gap;
- the eyes and the two order lines as holes;
- four sharp teeth on the torn edge.

Every hole, gap and bar is at least 1.5 dp. It is white on clear (only the alpha counts).

| Where | File | Size |
|---|---|---|
| Android status bar and notification (expo-notifications' `icon`, `color` grape) | `assets/app-icon/notification.png` | 96 px; Expo makes the 24–96 px densities |
| Android 13+ themed icon (adaptive icon's `monochromeImage`) | `assets/app-icon/android-monochrome.png` | 48 dp tall on the 108 dp canvas |
| iOS 18+ tinted and iOS 26 clear icons | the `mark` layer in `ios-<variant>.icon` | hidden in the default and dark looks |
| Web Push `badge` (Chrome on Android shows it in the status bar) | customer `public/badge-96.png` | 96 px |
| Web manifests' `purpose: "monochrome"` icons | member `public/icons/monochrome-*.png`, customer `public/monochrome-*.png` | 192 and 512 px |

iOS has no separate notification icon: a notification shows the app icon (the web app's, for Web Push on iOS).

## Files

Sources, here:

| File | What |
|---|---|
| `sticker.svg` | The sticker alone, 240 × 240, like an illustration |
| `icon-<variant>.svg` | The full square icon: the ground, plus the sticker at 76 % of the height |
| `ios-layer.svg` | The sticker on a clear 1024 canvas: the Icon Composer layer |
| `android-foreground.svg`, `android-background-<variant>.svg` | Adaptive icon layers. The sticker fits the 66 dp safe circle of the 108 dp canvas |
| `android-monochrome.svg` | Android 13+ themed icon: the mark, 48 dp tall on the 108 dp canvas |
| `notification.svg` | The mark on its 24 dp grid, white on clear, 96 × 96: the notification icon, the badge and the web's monochrome icons |
| `ios-mark.svg` | The mark on a clear 1024 canvas: the Icon Composer layer for the tinted and clear looks |
| `splash.svg` | The splash: the sticker inside the circle Android 12+ keeps |
| `favicon.svg`, `maskable.svg` | Web: a rounded tile; a full-bleed PWA icon with the sticker in the 80 % safe circle |

Outputs, in `apps/member`:

| Path | Used by |
|---|---|
| `assets/app-icon/icon-<variant>.png` | `icon` (Android legacy, store listings) |
| `assets/app-icon/ios-<variant>.icon/` | `ios.icon`: Icon Composer documents (below) |
| `assets/app-icon/android-*.png` | `android.adaptiveIcon` |
| `assets/app-icon/notification.png` | expo-notifications' `icon` |
| `assets/app-icon/splash.png` | expo-splash-screen, on `--bg` light and dark |
| `assets/app-icon/favicon.png` | `web.favicon` (Expo turns it into `favicon.ico`) |
| `public/icons/*.png`, `public/manifest.webmanifest`, `public/index.html` | The web build: PWA icons (any, maskable, monochrome), Apple's touch icon, the manifest, and the page template with the theme's ground |

And in `apps/customer/public` (its colour icons come from its own `scripts/icons.ts`): `monochrome-192.png`, `monochrome-512.png` (the manifest in `vite.config.ts`) and `badge-96.png` (the service worker's `badge`).

## Google Play store art

`store.py` makes the store icon and the feature graphic for both Android apps, from the same sticker:

```sh
python3 design/app-icon/store.py             # needs rsvg-convert, sips (macOS) and fontTools: pip install fonttools
```

| File | What |
|---|---|
| `feature-graphic-<production\|preview>.svg` | The source: 1024 × 500, the comanda among four catalog stickers on the variant's ground, the name in Bricolage Grotesque as paths (no font needed to render it). «comandes prova» adds a «prova» label |
| `store/icon-<variant>-512.png` | The 512 px store icon: `icon-<variant>.svg` (Play rounds the corners) |
| `store/feature-graphic-<variant>.jpg` | The upload: Play wants it without alpha |

`store-screenshots.mjs` takes the screenshots in Chrome (Playwright with `channel: 'chrome'`) on the fake API's made-up Quina night:

```sh
EXPO_PUBLIC_FAKE_API=1 npm run dev -w @comandes/member -- --web --port 8095   # another terminal
node design/app-icon/store-screenshots.mjs
```

It writes `store/screenshots/`: four phone shots at 1080 × 2160 (Nova with a cart, the charge sheet with the change, Comandes, Per portar) and two tablet shots at 1920 × 1200 (the bar's queue and its «Venda» panel). The bar comes from `/dev/bar`, with its dev-only buttons and «dades inventades» label hidden. Both apps use the same screenshots; the tablet ones are also the 7- and 10-inch sets, and the bar queue is the fifth phone shot.

## iOS: Icon Composer

`ios-<variant>.icon` is an Icon Composer document (`icon.json` plus the layer SVG):
- the ground is a solid fill, with a dark specialization;
- the sticker is one layer without glass, so it stays flat like a sticker;
- the mark is a second layer, shown only in the tinted look (Icon Composer's mono, which clear uses too), where the sticker hides. Tinted turns every layer into shades of one tint, and the sticker's ink, cream and gold became a muddle of greys.

Xcode 26+ (on EAS) builds the iOS 26 Liquid Glass icon from it: default, dark, clear and tinted. For iOS 18 and earlier it writes light, dark and tinted PNGs. You don't need separate files.

To see each appearance without a build:

```sh
IC="/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool"
for r in Default Dark TintedLight TintedDark ClearLight ClearDark; do
  "$IC" apps/member/assets/app-icon/ios-production.icon --export-image --output-file /tmp/icon-$r.png \
    --platform iOS --rendition $r --width 256 --height 256 --scale 1
done
```

To check it compiles as the build will compile it:

```sh
xcrun actool apps/member/assets/app-icon/ios-production.icon --compile /tmp/icon-out --platform iphoneos \
  --minimum-deployment-target 16.4 --app-icon ios-production --output-partial-info-plist /tmp/icon-out/p.plist
```

Or open the `.icon` in Icon Composer (inside Xcode: Xcode › Open Developer Tool).

## Checking a change

Look at the PNGs at 1024 and at 60 px (the home screen), and at 29 px (Settings). Check them on a light and a dark wallpaper, and in the circle Android masks to. The comanda should still read as a ticket with eyes at 29 px, and the white rim should be unbroken.

Look at the mark at 24, 36, 48, 72 and 96 px (the status bar's densities), white on a dark bar and dark on a light one, and at 24 px magnified. It should read as a torn ticket with eyes, not a ghost, with every hole open. See the tinted and clear looks with `ictool` (above).

An icon change needs new builds. Updates can't change it, and the fingerprint ignores it (`apps/member/fingerprint.config.cjs`).
