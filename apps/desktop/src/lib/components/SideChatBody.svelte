<script lang="ts">
/**
 * The conversation of a side chat. Every chat component below `ChatView` reads its store from this holder when it is
 * made, so the holder is set here, once, for one side store; `SideChat` makes a new body when the store changes.
 */
import { setContext, untrack } from 'svelte';
import type { Store } from '../store.svelte';
import ChatView from './ChatView.svelte';

let { sideStore }: { sideStore: Store } = $props();
setContext('chatStore', { current: untrack(() => sideStore) });
</script>

<div class="sc-chat"><ChatView /></div>

<style>
  .sc-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .sc-chat :global(.ws-chat) { flex: 1; min-height: 0; }
</style>
