<script lang="ts">
import { setContext } from 'svelte';
import { desktop } from '../boot';
import { headlessError, sharedConnection } from '../sharedConnection.svelte';
import { sharedStore } from '../sharedStore.svelte';
import { sharedView } from '../sharedView.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import { chatStore } from '../store.svelte';
import ChatView from './ChatView.svelte';
import Icon from './Icon.svelte';

const local = chatStore();
// Every chat component mounted below (ChatView, Pickers, Composer and the cards) reads this holder at init, so the
// shared conversation runs the local chat UI against the shared server's store with no second copy of the UI.
setContext('chatStore', { current: sharedStore });

const bridge = desktop()?.headless;
let folder = $state<string | null>(null);
let error = $state('');
let picking = $state(false);
let opening = $state(false);
let loadedId = $state<string | null>(null);
let syncing = false;
const activeId = $derived(sharedView.activeId);
// A turn started here, or one the server reports as working or waiting (another device may have started it).
const busy = $derived(sharedConnection.running || ['running', 'needs'].includes((activeId && sharedStore.session(activeId)?.state) || ''));

function showError(reason: unknown) {
  error = headlessError(reason);
}

async function syncSession(id: string) {
  if (!bridge || syncing || sharedConnection.running) return;
  syncing = true;
  try {
    if (!sharedConnection.ready) await sharedConnection.refresh();
    if (!sharedConnection.ready) return;
    await sharedStore.loadState();
    if (sharedView.activeId !== id) return;
    if (!sharedStore.session(id)) {
      sharedView.clear();
      loadedId = null;
      return;
    }
    if (loadedId !== id) {
      opening = true;
      await sharedStore.openRemoteSession(id);
      loadedId = id;
      opening = false;
    } else {
      await sharedStore.refreshChat();
    }
    folder = await bridge.folder(id);
    error = '';
  } catch (reason) {
    showError(reason);
  } finally {
    opening = false;
    syncing = false;
  }
}

// Opens the rail's shared session when it changes.
$effect(() => {
  if (!activeId || !bridge) return;
  const id = activeId;
  if (loadedId === id) return;
  void syncSession(id);
});

// Keeps the shared session list and the open conversation up to date without a manual refresh. The shared server has
// no event socket for desktop clients, so this polls modestly while the window is visible, and catches up at once on
// focus or when it becomes visible again. A running turn is refreshed faster so replies, tool calls and approvals
// appear as they happen.
$effect(() => {
  if (!activeId || !bridge) return;
  const id = activeId;
  const run = () => { if (!document.hidden && !sharedConnection.running) void syncSession(id); };
  const timer = setInterval(run, 5000);
  const focus = () => run();
  const visibility = () => run();
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    clearInterval(timer);
    window.removeEventListener('focus', focus);
    document.removeEventListener('visibilitychange', visibility);
  };
});

// A running turn is refreshed faster so replies, tool calls and approvals appear as they happen.
$effect(() => {
  if (!activeId || !bridge || !busy) return;
  // The state too: it carries the session's working / needs-you mark the composer and header read.
  const run = () => { if (!document.hidden) void sharedStore.loadState().then(() => sharedStore.refreshChat()).catch(() => undefined); };
  const timer = setInterval(run, 800);
  return () => clearInterval(timer);
});

$effect(() => {
  if (!bridge) return;
  return bridge.onProgress((event) => {
    if (event.sessionId !== activeId) return;
    void sharedStore.refreshChat().catch(() => undefined);
  });
});

async function pickFolder(remove = false) {
  if (!bridge || !activeId || picking || sharedConnection.running) return;
  const id = activeId;
  picking = true;
  error = '';
  try {
    if (remove) {
      await bridge.clearFolder(id);
      folder = null;
    } else {
      const picked = await bridge.pickFolder(id);
      if (picked) folder = picked;
    }
  } catch (reason) {
    showError(reason);
  } finally {
    picking = false;
  }
}
</script>

<div class="hz-main hz-shared">
  {#if activeId}
    <div class="shared-head">
      <span class="shared-title">
        <span class="hl-conn shared-badge" data-tip={`Shared session on ${sharedConnection.url}`}>
          <Icon name="plug" size={12} />Shared server
        </span>
        {#if folder}<Chip quiet title={folder}>{folder}</Chip>{/if}
      </span>
      <div class="shared-tools">
        <Button size="sm" icon="folder-open" quiet disabled={sharedConnection.running || picking || opening}
          title="Allow this shared session to list and read files in a folder on this PC" onclick={() => void pickFolder()}>
          {folder ? 'Change local folder' : 'Choose local folder'}
        </Button>
        {#if folder}
          <Button size="sm" quiet disabled={sharedConnection.running || picking} onclick={() => void pickFolder(true)}>Clear folder</Button>
        {/if}
        <Button size="sm" quiet icon="settings" onclick={() => local.openSettingsTab('headless')}>Server settings</Button>
      </div>
    </div>
    {#if error}<p class="shared-error" role="alert">{error}</p>{/if}
    {#if opening && !sharedStore.sessionId}
      <div class="shared-loading"><Loading what="shared conversation" /></div>
    {:else}
      <div class="shared-chat"><ChatView /></div>
    {/if}
  {:else}
    <div class="shared-empty">
      <EmptyState icon="message-square" title="Open a shared session">Choose a session under <strong>Shared server</strong> in the left panel to continue work from another device.</EmptyState>
    </div>
  {/if}
</div>

<style>
  .hz-shared { display: flex; flex-direction: column; min-width: 0; min-height: 0; padding: 6px 10px 0; }
  .shared-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 6px 10px; margin-bottom: 4px; background: var(--surface-field); border-radius: var(--radius); flex: none; }
  .shared-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .shared-badge { color: var(--primary); gap: 4px; flex: none; }
  .shared-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: auto; }
  .shared-error { color: var(--error); margin: 4px 4px 6px; flex: none; }
  .shared-chat { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .shared-chat :global(.ws-chat) { flex: 1; min-height: 0; }
  .shared-loading { flex: 1; display: grid; place-items: center; }
  .shared-empty { flex: 1; display: grid; place-items: center; min-height: 0; }
</style>
