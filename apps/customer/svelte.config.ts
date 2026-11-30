import type { SvelteConfig } from '@sveltejs/vite-plugin-svelte';

// Svelte 5 compiles <script lang="ts"> itself (types are stripped; no preprocessor needed). Runes everywhere.
const config: SvelteConfig = {
  compilerOptions: {
    runes: true,
  },
};

export default config;
