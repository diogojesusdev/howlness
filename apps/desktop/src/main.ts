import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { store } from './lib/store.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('missing #app');

const app = mount(App, { target });
void store.boot();

export default app;
