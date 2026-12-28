<script lang="ts">
/**
 * The side panel's "Side chat" tab: a discardable conversation beside the open session (ADR-0058). It runs the normal
 * chat UI against its own store, so it has its own composer, model picker and cost; the header's actions (keep,
 * start again, discard) are the chat header's own, for a session that is a side chat.
 */
import { untrack } from 'svelte';
import { store, type Store } from '../store.svelte';
import Loading from '../ui/Loading.svelte';
import SideChatBody from './SideChatBody.svelte';

let { parentId }: { parentId: string } = $props();

let side = $state<Store | null>(null);
const chatId = $derived(store.sideSessions[parentId]?.id ?? null);

// One store per side chat: a new chat (a replaced one) is a new store, and the body is made again for it.
$effect(() => {
  const id = chatId;
  const parent = parentId;
  if (!id) {
    side = null;
    return;
  }
  side = null;
  void untrack(() => store.sideStore(parent)).then((found) => {
    if (chatId === id) side = found;
  });
});
</script>

<div class="sc-panel">
  {#if side}
    {#key side}<SideChatBody sideStore={side} />{/key}
  {:else}
    <div class="sc-loading"><Loading what="the side chat" /></div>
  {/if}
</div>

<style>
  .sc-panel { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 6px; }
  .sc-loading { flex: 1; display: grid; place-items: center; }
</style>
