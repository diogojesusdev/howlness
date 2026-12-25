<script lang="ts">
import type { Approval, ApprovalDecision, DesktopHeadlessProgress, TimelineItem } from '@howlness/protocol';
import { tick, untrack } from 'svelte';
import { desktop } from '../boot';
import { headlessError, sharedConnection } from '../sharedConnection.svelte';
import { sharedView } from '../sharedView.svelte';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import Textarea from '../ui/Textarea.svelte';
import ApprovalCard from './ApprovalCard.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';

const bridge = desktop()?.headless;
/** The shared session whose conversation is loaded in this pane. */
let loadedId = $state<string | null>(null);
let folder = $state<string | null>(null);
let items = $state<TimelineItem[]>([]);
let approvals = $state<Approval[]>([]);
let draft = $state('');
const drafts = new Map<string, string>();
let error = $state('');
let loadingChat = $state(false);
let picking = $state(false);
let pendingText = $state('');
let activity = $state<DesktopHeadlessProgress[]>([]);
let history = $state<HTMLDivElement>();
const current = $derived(sharedConnection.sessions.find((item) => item.id === loadedId));
const remoteRunning = $derived(current?.state === 'running' || current?.state === 'needs');
const visibleItems = $derived(items.filter((item) => ['user', 'assistant', 'error', 'subagent'].includes(item.kind)));
const actionText: Record<string, string> = {
  pc_read: 'Reading a local file',
  pc_list: 'Listing local files',
  pc_write: 'Local file write requested',
  pc_command: 'Local command requested',
};

function showError(reason: unknown) {
  error = headlessError(reason);
}

async function scrollToEnd() {
  await tick();
  history?.scrollTo({ top: history.scrollHeight });
}

async function openSession(id: string) {
  if (sharedConnection.running || picking || !bridge) return;
  const switching = loadedId !== id;
  if (switching) {
    if (loadedId) drafts.set(loadedId, draft);
    draft = drafts.get(id) ?? '';
    loadedId = id;
    items = [];
    approvals = [];
    folder = null;
    loadingChat = true;
  }
  pendingText = '';
  activity = [];
  error = '';
  try {
    const [chat, local] = await Promise.all([bridge.chat(id), bridge.folder(id)]);
    if (loadedId !== id) return;
    items = chat.items;
    approvals = chat.approvals ?? [];
    folder = local;
    void scrollToEnd();
  } catch (reason) {
    if (loadedId === id) showError(reason);
  } finally {
    if (loadedId === id) loadingChat = false;
  }
}

/** Reloads the loaded conversation and its local folder without clearing the composer or the history on screen. */
async function refreshChat(id: string) {
  if (!bridge || picking) return;
  const [chat, local] = await Promise.all([bridge.chat(id), bridge.folder(id)]);
  if (loadedId !== id || sharedConnection.running) return;
  items = chat.items;
  approvals = chat.approvals ?? [];
  folder = local;
  void scrollToEnd();
}

async function refresh() {
  if (!bridge || sharedConnection.running) return;
  await sharedConnection.refresh();
  const id = loadedId;
  if (!id || sharedConnection.running) return;
  try {
    await refreshChat(id);
  } catch (reason) {
    showError(reason);
  }
}

// Opens the rail's shared session when it changes, and syncs it when the window comes back to the front.
$effect(() => {
  if (!bridge) return;
  const id = sharedView.activeId;
  const busy = sharedConnection.running;
  if (!id || busy) return;
  if (untrack(() => picking || loadedId === id)) {
    // Coming back to the shared pane refreshes what is on screen, unless the chat is still loading.
    if (untrack(() => !loadingChat)) untrack(() => void refreshChat(id).catch(showError));
    return;
  }
  untrack(() => void openSession(id));
});

$effect(() => {
  if (!sharedView.active || !bridge) return;
  const focused = () => {
    if (!document.hidden) void refresh();
  };
  window.addEventListener('focus', focused);
  return () => window.removeEventListener('focus', focused);
});

