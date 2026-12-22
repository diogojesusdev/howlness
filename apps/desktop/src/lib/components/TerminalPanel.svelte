<script lang="ts">
import type { TerminalInfo } from '@howlness/protocol';
import { tick, untrack } from 'svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import Menu from '../ui/Menu.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import { store } from '../store.svelte';
import { terminals } from '../terminals.svelte';
import { TerminalView } from '../terminalView.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * The scope's Terminal tab, after VS Code's terminal panel: any number of shells in the folder, the one showing on
 * the left and the list on the right. New (+, or Ctrl+Shift+`), pick a shell from the menu beside it, rename with a
 * double-click, restart one that exited, close with the bin. The shells run in the engine, so they keep running
 * while the tab is closed.
 */
let { scopeId }: { scopeId: string } = $props();

let host = $state<HTMLDivElement | null>(null);
let loading = $state(true);
let error = $state<string | null>(null);
let busy = $state(false);
let shellMenu = $state(false);
let renaming = $state<string | null>(null);
let renameText = $state('');
let renameEl = $state<HTMLInputElement | null>(null);

const list = $derived(terminals.list(scopeId));
const activeId = $derived(terminals.active[scopeId] ?? '');
const active = $derived(list.find((item) => item.id === activeId) ?? null);
const profiles = $derived(terminals.profiles);
const unavailable = $derived(profiles && !profiles.available ? (profiles.error ?? 'The terminal is not available on this machine.') : null);
const views = $derived(new Map(list.map((item) => [item.id, terminals.view(item, TerminalView)] as const)));
const activeView = $derived(active ? (views.get(active.id) ?? null) : null);

function fail(failure: unknown): void {
  const message = failure instanceof Error ? failure.message : String(failure);
  error = message;
  store.toast('error', message);
}

async function load(id: string): Promise<void> {
  loading = true;
  error = null;
  try {
    await Promise.all([terminals.loadProfiles(), terminals.load(id)]);
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    loading = false;
  }
}

$effect(() => {
  const id = scopeId;
  if (id) untrack(() => void load(id));
});

/** The cols/rows the screen area fits, so a new shell starts at the right size instead of 80×24. */
function hostSize(): { cols: number; rows: number } | undefined {
  const view = activeView;
  if (!view || !host) return undefined;
  return { cols: view.term.cols, rows: view.term.rows };
}

async function create(profile?: string): Promise<void> {
  shellMenu = false;
  if (busy || !scopeId) return;
  busy = true;
  try {
    await terminals.create(scopeId, profile, hostSize());
  } catch (failure) {
    fail(failure);
  } finally {
    busy = false;
  }
}

function select(id: string): void {
  terminals.active[scopeId] = id;
}

async function close(item: TerminalInfo): Promise<void> {
  try {
    await terminals.close(scopeId, item.id);
  } catch (failure) {
    fail(failure);
  }
}

async function restart(item: TerminalInfo): Promise<void> {
  try {
    await terminals.restart(scopeId, item.id);
    views.get(item.id)?.focus();
  } catch (failure) {
    fail(failure);
  }
}

async function startRename(item: TerminalInfo): Promise<void> {
  renaming = item.id;
  renameText = item.title;
  await tick();
  renameEl?.focus();
  renameEl?.select();
}

async function saveRename(): Promise<void> {
  const id = renaming;
  renaming = null;
  if (!id) return;
  const item = list.find((entry) => entry.id === id);
  const next = renameText.trim();
  if (!item || !next || next === item.title) return;
  try {
    await terminals.rename(scopeId, id, next);
  } catch (failure) {
    fail(failure);
  }
}

// Show the active terminal's screen in the host, and give it the keyboard.
let shown: TerminalView | null = null;
$effect(() => {
  const view = activeView;
  const target = host;
  untrack(() => {
    if (shown && shown !== view) shown.unmount();
    shown = view;
    if (view && target) {
      view.mount(target);
      requestAnimationFrame(() => view.focus());
    }
  });
});
$effect(() => () => {
  shown?.unmount();
  shown = null;
});

// Keep the screen fitted to the tab as the window or the side panels change size.
$effect(() => {
  const target = host;
  if (!target) return;
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => shown?.fit());
  });
  observer.observe(target);
  return () => {
    cancelAnimationFrame(frame);
    observer.disconnect();
  };
});

function onKey(event: KeyboardEvent): void {
  if (event.ctrlKey && event.shiftKey && (event.code === 'Backquote' || event.key === '`' || event.key === '~')) {
    event.preventDefault();
    void create();
  }
}

function onRowKey(event: KeyboardEvent, item: TerminalInfo, index: number): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    select(item.id);
    views.get(item.id)?.focus();
  } else if (event.key === 'F2') {
    event.preventDefault();
    void startRename(item);
  } else if (event.key === 'Delete') {
    event.preventDefault();
    void close(item);
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const next = list[index + (event.key === 'ArrowDown' ? 1 : -1)];
    if (next) {
      select(next.id);
      (event.currentTarget as HTMLElement).parentElement?.querySelector<HTMLElement>(`[data-term="${next.id}"]`)?.focus();
    }
  }
}

