import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { store } from './lib/store.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('missing #app');

// A window hidden in the tray keeps its DOM: pause decorative animations so a
// backgrounded app with several running sessions does not animate forever.
const syncVisibility = () => document.documentElement.classList.toggle('hl-window-hidden', document.hidden);
document.addEventListener('visibilitychange', syncVisibility);
syncVisibility();

const app = mount(App, { target });
void store.boot();

export default app;
