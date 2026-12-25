<script lang="ts">
import type { DesktopHeadlessProgress, SessionSummary, TimelineItem } from '@howlness/protocol';
import { tick, untrack } from 'svelte';
import { desktop } from '../boot';
import { sharedConnection } from '../sharedConnection.svelte';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import Dialog from '../ui/Dialog.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import LineRow from '../ui/LineRow.svelte';
import Loading from '../ui/Loading.svelte';
import SearchField from '../ui/SearchField.svelte';
import Select from '../ui/Select.svelte';
import Textarea from '../ui/Textarea.svelte';
import Markdown from './Markdown.svelte';
import SharedServerSettings from './SharedServerSettings.svelte';

let { visible }: { visible: boolean } = $props();
const bridge = desktop()?.headless;
let selected = $state<string | null>(null);
let folder = $state<string | null>(null);
let items = $state<TimelineItem[]>([]);
let draft = $state('');
const drafts = new Map<string, string>();
let filter = $state('');
let error = $state('');
let connecting = $state(false);
let loadingChat = $state(false);
let running = $state(false);
let picking = $state(false);
let pendingText = $state('');
let activity = $state<DesktopHeadlessProgress[]>([]);
let history = $state<HTMLDivElement>();
let createOpen = $state(false);
let creating = $state(false);
let title = $state('');
let backend = $state<'openrouter' | 'deepseek'>('openrouter');
const backends = [{ value: 'openrouter', label: 'OpenRouter' }, { value: 'deepseek', label: 'DeepSeek' }];
const current = $derived(sharedConnection.sessions.find((item) => item.id === selected));
const remoteRunning = $derived(current?.state === 'running' || current?.state === 'needs');
const roster = $derived(sharedConnection.sessions
  .filter((item) => !item.archivedAt && item.title.toLowerCase().includes(filter.trim().toLowerCase()))
  .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
const visibleItems = $derived(items.filter((item) => ['user', 'assistant', 'error', 'subagent'].includes(item.kind)));
const actionText: Record<string, string> = {
  pc_read: 'Reading a local file',
  pc_list: 'Listing local files',
  pc_write: 'Local file write requested',
  pc_command: 'Local command requested',
};

function showError(reason: unknown) {
  error = (reason instanceof Error ? reason.message : String(reason)).replace(/^Error invoking remote method '[^']+': Error: /, '');
}

async function scrollToEnd() {
  await tick();
  history?.scrollTo({ top: history.scrollHeight });
}

function syncChatAndFolder(id: string) {
  return Promise.all([bridge!.chat(id), bridge!.folder(id)]);
}

async function openSession(id: string) {
  if (running || picking || !bridge) return;
  if (selected !== id) {
    if (selected) drafts.set(selected, draft);
    draft = drafts.get(id) ?? '';
  }
  selected = id;
  loadingChat = true;
  items = [];
  folder = null;
  pendingText = '';
  activity = [];
  error = '';
  try {
    const [chat, local] = await syncChatAndFolder(id);
    if (selected !== id) return;
    items = chat.items;
    folder = local;
    void scrollToEnd();
  } catch (reason) {
    if (selected === id) showError(reason);
  } finally {
    if (selected === id) loadingChat = false;
  }
}

async function refresh(reloadChat = true) {
  if (!bridge || running || connecting) return;
  connecting = true;
  error = '';
  try {
    if (!sharedConnection.ready) {
      if (!sharedConnection.url) return;
      await sharedConnection.connect(sharedConnection.url);
    } else {
      sharedConnection.sessions = await bridge.sessions();
    }
    const id = selected;
    if (id && reloadChat && !loadingChat && !running) {
      const updated = await bridge.chat(id);
      if (selected === id && !running) items = updated.items;
    }
  } catch (reason) {
    showError(reason);
  } finally {
    connecting = false;
  }
}

$effect(() => {
  if (!visible || !bridge) return;
  untrack(() => void refresh());
  const focused = () => {
    if (!document.hidden) void refresh();
  };
  window.addEventListener('focus', focused);
  return () => window.removeEventListener('focus', focused);
});

$effect(() => bridge?.onProgress((event) => {
  if (!running || event.sessionId !== selected) return;
  activity = [...activity, event];
  void scrollToEnd();
}));

async function createSession() {
  if (!bridge || creating || running) return;
  creating = true;
  error = '';
  try {
    const session = await bridge.create(backend, title);
    sharedConnection.sessions = [session, ...sharedConnection.sessions];
    createOpen = false;
    title = '';
    await openSession(session.id);
  } catch (reason) {
    showError(reason);
  } finally {
    creating = false;
  }
}

async function pickFolder(remove = false) {
  if (!bridge || !selected || picking || running) return;
  const id = selected;
  picking = true;
  error = '';
  try {
    if (remove) {
      await bridge.clearFolder(id);
      if (selected === id) folder = null;
    } else {
      const picked = await bridge.pickFolder(id);
      if (picked && selected === id) folder = picked;
    }
  } catch (reason) {
    showError(reason);
  } finally {
    picking = false;
  }
}

async function send(event: SubmitEvent) {
  event.preventDefault();
  const id = selected;
  const text = draft.trim();
  if (!id || !text || !bridge || running || loadingChat || picking) return;
  error = '';
  running = true;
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
      items = chat.items;
      pendingText = '';
      activity = [];
    } catch (reason) {
      if (!error) showError(reason);
    }
    running = false;
    try {
      sharedConnection.sessions = await bridge.sessions();
    } catch (reason) {
      if (!error) showError(reason);
    }
    void scrollToEnd();
  }
}
</script>

