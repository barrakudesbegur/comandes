import 'virtual:comandes-theme.css';
import './app.css';

import { mount } from 'svelte';

import App from './App.svelte';
import { installFonts } from './lib/fonts.ts';
import { registerServiceWorker } from './lib/push.ts';
import { startUpdates } from './lib/updater.ts';

installFonts();

const target = document.getElementById('app');
if (target === null) throw new Error('index.html has no #app element');

// `vite --mode mock` answers /v1 from an in-page mock, and serves its pretend PAYCOMET page; the import is dropped
// from every other build.
let mockPage = false;
if (import.meta.env.MODE === 'mock') {
  const { startMock } = await import('./mocks/browser.ts');
  mockPage = await startMock(target);
}

registerServiceWorker();
if (!mockPage) {
  // Before the app: its pages read what an update reload kept for them.
  startUpdates();
  mount(App, { target });
}
