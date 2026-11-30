import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/nunito';
import 'virtual:comandes-theme.css';
import './app.css';

import { mount } from 'svelte';

import App from './App.svelte';

const target = document.getElementById('app');
if (target === null) throw new Error('index.html has no #app element');

mount(App, { target });
