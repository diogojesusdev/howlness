import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { store } from './lib/store.svelte';
import { reloadWindow } from './lib/shell';
import { registerOpenSpecRail } from './lib/openspec/rail.svelte';
import { prefetchScreens } from './lib/screens';
import { isMac } from './lib/platform';

// Features hook into generic extension points before the first render.
registerOpenSpecRail();

const target = document.getElementById('app');
if (!target) throw new Error('missing #app');

// The Mac desktop window keeps its close, minimise and zoom buttons over the left end of the top bar.
if (window.howlness && isMac) document.documentElement.classList.add('hl-mac-window');

// A window hidden in the tray keeps its DOM: pause decorative animations so a
// backgrounded app with several running sessions does not animate forever.
const syncVisibility = () => document.documentElement.classList.toggle('hl-window-hidden', document.hidden);
document.addEventListener('visibilitychange', syncVisibility);
syncVisibility();

// The engine can go away under a window that stays open: a landing rebuilds and reloads the page, a tray restart
// swaps the engine, and a reload can read the state before the engine has its workspaces. When the window is looked at
// again the store reads the state only if it cannot trust what it shows (no socket, a refused read, no workspaces, or
// a state older than FOCUS_REFRESH_MS): every focus and visibilitychange used to re-read and rebuild the whole state.
const refreshStateIfVisible = () => { if (!document.hidden) void store.refreshOnFocus(); };
document.addEventListener('visibilitychange', refreshStateIfVisible);
window.addEventListener('focus', refreshStateIfVisible);

// In the desktop window an HTML5 file drop reaches the composer and question cards
// (Electron has no native drag-drop handler to get in the way). The flip side is that
// a file dropped anywhere else would navigate this single-page app to the file, so
// swallow file drops at the window unless a drop target already handled them.
const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
window.addEventListener('dragover', (event) => { if (carriesFiles(event)) event.preventDefault(); });
window.addEventListener('drop', (event) => { if (carriesFiles(event)) event.preventDefault(); });

// Ctrl+wheel zooms the page in the desktop window (the shell handles the zoom hotkeys itself).
window.addEventListener('wheel', (event) => {
  if (!event.ctrlKey || !window.howlness || event.deltaY === 0) return;
  event.preventDefault();
  window.howlness.zoom(event.deltaY < 0 ? 'in' : 'out');
}, { passive: false });

// F5 and Ctrl+R / Cmd+R reload the window. The shell has no application menu, so without this a page that came up wrong
// (an empty rail, a stuck boot screen) could only be fixed by restarting howlness. Nothing else reloads it.
window.addEventListener('keydown', (event) => {
  if (event.repeat) return;
  const ctrlR = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'r';
  if (!ctrlR && event.key !== 'F5') return;
  event.preventDefault();
  void reloadWindow();
});

const app = mount(App, { target });
void store.boot();
prefetchScreens();

export default app;
