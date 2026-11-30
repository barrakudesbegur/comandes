import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

import { themeCss } from '@comandes/theme/css';

/** `import 'virtual:comandes-theme.css'`: the theme tokens (packages/theme) as CSS variables, built into the bundle. */
function themeTokens(): Plugin {
  const id = 'virtual:comandes-theme.css';
  return {
    name: 'comandes-theme',
    resolveId: (source) => (source === id ? id : undefined),
    load: (source) => (source === id ? themeCss() : undefined),
  };
}

export default defineConfig({
  plugins: [themeTokens(), svelte()],
  server: {
    port: 5173,
    strictPort: true,
    // The API runs in `wrangler dev` (apps/api) on 8787; in production the same Worker serves both.
    proxy: { '/v1': 'http://localhost:8787' },
  },
  build: {
    target: 'es2024',
  },
});