{#if !sharedConnection.url && !sharedConnection.ready}
  <section class="shared-connect">
    <SharedServerSettings onconnected={() => void refresh(false)} />
  </section>
{:else}
  <section class="shared-layout" aria-label="Shared sessions">
    <nav class="shared-rail" aria-label="Shared sessions">
      <div class="shared-rail-heading">
        <h2>Shared sessions</h2>
        <Button size="sm" action="refresh" quiet disabled={running || connecting} onclick={() => void refresh()}>Refresh</Button>
      </div>
      <SearchField bind:value={filter} noun="shared sessions" />
      {#if sharedConnection.ready}
        <Button size="sm" variant="primary" icon="plus" disabled={running || picking} onclick={() => { createOpen = true; }}>New session</Button>
      {/if}
      {#if connecting && !roster.length}
        <Loading what="shared sessions" />
      {:else if sharedConnection.ready && !roster.length}
        <EmptyState line title={filter ? 'No matching sessions' : 'No shared sessions yet'} />
      {/if}
      <div class="shared-roster">
        {#each roster as session (session.id)}
          <LineRow title={session.title} pressed={selected === session.id} disabled={running || picking}
            hint={session.state === 'running' || session.state === 'needs' ? 'Working' : ''}
            tag={session.backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter'}
            onclick={() => void openSession(session.id)} />
        {/each}
      </div>
      <Button size="sm" quiet icon="settings" onclick={() => store.openSettingsTab('headless')}>Server settings</Button>
    </nav>

    <div class="shared-chat">
      {#if error}<p class="shared-error" role="alert">{error}</p>{/if}
      {#if selected}
        <header class="shared-chat-heading">
          <h2>{current?.title ?? 'Shared session'}</h2>
          {#if folder}<Chip quiet>{folder}</Chip>{/if}
          <Button size="sm" icon="folder-open" quiet disabled={running || picking || loadingChat} title="Allow this shared session to list and read files in a folder on this PC" onclick={() => void pickFolder()}>
            {folder ? 'Change local folder' : 'Choose local folder'}
          </Button>
          {#if folder}
            <Button size="sm" quiet disabled={running || picking} onclick={() => void pickFolder(true)}>Clear folder</Button>
          {/if}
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
                <Markdown text={item.text} history sharedSession={(id) => void openSession(id)} />
              </article>
            {:else if item.kind === 'subagent'}
              <p class="shared-role">Howlness started {item.name}.</p>
            {:else if item.kind === 'error'}
              <p class="shared-error">{item.text}</p>
            {/if}
          {/each}
          {#if pendingText}
            <article class="user"><div class="shared-role">You</div><Markdown text={pendingText} history sharedSession={(id) => void openSession(id)} /></article>
          {/if}
          {#each activity as event}
            {#if event.type === 'reply'}
              <article><div class="shared-role">Howlness</div><Markdown text={event.text} history sharedSession={(id) => void openSession(id)} /></article>
            {:else if event.type === 'delegated'}
              <p class="shared-role">Howlness started {event.text}.</p>
            {:else}
              <p class="shared-role">{actionText[event.text] ?? 'Using a tool on this PC'}</p>
            {/if}
          {/each}
          {#if running}<Loading what="shared turn" />{/if}
        </div>
        <form class="shared-compose" onsubmit={send}>
          <Textarea bind:value={draft} aria-label="Shared message" placeholder="Message this shared session" rows={3}
            maxlength={100000} disabled={loadingChat} />
          <div class="shared-compose-actions">
            {#if running}
              <Button action="stop" onclick={() => void bridge?.stop()}>Stop</Button>
            {:else}
              {#if remoteRunning}<span role="status">A turn is active. Refresh after it finishes.</span>{/if}
              <Button variant="primary" action="post" type="submit" disabled={!draft.trim() || loadingChat || picking || remoteRunning}>Send reply</Button>
            {/if}
          </div>
        </form>
      {:else if !connecting}
        <EmptyState icon="message-square" title="Open a shared session">Choose a session to continue work from another device.</EmptyState>
      {/if}
    </div>
  </section>
{/if}

{#if createOpen}
  <Dialog title="New shared session" onclose={() => { createOpen = false; }} onsubmit={createSession} locked={creating}>
    <Field label="Title"><Input bind:value={title} maxlength={100} /></Field>
    <Field label="Provider">
      <Select options={backends} value={backend} onchange={(value) => { if (value === 'openrouter' || value === 'deepseek') backend = value; }} ariaLabel="Provider" />
    </Field>
    {#if error}<p class="shared-error" role="alert">{error}</p>{/if}
    {#snippet footer()}
      <Button onclick={() => { createOpen = false; }} disabled={creating}>Cancel</Button>
      <Button variant="primary" type="submit" busy={creating}>Start session</Button>
    {/snippet}
  </Dialog>
{/if}

<style>
  .shared-connect { width: min(660px, 100%); margin: 24px auto; padding: 0 16px; }
  .shared-layout { display: grid; grid-template-columns: minmax(220px, 280px) minmax(0, 1fr); min-height: 0; }
  .shared-rail { display: flex; flex-direction: column; align-items: stretch; gap: 10px; min-height: 0; background: var(--frame); padding: 12px; }
  .shared-rail-heading, .shared-chat-heading, .shared-compose-actions { display: flex; align-items: center; gap: 8px; }
  .shared-rail-heading { justify-content: space-between; }
  .shared-rail-heading h2, .shared-chat-heading h2 { font-size: var(--type-body); margin: 0; overflow-wrap: anywhere; }
  .shared-roster { flex: 1; overflow: auto; min-height: 0; }
  .shared-chat { min-width: 0; min-height: 0; display: flex; flex-direction: column; background: var(--bg); }
  .shared-chat-heading { padding: 12px 20px; flex-wrap: wrap; background: var(--surface-field); }
  .shared-history { flex: 1; min-height: 0; overflow: auto; padding: 12px 20px; }
  article { margin: 8px auto; max-width: 880px; padding: 9px 14px; }
  article.user { background: var(--surface-field); border-radius: var(--radius); }
  .shared-role { color: var(--muted); font-size: var(--type-small); margin-bottom: 4px; }
  .shared-error { color: var(--error); margin: 8px 20px; }
  .shared-compose { display: grid; gap: 8px; padding: 12px 20px; background: var(--frame); }
  .shared-compose-actions { justify-content: flex-end; color: var(--muted); }
</style>
