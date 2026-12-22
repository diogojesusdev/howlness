import { mount } from 'svelte';
import '../app.css';
import '../lib/openspec/openspec.css';
import '../lib/openspec/parity-env.css';
import Gallery from './Gallery.svelte';

mount(Gallery, { target: document.getElementById('app')! });
