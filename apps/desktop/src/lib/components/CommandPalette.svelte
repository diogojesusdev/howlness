<script lang="ts">
/** Ctrl P: one box that opens any session, workspace, view or setting, and starts the common actions. */
import { tick } from 'svelte';
import Dialog from '../ui/Dialog.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import SearchField from '../ui/SearchField.svelte';
import Icon from './Icon.svelte';
import { newChange } from '../openspec/newChange.svelte';
import { fmtTime } from '../format';
import { searchPalette, type PaletteItem } from '../palette';
import { isHookSession } from '../railSessions';
import { APP_SETTINGS, workspaceSettings } from '../settingsNav';
import { overlays } from '../overlays.svelte';
import { store } from '../store.svelte';
import { scopeViewAllowed } from '../noWorkspace';

let query = $state('');
let active = $state(0);
let field = $state<HTMLInputElement | null>(null);
let list = $state<HTMLElement | null>(null);

const scope = $derived(store.scopeId ? store.scope(store.scopeId) : null);
const items = $derived.by((): PaletteItem[] => {
  const out: PaletteItem[] = [];
  const here = scope;
  if (here && !here.internal) out.push({ id: 'do:new', group: 'Do', label: 'New session', detail: here.label, icon: 'message-square-plus', words: 'start chat', run: () => { store.tab = 'workspace'; store.newSessionIn(here.id); } });
  if (here?.openspec) out.push({ id: 'do:change', group: 'Do', label: 'New change', detail: here.label, icon: 'plus', words: 'openspec start', run: () => { store.tab = 'workspace'; newChange.open(here.id); } });
  out.push({ id: 'do:keys', group: 'Do', label: 'Keyboard shortcuts', detail: '?', icon: 'circle-help', words: 'help keys', run: () => { overlays.shortcuts = true; } });
  const sessions = (store.app?.sessions ?? []).filter((session) => !session.archivedAt && !isHookSession(session))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const session of sessions) {
    out.push({
      id: `s:${session.id}`, group: 'Sessions', label: session.title, icon: 'messages',
      detail: `${store.scope(session.scopeId)?.label ?? 'No workspace'} · ${fmtTime(session.updatedAt)}`,
      run: () => { store.tab = 'workspace'; void store.openSession(session.scopeId, session.id); },
    });
  }
  for (const entry of store.app?.scopes ?? []) {
    if (!entry.internal) out.push({ id: `w:${entry.id}`, group: 'Workspaces', label: entry.label, detail: entry.path?.split(/[\\/]/).slice(-3, -1).join('/') || undefined, words: entry.path ?? undefined, icon: entry.kind === 'repo' ? 'worktree' : 'folder', run: () => { store.tab = 'workspace'; void store.selectScope(entry.id); } });
  }
  out.push({ id: 'g:reviews', group: 'Go to', label: 'PR reviews', icon: 'git-pull-request', words: 'pull requests', run: () => { store.tab = 'reviews'; } });
  if (here) {
    const views: Array<[Parameters<typeof store.pickScopeView>[0], string, PaletteItem['icon']]> = [
      ['sessions', 'Sessions', 'messages'], ['source', 'Source control', 'git-branch'], ['artifacts', here.openspec ? 'OpenSpec artifacts' : 'Files', 'files'],
      ['repoArtifacts', 'Workspace artifacts', 'artifact'], ...(store.terminalAvailable ? [['terminal', 'Terminal', 'terminal'] as const] : []) as never[],
      ...(here.openspec ? [['validate', 'OpenSpec validate', 'list-checks'] as const] : []) as never[],
      ['notes', 'My notes', 'square-pen'], ['memory', 'Memory: this workspace', 'memory'],
    ];
    for (const [id, label, icon] of views) {
      if (!scopeViewAllowed(id, !!here.internal)) continue;
      out.push({ id: `v:${id}`, group: 'Go to', label, detail: here.label, icon, run: () => { store.tab = 'workspace'; store.pickScopeView(id); } });
    }
  }
  for (const group of APP_SETTINGS) for (const item of group.items) {
    out.push({ id: `a:${item.id}`, group: 'Settings', label: item.label, detail: 'Every workspace', icon: item.icon, words: `settings ${item.hint}`, run: () => store.openSettingsTab(item.id) });
  }
  if (here && !here.internal) for (const group of workspaceSettings(!!here.openspec)) for (const item of group.items) {
    out.push({ id: `ws:${item.id}`, group: 'Settings', label: item.label, detail: here.label, icon: item.icon, words: `workspace settings ${item.hint}`, run: () => store.openWorkspaceSettings(item.id) });
  }
  return out;
});
const hits = $derived(searchPalette(items, query, query.trim() ? 8 : 5));
$effect(() => { void query; active = 0; });
$effect(() => { void tick().then(() => field?.focus()); });

function close(): void { overlays.search = false; }
function run(item: PaletteItem): void {
  close();
  item.run();
}
function key(event: KeyboardEvent): void {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
  if (step && hits.length) {
    event.preventDefault();
    active = (active + step + hits.length) % hits.length;
    void tick().then(() => list?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
  } else if (event.key === 'Enter' && hits[active]) {
    event.preventDefault();
    run(hits[active]!);
  }
}
</script>

<Dialog title="Search howlness" icon="search" width={620} class="pal" onclose={close}>
  {#snippet bar()}
    <SearchField bind:value={query} bind:el={field} noun="sessions, workspaces, settings and actions" label="Search howlness" onkeydown={key}
      role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={hits[active] ? `pal-${active}` : undefined} />
  {/snippet}
  <div class="pal-list" id="pal-list" role="listbox" aria-label="Results" bind:this={list}>
    {#each hits as item, index (item.id)}
      {#if index === 0 || hits[index - 1]!.group !== item.group}<div class="pal-group" role="presentation">{item.group}</div>{/if}
      <button type="button" class="pal-item" id={`pal-${index}`} role="option" tabindex="-1" aria-selected={index === active} class:on={index === active}
        onmousemove={() => (active = index)} onclick={() => run(item)}>
        <Icon name={item.icon} size={14} /><span class="pal-label">{item.label}</span>{#if item.detail}<span class="pal-detail">{item.detail}</span>{/if}
      </button>
    {:else}
      <EmptyState line>Nothing matches “{query.trim()}”.</EmptyState>
    {/each}
  </div>
</Dialog>

<style>
  .pal-list { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; height: min(52vh, 460px); overflow-y: auto; }
  .pal-group { padding: 8px 8px 3px; color: var(--faint); font-size: var(--type-hint); }
  .pal-item { display: flex; align-items: center; gap: 9px; width: 100%; min-height: 30px; padding: 3px 8px; border: 0; background: transparent; color: var(--text); font: inherit; font-size: var(--type-control); text-align: left; cursor: pointer; }
  .pal-item > :global(.hl-ico) { flex: none; color: var(--muted); }
  .pal-item.on { background: color-mix(in srgb, var(--primary) 16%, transparent); color: var(--text-bright); }
  .pal-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pal-detail { margin-left: auto; flex: 0 1 auto; max-width: 45%; overflow: hidden; color: var(--faint); font-size: var(--type-hint); text-overflow: ellipsis; white-space: nowrap; }
</style>
