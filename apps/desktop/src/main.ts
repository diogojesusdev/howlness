import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { store } from './lib/store.svelte';
import { registerOpenSpecRail } from './lib/openspec/rail.svelte';

// Features hook into generic extension points before the first render.
registerOpenSpecRail();

const target = document.getElementById('app');
if (!target) throw new Error('missing #app');

// A window hidden in the tray keeps its DOM: pause decorative animations so a
// backgrounded app with several running sessions does not animate forever.
const syncVisibility = () => document.documentElement.classList.toggle('hl-window-hidden', document.hidden);
document.addEventListener('visibilitychange', syncVisibility);
syncVisibility();

// The Tauri window disables its native drag-drop handler (`dragDropEnabled: false`)
// so HTML5 drops reach the composer and question cards. The flip side is that a
// file dropped anywhere else would navigate this single-page app to the file, so
// swallow file drops at the window unless a drop target already handled them.
const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
window.addEventListener('dragover', (event) => { if (carriesFiles(event)) event.preventDefault(); });
window.addEventListener('drop', (event) => { if (carriesFiles(event)) event.preventDefault(); });

const app = mount(App, { target });
void store.boot();

export default app;
