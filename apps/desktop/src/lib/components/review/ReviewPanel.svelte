<script lang="ts">
/** Beside the diff: the findings to go through, what people said, and the conversation with the AI. */
import { onMount } from 'svelte';
import { readSize, writeSize } from '../../layout';
import { desk, type PanelTab } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import SideDock from '../../ui/SideDock.svelte';
import TabDockPanel from '../../ui/TabDockPanel.svelte';
import ReviewChat from './ReviewChat.svelte';
import ReviewConversation from './ReviewConversation.svelte';
import ReviewFindings from './ReviewFindings.svelte';

let open = $state(readSize('reviews-panel-hidden', 0, 0, 1) === 0);
function setOpen(next: boolean): void {
  open = next;
  writeSize('reviews-panel-hidden', next ? 0 : 1);
}
onMount(() => {
  desk.reveal = () => setOpen(true);
  return () => { desk.reveal = () => {}; };
});

const count = (value: number, title: string, tone?: string) => (value ? { text: String(value), title, tone } : undefined);
const comments = $derived((desk.threads?.length ?? 0) + (desk.pr?.comments.length ?? 0));
const running = $derived(desk.chatSession?.state === 'running');
</script>

<SideDock group="reviews" sizeKey="reviews-dock" defaultWidth={380}>
  <TabDockPanel id="review" ariaLabel="Review" label="review panel" {open} onToggle={setOpen} active={desk.tab} onPick={(id) => (desk.tab = id as PanelTab)}
    tabs={[
      { id: 'findings', title: 'Findings', icon: 'scan-search', badge: count(desk.openFindings.length, 'Findings to check', 'warn') },
      { id: 'conversation', title: 'Comments', icon: 'message-square', badge: count(comments, 'Comments on GitHub') },
      { id: 'chat', title: 'Chat', icon: 'messages', badge: running ? { text: '…', title: 'The AI is working', tone: 'ok' } : undefined },
    ]}>
    {#snippet body(id)}
      {#if id === 'findings'}<ReviewFindings />
      {:else if id === 'conversation'}<ReviewConversation />
      {:else if open && desk.tab === 'chat' && store.tab === 'reviews'}<ReviewChat />{/if}
    {/snippet}
  </TabDockPanel>
</SideDock>