$effect(() => bridge?.onProgress((event) => {
  if (!sharedConnection.running || event.sessionId !== loadedId) return;
  if (event.type === 'approval' && event.approval) {
    const approval = event.approval;
    approvals = [...approvals.filter((item) => item.id !== approval.id), approval];
  } else if (event.type === 'approval-resolved' && event.approvalId) {
    approvals = approvals.filter((item) => item.id !== event.approvalId);
  } else {
    activity = [...activity, event];
  }
  void scrollToEnd();
}));

async function decideApproval(approval: Approval, decision: ApprovalDecision) {
  if (!bridge || !loadedId) return;
  error = '';
  try {
    await sharedConnection.approve(loadedId, approval.id, decision);
    approvals = approvals.filter((item) => item.id !== approval.id);
  } catch (reason) {
    showError(reason);
  }
}

async function pickFolder(remove = false) {
  if (!bridge || !loadedId || picking || sharedConnection.running) return;
  const id = loadedId;
  picking = true;
  error = '';
  try {
    if (remove) {
      await bridge.clearFolder(id);
      if (loadedId === id) folder = null;
    } else {
      const picked = await bridge.pickFolder(id);
      if (picked && loadedId === id) folder = picked;
    }
  } catch (reason) {
    if (loadedId === id) showError(reason);
  } finally {
    picking = false;
  }
}

async function send(event: SubmitEvent) {
  event.preventDefault();
  const id = loadedId;
  const text = draft.trim();
  if (!id || !text || !bridge || sharedConnection.running || loadingChat || picking) return;
  error = '';
  sharedConnection.running = true;
  draft = '';
  pendingText = text;
  activity = [];
  void scrollToEnd();
  let failed = false;
  try {
    await bridge.send(id, text);
  } catch (reason) {
    failed = true;
    showError(reason);
  } finally {
    try {
      const chat = await bridge.chat(id);
      const old = new Set(items.map((item) => item.id));
      if (failed && !chat.items.some((item) => item.kind === 'user' && item.text === text && !old.has(item.id))) draft = text;
      if (loadedId === id) {
        items = chat.items;
        approvals = chat.approvals ?? [];
      }
      pendingText = '';
      activity = [];
    } catch (reason) {
      if (!error) showError(reason);
    }
    sharedConnection.running = false;
    await sharedConnection.refresh();
    void scrollToEnd();
  }
}

function openFound(id: string) {
  if (sharedConnection.running || picking) return;
  sharedView.open(id);
}
</script>

