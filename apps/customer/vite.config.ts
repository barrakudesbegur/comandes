import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { svelte } from '@sveltejs/vite-plugin-svelte';
import { msw } from 'msw/vite';
import { defineConfig, type Plugin, transformWithOxc } from 'vite';

import { dark, light } from '@comandes/theme';
import { themeCss } from '@comandes/theme/css';

/** `import 'virtual:comandes-theme.css'`: the theme tokens (packages/theme) as CSS variables, built into the bundle. */
function themeTokens(): Plugin {
  const id = 'virtual:comandes-theme.css';
  return {
    name: 'comandes-theme',
    resolveId: (source) => (source === id ? id : undefined),
    load: (source) => (source === id ? themeCss() : undefined),
    // The browser chrome follows the theme too: <meta name="theme-color"> per colour scheme.
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { name: 'theme-color', content: light.colors.bg, media: '(prefers-color-scheme: light)' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'theme-color', content: dark.colors.bg, media: '(prefers-color-scheme: dark)' },
        injectTo: 'head',
      },
    ],
  };
}

/** The web app manifest, so iPhones can add the app to the Home Screen (the only place iOS gives Web Push). */
function manifest(): string {
  return JSON.stringify(
    {
      name: 'comandes · Barrakudes',
      short_name: 'comandes',
      lang: 'ca',
      // No start_url: the Home Screen app opens the page it was added from (the event, or the order).
      display: 'standalone',
      background_color: light.colors.bg,
      theme_color: light.colors.primary,
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        // The comanda mark, white on clear (design/app-icon/build.py): for places that draw a silhouette only.
        { src: '/monochrome-192.png', sizes: '192x192', type: 'image/png', purpose: 'monochrome' },
        { src: '/monochrome-512.png', sizes: '512x512', type: 'image/png', purpose: 'monochrome' },
      ],
    },
    null,
    2,
  );
}

/** Preloads the two Latin font files, so the first paint has its fonts without waiting for the JS that declares them. */
function preloadFonts(): Plugin {
  return {
    name: 'comandes-preload-fonts',
    transformIndexHtml: {
      order: 'post',
      handler: (_html, context) =>
        Object.keys(context.bundle ?? {})
          .filter((file) => /(?:nunito|bricolage-grotesque)-latin-wght-normal-[\w-]+\.woff2$/u.test(file))
          .map((file) => ({
            tag: 'link',
            attrs: { rel: 'preload', href: `/${file}`, as: 'font', type: 'font/woff2', crossorigin: '' },
            injectTo: 'head' as const,
          })),
    },
  };
}

/**
 * The service worker (`sw/sw.ts`, see there for why it's hand-written) and the manifest, at fixed URLs in the site
 * root: a service worker's scope is its own directory, so it can't live under the hashed `/assets/`.
 */
function rootFiles(): Plugin {
  const swSource = fileURLToPath(new URL('sw/sw.ts', import.meta.url));
  const compile = async () => (await transformWithOxc(readFileSync(swSource, 'utf8'), swSource, { lang: 'ts' })).code;
  return {
    name: 'comandes-root-files',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = new URL(request.url ?? '/', 'http://localhost').pathname;
        if (path === '/sw.js') {
          compile().then(
            (code) => {
              response.setHeader('Content-Type', 'text/javascript');
              response.setHeader('Cache-Control', 'no-cache');
              response.end(code);
            },
            (error: unknown) => {
              next(error);
            },
          );
          return;
        }
        if (path === '/manifest.webmanifest') {
          response.setHeader('Content-Type', 'application/manifest+json');
          response.end(manifest());
          return;
        }
        next();
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: await compile() });
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: manifest() });
    },
  };
}

/** `wrangler dev` (apps/api), whose PUBLIC_ORIGIN this is. */
const API_ORIGIN = 'http://localhost:8787';

export default defineConfig(({ mode }) => ({
  // `vite --mode mock` runs against the msw mock (src/mocks) instead of the API. Only that mode serves msw's worker.
  plugins: [
    themeTokens(),
    preloadFonts(),
    rootFiles(),
    svelte(),
    ...(mode === 'mock' ? [msw({ mode: 'worker-only' })] : []),
  ],
  server: {
    port: 5173,
    strictPort: true,
    // The API runs in `wrangler dev` (apps/api) on 8787; in production the same Worker serves both. The proxy
    // presents the page as the API's own origin, as production does: the API knows this app (the built-in
    // `customer-web` client) only by a same-origin request, and a POST's Origin would otherwise be :5173.
    proxy:
      mode === 'mock'
        ? {}
        : {
            '/v1': {
              target: API_ORIGIN,
              changeOrigin: true,
              headers: { origin: API_ORIGIN },
            },
          },
  },
  build: {
    target: 'es2024',
    manifest: true,
    // Small images (the placeholder sticker) are inlined; the product stickers come from the API's URLs.
    assetsInlineLimit: 4096,
    // Hex hashes since 30 Nov 2026: changing the alphabet renamed every hashed file once, so a browser (or this app's
    // service worker) that kept index.html under a bundle's name, before the Worker answered missing /assets/* with
    // a 404, asks for new names (docs/ops/deploy.md › Hashed assets).
    rolldownOptions: { output: { hashCharacters: 'hex' } },
  },
}));
