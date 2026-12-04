// The README's screenshots and the member app's store screenshots, from a made-up night on a local stack.
//
//   npm run screenshots                  # everything: a fresh night in real time (about 15 minutes), then the shots
//   npm run screenshots -- --fast        # the night without waiting (ages all read «0 min»), for trying things out
//   npm run screenshots -- --reuse       # the last run's night again (its state is kept in the OS's temp folder)
//   npm run screenshots -- --only readme # or `store`: one of the two sets
//   npm run screenshots -- --scenes bar,nova      # only the shots of these scenes (scenes.ts)
//   npm run screenshots -- --serve [--reuse]      # start the stack (and a night), and keep it up until Ctrl-C
//   npm run screenshots -- --attach --reuse       # shoot with the stack that `--serve` keeps up
//
// It needs Google Chrome (Playwright's `channel: 'chrome'`, as the customer app's e2e tests). It starts its own
// `wrangler dev` (:8790, its own state) and Expo web (:8092), never touching :8787 or :8081, and stops them at the end.
// Nothing in it is real: see night.ts. It writes docs/screenshots/*.webp (the README's) and apps/member/store/ (the App
// Store's and Google Play's sets, and Play's feature graphic).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import { z } from 'zod';

import { Api } from './api.ts';
import { launch, type Look } from './browser.ts';
import { Pages } from './capture.ts';
import { type Canvas, featureGraphic, flowStrip, screenLook, storeImage, toWebp } from './compose.ts';
import { playFlow } from './flow.ts';
import { buildNight, type MemberKey, type Night } from './night.ts';
import type { SceneName } from './scenes.ts';
import { apiOrigin, memberOrigin, seedToken, startStack } from './stack.ts';
import { FEATURE_TAGLINE, PHONE_SCREENS, type StoreScreen, TABLET_SCREENS } from './store-captions.ts';

const { values } = parseArgs({
  options: {
    fast: { type: 'boolean', default: false },
    reuse: { type: 'boolean', default: false },
    only: { type: 'string' },
    scenes: { type: 'string' },
    serve: { type: 'boolean', default: false },
    attach: { type: 'boolean', default: false },
  },
});
const only = values.only;
if (only !== undefined && only !== 'readme' && only !== 'store') throw new Error('--only is readme or store');
const wanted = values.scenes === undefined ? undefined : new Set(values.scenes.split(','));
const shows = (scene: string) => wanted === undefined || wanted.has(scene);

const root = join(import.meta.dirname, '..', '..');
const state = join(tmpdir(), 'comandes-screenshots');
const readmeOut = join(root, 'docs', 'screenshots');
const storeOut = join(root, 'apps', 'member', 'store');

function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

// The README's looks: an iPhone, a tablet in landscape, a TV.
const phone = (scheme: 'light' | 'dark'): Look => ({ width: 390, height: 844, scale: 2, scheme });
const tablet = (scheme: 'light' | 'dark'): Look => ({ width: 1180, height: 820, scale: 2, scheme });
const tv = (scheme: 'light' | 'dark'): Look => ({ width: 1920, height: 1080, scale: 1, scheme });
/** The figures are one column: on a phone their big total doesn't fit, on a tablet they float in space. */
const column = (scheme: 'light' | 'dark'): Look => ({ width: 480, height: 1040, scale: 2, scheme });

/** The README's images: file name, scene, look. */
const README: readonly (readonly [string, SceneName, Look])[] = [
  ['customer-home', 'customerHome', phone('light')],
  ['customer-menu', 'customerMenu', phone('light')],
  ['customer-menu-dark', 'customerMenu', phone('dark')],
  ['customer-product', 'customerProduct', phone('light')],
  ['customer-order', 'customerOrder', phone('light')],
  ['member-new', 'novaEnd', phone('light')],
  ['member-charge', 'charge', phone('light')],
  ['member-orders', 'orders', phone('light')],
  ['member-order', 'order', phone('light')],
  ['member-deliver', 'deliver', phone('light')],
  ['member-deliver-dark', 'deliver', phone('dark')],
  ['member-handover', 'handover', phone('light')],
  ['member-profile', 'profile', phone('light')],
  ['bar-tablet', 'bar', tablet('light')],
  ['bar-tablet-dark', 'bar', tablet('dark')],
  ['manager-menu', 'menuEditor', phone('light')],
  ['manager-close', 'close', phone('light')],
  ['manager-map', 'assign', tablet('light')],
  ['manager-metrics', 'metrics', column('light')],
  ['ready-board', 'board', tv('light')],
  ['ready-board-dark', 'board', tv('dark')],
];

/** The store sets: each folder's canvas (its file is width × height × scale) and its screens. */
const STORE: readonly { readonly folder: string; readonly canvas: Canvas; readonly screens: readonly StoreScreen[] }[] =
  [
    // App Store, iPhone with Dynamic Island, large display (6.9"): 1320 × 2868.
    {
      folder: 'ios-iphone-6.9',
      canvas: { width: 440, height: 956, scale: 3, caption: 168, margin: 24, fontSize: 38 },
      screens: PHONE_SCREENS,
    },
    // App Store, iPhone with Dynamic Island, medium display (6.3"), the size App Store Connect requires: 1206 × 2622.
    {
      folder: 'ios-iphone-6.3',
      canvas: { width: 402, height: 874, scale: 3, caption: 150, margin: 14, fontSize: 35 },
      screens: PHONE_SCREENS,
    },
    // App Store, iPad 13", landscape: 2752 × 2064.
    {
      folder: 'ios-ipad-13',
      canvas: { width: 1376, height: 1032, scale: 2, caption: 132, margin: 48, fontSize: 54 },
      screens: TABLET_SCREENS,
    },
    // Google Play, phone, 9:16: 1080 × 1920.
    {
      folder: 'android-phone',
      canvas: { width: 432, height: 768, scale: 2.5, caption: 132, margin: 22, fontSize: 33 },
      screens: PHONE_SCREENS,
    },
    // Google Play, 7- and 10-inch tablets, 16:9 landscape: 2560 × 1440.
    {
      folder: 'android-tablet',
      canvas: { width: 1440, height: 810, scale: 16 / 9, caption: 112, margin: 36, fontSize: 46 },
      screens: TABLET_SCREENS,
    },
  ];