function profileLabel(id: string): string {
  return profiles?.profiles.find((profile) => profile.id === id)?.label ?? id;
}
</script>

<svelte:window onkeydown={onKey} onclick={() => (shellMenu = false)} />

{#snippet newButtons(size: 'sm' | 'md')}
  <span class="ws-head-menu hl-term-new">
    <IconButton {size} icon="plus" label="New terminal (Ctrl+Shift+`)" busy={busy} disabled={!!unavailable} onclick={() => void create()} />
    <IconButton {size} icon="chevron-down" label="New terminal with a shell of your choice" expanded={shellMenu} disabled={!!unavailable || !profiles?.profiles.length}
      onclick={(event) => { event.stopPropagation(); shellMenu = !shellMenu; }} />
    {#if shellMenu}
      <Menu aria-label="Shells">
        {#each profiles?.profiles ?? [] as profile, index (profile.id)}
          <MenuItem onclick={() => void create(profile.id)}>
            <Icon name="terminal" size={14} />{profile.label}{#if index === 0}<span class="ws-faint small hl-term-default">default</span>{/if}
          </MenuItem>
        {/each}
      </Menu>
    {/if}
  </span>
{/snippet}

<div class="hl-term">
  {#if loading && list.length === 0}
    <div class="hl-term-empty"><Spinner size={16} /></div>
  {:else if unavailable}
    <div class="hl-term-empty">
      <Card variant="empty">
        <h2>Terminal unavailable</h2>
        <p>{unavailable}</p>
      </Card>
    </div>
  {:else if list.length === 0}
    <div class="hl-term-empty">
      <Card variant="empty">
        <h2>No terminals</h2>
        <p>Open a shell in <strong>{store.scope(scopeId)?.label ?? 'this folder'}</strong>. It keeps running while you use the other tabs.</p>
        {#if error}<p class="ws-err small" role="alert">{error}</p>{/if}
        <div class="hl-keys">
          {#each profiles?.profiles ?? [] as profile, index (profile.id)}
            <Button variant={index === 0 ? 'primary' : 'default'} busy={busy && index === 0} onclick={() => void create(profile.id)}>
              <Icon name="terminal" size={14} />{profile.label}
            </Button>
          {/each}
        </div>
        <p class="ws-faint small"><kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>`</kbd> opens another one from anywhere in this tab.</p>
      </Card>
    </div>
  {:else}
    <section class="hl-term-main" aria-label="Terminal">
      <div class="hl-term-bar">
        <Icon name="terminal" size={14} />
        <span class="hl-term-name" title={activeView?.shellTitle || active?.cwd}>{active?.title ?? ''}</span>
        {#if active && activeView?.exitCode !== null && activeView?.exitCode !== undefined}
          <Chip tone={activeView.exitCode === 0 ? 'info' : 'err'} title="The shell has exited">exited {activeView.exitCode}</Chip>
        {:else if activeView && !activeView.connected}
          <Chip tone="warn" title="Reconnecting to the engine">reconnecting</Chip>
        {:else if activeView && !activeView.hasOutput}
          <Chip tone="info" title="The shell has not printed anything yet: a slow profile or a busy machine makes it take a few seconds">starting…</Chip>
        {/if}
        <span class="ws-faint small hl-term-cwd" title={active?.cwd}>{active?.cwd ?? ''}</span>
        {@render newButtons('sm')}
        <span class="hl-term-sep" aria-hidden="true"></span>
        <IconButton icon="eraser" label="Clear the screen" disabled={!activeView} onclick={() => { activeView?.clear(); activeView?.focus(); }} />
        <IconButton action="refresh" label="Restart the shell" disabled={!active} onclick={() => active && void restart(active)} />
        <IconButton action="delete" label="Kill the terminal" disabled={!active} onclick={() => active && void close(active)} />
      </div>
      <div class="hl-term-host" bind:this={host}></div>
    </section>

    <aside class="hl-term-list" aria-label="Terminals">
      <div class="hl-term-list-head">
        <span class="ws-faint small">{list.length} terminal{list.length === 1 ? '' : 's'}</span>
      </div>
      <div role="tablist" aria-orientation="vertical" aria-label="Terminals">
        {#each list as item, index (item.id)}
          {@const view = views.get(item.id)}
          {@const exited = view?.exitCode !== null && view?.exitCode !== undefined}
          <div class="hl-term-row" class:on={item.id === activeId} class:exited role="tab" tabindex={item.id === activeId ? 0 : -1}
            aria-selected={item.id === activeId} data-term={item.id} title={`${item.title} · ${profileLabel(item.profile)}${exited ? ` · exited ${view?.exitCode}` : ''}`}
            onclick={() => { select(item.id); view?.focus(); }}
            ondblclick={() => void startRename(item)}
            onkeydown={(event) => onRowKey(event, item, index)}>
            <Icon name="terminal" size={14} />
            {#if renaming === item.id}
              <Input bind:el={renameEl} value={renameText} aria-label="Terminal name" class="hl-term-rename"
                oninput={(event) => (renameText = event.currentTarget.value)}
                onclick={(event) => event.stopPropagation()}
                onkeydown={(event) => { event.stopPropagation(); if (event.key === 'Enter') void saveRename(); if (event.key === 'Escape') renaming = null; }}
                onblur={() => void saveRename()} />
            {:else}
              <span class="hl-term-title">{item.title}</span>
              {#if view?.unread && item.id !== activeId}<span class="hl-term-dot" title="New output"></span>{/if}
              {#if exited}<span class="hl-term-exit" title="The shell exited">exited</span>{/if}
              <span class="hl-term-actions">
                {#if exited}<IconButton action="refresh" label={`Restart ${item.title}`} onclick={(event) => { event.stopPropagation(); void restart(item); }} />{/if}
                <IconButton action="edit" label={`Rename ${item.title} (F2)`} onclick={(event) => { event.stopPropagation(); void startRename(item); }} />
                <IconButton action="delete" label={`Kill ${item.title} (Delete)`} onclick={(event) => { event.stopPropagation(); void close(item); }} />
              </span>
            {/if}
          </div>
        {/each}
      </div>
    </aside>
  {/if}
</div>

<style>
  .hl-term { display: flex; height: 100%; min-height: 0; min-width: 0; background: var(--bg); }
  .hl-term-empty { flex: 1; display: grid; place-items: center; padding: 24px; }
  .hl-term-empty kbd { font-family: var(--mono); font-size: var(--type-hint); padding: 0 4px; border: 1px solid var(--border-strong); background: var(--surface); }
  .hl-term-main { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .hl-term-bar { display: flex; align-items: center; gap: 6px; padding: 4px 6px 4px 10px; border-bottom: 1px solid var(--border); min-height: 34px; }
  .hl-term-name { flex: 0 1 auto; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 40%; }
  .hl-term-cwd { flex: 1 1 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; direction: rtl; text-align: left; }
  .hl-term-bar > :global(.hl-chip) { flex: 0 0 auto; }
  .hl-term-sep { width: 1px; align-self: stretch; margin: 4px 2px; background: var(--border); }
  .hl-term-new { display: inline-flex; gap: 0; }
  .hl-term-new :global(.ws-menu) { min-width: 200px; }
  .hl-term-default { margin-left: auto; padding-left: 12px; }
  .hl-term-host { flex: 1; min-height: 0; min-width: 0; position: relative; padding: 6px 0 0 10px; }
  .hl-term-host :global(.hl-term-screen) { position: absolute; inset: 6px 0 0 10px; }
  .hl-term-host :global(.xterm) { height: 100%; }
  .hl-term-host :global(.xterm-viewport) { background: transparent !important; }
  .hl-term-list { width: 230px; flex: 0 0 230px; border-left: 1px solid var(--border); display: flex; flex-direction: column; min-height: 0; overflow-y: auto; background: var(--bg-2); }
  .hl-term-list-head { display: flex; align-items: center; padding: 8px 10px 6px; min-height: 34px; border-bottom: 1px solid var(--border); }
  .hl-term-row { display: flex; align-items: center; gap: 7px; padding: 0 6px 0 10px; height: 30px; cursor: pointer; color: var(--muted); border-left: 2px solid transparent; outline: none; }
  .hl-term-row:hover { background: var(--surface-hover); color: var(--text); }
  .hl-term-row:focus-visible { box-shadow: inset 0 0 0 1px var(--primary); }
  .hl-term-row.on { background: var(--surface); color: var(--text); border-left-color: var(--primary); }
  .hl-term-row.exited .hl-term-title { color: var(--faint); }
  .hl-term-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-term-exit { font-size: var(--type-hint); color: var(--faint); }
  .hl-term-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--primary); flex: 0 0 auto; }
  .hl-term-actions { display: none; gap: 2px; }
  .hl-term-row:hover .hl-term-actions, .hl-term-row.on .hl-term-actions, .hl-term-row:focus-within .hl-term-actions { display: inline-flex; }
  .hl-term-row:hover .hl-term-exit, .hl-term-row.on .hl-term-exit { display: none; }
  :global(.hl-term-rename) { flex: 1; min-width: 0; height: 24px; }
  @media (max-width: 700px) {
    .hl-term { flex-direction: column; }
    .hl-term-list { width: auto; flex: 0 0 auto; max-height: 30%; border-left: 0; border-top: 1px solid var(--border); order: 1; }
  }
</style>