<div class="hz-main hz-shared">
  {#if error}
    <p class="shared-error" role="alert">{error}</p>
  {:else if !sharedConnection.ready && sharedConnection.error}
    <p class="shared-error" role="alert">{sharedConnection.error}</p>
  {/if}
  {#if loadedId}
    <header class="shared-head">
      <div class="shared-title">
        <span class="hl-conn shared-badge" data-tip={`Shared session on ${sharedConnection.url}`}>
          <Icon name="plug" size={12} />Shared server
        </span>
        <h2>{current?.title ?? 'Shared session'}</h2>
      </div>
      <div class="shared-tools">
        {#if folder}<Chip quiet title={folder}>{folder}</Chip>{/if}
        <Button size="sm" icon="folder-open" quiet disabled={sharedConnection.running || picking || loadingChat}
          title="Allow this shared session to list and read files in a folder on this PC" onclick={() => void pickFolder()}>
          {folder ? 'Change local folder' : 'Choose local folder'}
        </Button>
        {#if folder}
          <Button size="sm" quiet disabled={sharedConnection.running || picking} onclick={() => void pickFolder(true)}>Clear folder</Button>
        {/if}
        <Button size="sm" quiet icon="settings" onclick={() => store.openSettingsTab('headless')}>Server settings</Button>
      </div>
    </header>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (the conversation can be scrolled with the keyboard) -->
    <div class="shared-history" bind:this={history} tabindex="0" role="region" aria-label="Shared conversation">
      {#if loadingChat}
        <Loading what="conversation" />
      {:else if !visibleItems.length && !pendingText}
        <EmptyState icon="message-square" title="Start a conversation">Your messages are saved on the shared server.</EmptyState>
      {/if}
      {#each visibleItems as item (item.id)}
        {#if item.kind === 'user' || item.kind === 'assistant'}
          <article class:user={item.kind === 'user'}>
            <div class="shared-role">{item.kind === 'user' ? 'You' : 'Howlness'}</div>
            <Markdown text={item.text} history sharedSession={openFound} />
          </article>
        {:else if item.kind === 'subagent'}
          <p class="shared-role">Howlness started {item.name}.</p>
        {:else if item.kind === 'error'}
          <p class="shared-error">{item.text}</p>
        {/if}
      {/each}
      {#if pendingText}
        <article class="user"><div class="shared-role">You</div><Markdown text={pendingText} history sharedSession={openFound} /></article>
      {/if}
      {#each approvals as approval (approval.id)}
        <div class="shared-approval"><ApprovalCard {approval} onDecide={(decision) => decideApproval(approval, decision)} /></div>
      {/each}
      {#each activity as event}
        {#if event.type === 'reply'}
          <article><div class="shared-role">Howlness</div><Markdown text={event.text} history sharedSession={openFound} /></article>
        {:else if event.type === 'delegated'}
          <p class="shared-role">Howlness started {event.text}.</p>
        {:else}
          <p class="shared-role">{actionText[event.text] ?? 'Using a tool on this PC'}</p>
        {/if}
      {/each}
      {#if sharedConnection.running}<Loading what="shared turn" />{/if}
    </div>
    <form class="shared-compose" onsubmit={send}>
      <Textarea bind:value={draft} aria-label="Shared message" placeholder="Message this shared session" rows={3}
        maxlength={100000} disabled={loadingChat} />
      <div class="shared-compose-actions">
        {#if sharedConnection.running}
          <Button action="stop" onclick={() => void bridge?.stop()}>Stop</Button>
        {:else}
          {#if remoteRunning}<span role="status">A turn is active. Refresh after it finishes.</span>{/if}
          <Button variant="primary" action="post" type="submit" disabled={!draft.trim() || loadingChat || picking || remoteRunning}>Send reply</Button>
        {/if}
      </div>
    </form>
  {:else}
    <div class="shared-empty">
      <EmptyState icon="message-square" title="Open a shared session">Choose a session under <strong>Shared server</strong> in the left panel to continue work from another device.</EmptyState>
    </div>
  {/if}
</div>

<style>
  .hz-shared { display: flex; flex-direction: column; gap: 6px; min-width: 0; min-height: 0; padding: 8px 12px 10px; }
  .shared-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 8px 12px; background: var(--surface-field); border-radius: var(--radius); }
  .shared-title { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .shared-title h2 { font-size: var(--type-body); margin: 0; overflow-wrap: anywhere; }
  .shared-badge { color: var(--primary); gap: 4px; flex: none; }
  .shared-badge :global(.hl-ico) { flex: none; }
  .shared-tools { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: auto; }
  .shared-history { flex: 1; min-height: 0; overflow: auto; padding: 6px 4px; }
  article { margin: 8px auto; max-width: 880px; padding: 9px 14px; }
  article.user { background: var(--surface-field); border-radius: var(--radius); }
  .shared-approval { margin: 8px auto; max-width: 880px; }
  .shared-role { color: var(--muted); font-size: var(--type-small); margin-bottom: 4px; }
  .shared-error { color: var(--error); margin: 6px 4px; }
  .shared-compose { display: grid; gap: 8px; padding: 8px 4px 0; }
  .shared-compose-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; color: var(--muted); }
  .shared-empty { flex: 1; display: grid; place-items: center; min-height: 0; }
</style>