// The night, kept as JSON so `--reuse` can shoot it again.
const NightFile = z.object({
  eventId: z.string(),
  slug: z.string(),
  barStationId: z.string(),
  tables: z.array(z.tuple([z.string(), z.string()])),
  members: z.array(z.tuple([z.string(), z.object({ id: z.string(), token: z.string() })])),
  customers: z.array(z.tuple([z.string(), z.object({ token: z.string(), orderId: z.string() })])),
  endedAt: z.number(),
});

const MemberKeys = z.enum(['martina', 'pau', 'jana', 'biel', 'ona', 'arnau']);

function saveNight(night: Night): void {
  const file = {
    ...night,
    tables: [...night.tables],
    members: [...night.members],
    customers: [...night.customers],
  };
  writeFileSync(join(state, 'night.json'), `${JSON.stringify(file, null, 2)}\n`);
}

function loadNight(): Night {
  const file = NightFile.parse(JSON.parse(readFileSync(join(state, 'night.json'), 'utf8')));
  return {
    ...file,
    tables: new Map(file.tables),
    members: new Map(file.members.map(([key, value]): [MemberKey, typeof value] => [MemberKeys.parse(key), value])),
    customers: new Map(file.customers),
  };
}

if (values.attach && !values.reuse) throw new Error('--attach shoots the night the stack has: add --reuse');
if (!values.reuse) rmSync(state, { recursive: true, force: true });
else if (!existsSync(join(state, 'night.json'))) throw new Error('Nothing to reuse: run without --reuse first');
const stack = values.attach ? { stop: () => undefined } : await startStack(root, state, say);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    stack.stop();
    process.exit(130);
  });
}
const night = values.reuse
  ? loadNight()
  : await buildNight({ api: new Api(apiOrigin), root, seedToken: seedToken(root), realTime: !values.fast, say });
saveNight(night);
if (values.serve) {
  say(`Up: the API and the customer app on ${apiOrigin}, the member app on ${memberOrigin}. Ctrl-C stops them.`);
  await new Promise<never>(() => undefined);
}
const browser = await launch();
try {
  // Every browser's clock: just after the night, so ages read the same on every run.
  const now = night.endedAt + 45_000;
  const pages = new Pages(browser, night, now);
  const encoder = await browser.newPage();

  if (only !== 'readme') {
    for (const set of STORE) {
      const folder = join(storeOut, 'screenshots', set.folder);
      // A whole set is written afresh, so a screen taken out of it doesn't stay behind.
      if (wanted === undefined) rmSync(folder, { recursive: true, force: true });
      mkdirSync(folder, { recursive: true });
      for (const [index, screen] of set.screens.entries()) {
        if (!shows(screen.scene)) continue;
        const png = await pages.shoot(screen.scene, screenLook(set.canvas, screen.scheme));
        const image = await storeImage(browser, set.canvas, png, screen.caption, screen.tone, screen.scheme);
        const name = `${String(index + 1).padStart(2, '0')}-${screen.scene}${screen.scheme === 'dark' ? '-dark' : ''}.png`;
        writeFileSync(join(folder, name), image);
        say(`  ${set.folder}/${name}`);
      }
    }
    if (shows('featureGraphic')) {
      writeFileSync(join(storeOut, 'feature-graphic.png'), await featureGraphic(browser, FEATURE_TAGLINE));
      say('  feature-graphic.png');
    }
  }

  if (only !== 'store') {
    if (wanted === undefined) rmSync(readmeOut, { recursive: true, force: true });
    mkdirSync(readmeOut, { recursive: true });
    const webp = async (name: string, png: Buffer, maxWidth?: number) => {
      writeFileSync(join(readmeOut, `${name}.webp`), await toWebp(encoder, png, 0.86, maxWidth));
      say(`  docs/screenshots/${name}.webp`);
    };
    for (const [name, scene, look] of README) {
      if (!shows(scene)) continue;
      await webp(name, await pages.shoot(scene, look), look.width > 1000 ? 1800 : undefined);
    }
    // Last: the flow adds an order to the night.
    if (shows('flow')) {
      const flow = await playFlow(browser, pages, night, { phone: phone('light'), tablet: tablet('light') }, now);
      await webp('customer-checkout', flow.checkout);
      const strip = await flowStrip(browser, [
        { png: flow.checkout, ratio: 390 / 844, label: 'A customer orders from table B2' },
        { png: flow.barArrived, ratio: 1180 / 820, label: 'It rings on the bar’s tablet' },
        { png: flow.handover, ratio: 390 / 844, label: 'A member brings it and charges' },
        { png: flow.delivered, ratio: 390 / 844, label: 'The customer’s phone follows' },
      ]);
      await webp('flow', strip, 2400);
    }
  }
  await pages.close();
} finally {
  await browser.close();
  stack.stop();
}
