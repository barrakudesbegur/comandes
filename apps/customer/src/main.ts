import 'virtual:comandes-theme.css';
import './app.css';

import { mount } from 'svelte';

import App from './App.svelte';
import { installFonts } from './lib/fonts.ts';
import { registerServiceWorker } from './lib/push.ts';

installFonts();

const target = document.getElementById('app');
if (target === null) throw new Error('index.html has no #app element');

// `vite --mode mock` answers /v1 from an in-page mock; the import is dropped from every other build.
if (import.meta.env.MODE === 'mock') {
  const { startMock } = await import('./mocks/browser.ts');
  await startMock();
}

registerServiceWorker();
mount(App, { target });
