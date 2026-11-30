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

## Files

Sources, here:

| File | What |
|---|---|
| `sticker.svg` | The sticker alone, 240 × 240, like an illustration |
| `icon-<variant>.svg` | The full square icon: the ground, plus the sticker at 76 % of the height |
| `ios-layer.svg` | The sticker on a clear 1024 canvas: the Icon Composer layer |
| `android-foreground.svg`, `android-background-<variant>.svg` | Adaptive icon layers. The sticker fits the 66 dp safe circle of the 108 dp canvas |
| `android-monochrome.svg` | Android 13+ themed icon: the silhouette filled, the ink lines cut out |
| `notification.svg` | Android's notification icon: the same, white on clear, 96 × 96 |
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
| `public/icons/*.png`, `public/manifest.webmanifest`, `public/index.html` | The web build: PWA icons, Apple's touch icon, the manifest, and the page template with the theme's ground |

## iOS: Icon Composer

`ios-<variant>.icon` is an Icon Composer document (`icon.json` plus the layer SVG):
- the ground is a solid fill, with a dark specialization;
- the sticker is one layer without glass, so it stays flat like a sticker.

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

An icon change needs new builds. Updates can't change it, and the fingerprint ignores it (`apps/member/fingerprint.config.cjs`).
