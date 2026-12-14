<script lang="ts">
/**
 * The workspace's own Capabilities tab: every skill, agent, MCP server and CLI tool a session here can use, with what
 * Configure says and what this workspace says. A row is switched here or left to Configure, and the reset arrow next to
 * the controls drops the override again. Only the exception is written out: an overridden row carries an "Overrides global" chip
 * and the arrow, an inherited row says nothing. Authoring (upload, edit, delete, install) stays in Configure: one place
 * creates a resource, this page only decides what this workspace may use.
 */
import type { CliToolMode, CopilotCliResource, CopilotCliResources, ScopeCapabilityRow, ScopeCliCapabilityRow } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import IconButton from '../ui/IconButton.svelte';
import ResourceFilter from './ResourceFilter.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import Spinner from './Spinner.svelte';
import { activeTab, matches } from '../resourceFilter';

let { scopeId }: { scopeId: string } = $props();

type Section = 'skills' | 'agents' | 'mcp' | 'cli';
interface SectionDef {
  id: Section;
  label: string;
  icon: 'sparkles' | 'bot' | 'plug' | 'terminal';
  note: string;
}

const SECTIONS: SectionDef[] = [
  { id: 'skills', label: 'Skills', icon: 'sparkles', note: 'Instructions a session loads only when a task needs them.' },
  { id: 'agents', label: 'Agents', icon: 'bot', note: 'The specialists a session here can start with.' },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', note: 'Programs howlness starts for this workspace, and the tools they add to a prompt.' },
  { id: 'cli', label: 'CLI tools', icon: 'terminal', note: 'Modes are enforced on every shell command, whatever the session approval mode.' },
];

/** The same groups Configure shows, in the same order and words, so a row is recognisable in both places. */
const ORIGINS = [
  { id: 'project', label: 'This workspace' },
  { id: 'user', label: 'Your library' },
  { id: 'copilot', label: 'Copilot' },
  { id: 'builtin', label: 'Howlness' },
] as const;

const MODES: Array<{ id: CliToolMode; label: string; hint: string }> = [
  { id: 'disabled', label: 'Off', hint: 'Refuses every command of this tool here' },
  { id: 'read-only', label: 'Read-only', hint: 'Only commands that read (list, get, describe, logs)' },
  { id: 'read-write', label: 'Read/write', hint: 'Any command, with the normal approvals' },
];

const modeWord = (mode: CliToolMode): string => (mode === 'disabled' ? 'off' : mode === 'read-write' ? 'read/write' : mode);

/** The identity is one app-wide pick: named here so the row is complete, never switched from this page. */
function identityNote(tool: ScopeCliCapabilityRow): string {
  return tool.identityNoun && tool.selected ? ` · ${tool.identityNoun} ${tool.selected}` : '';
}

let section = $state<Section>('skills');
let origin = $state<string>('project');
let query = $state('');
const filtering = $derived(query.trim() !== '');

const caps = $derived(store.scopeCapabilitiesFor === scopeId ? store.scopeCapabilities : null);
const scope = $derived(store.scope(scopeId));
const copilotBackend = $derived(store.backend === 'copilot');

$effect(() => {
  if (scopeId) void store.loadScopeCapabilities(scopeId);
});

/**
 * On the Copilot backend, Skills and MCP list what the Copilot CLI itself reports, in the groups Configure shows (Personal,
 * Workspace, each plugin, built in), read for this workspace's folder. A session there starts with that list as the CLI
 * keeps it, so those rows show the app-wide state; howlness's own scan of ~/.copilot would show the same entries twice.
 */
let cliInventory = $state<CopilotCliResources | null>(null);
let cliFor = '';
$effect(() => {
  const path = scope?.path ?? '';
  void store.copilotCli;
  if (!copilotBackend || !path) {
    cliInventory = null;
    return;
  }
  let live = true;
  if (cliFor !== path) cliInventory = null;
  cliFor = path;
  api.get<CopilotCliResources>(`/api/copilot/cli-resources?cwd=${encodeURIComponent(path)}`).then(
    (next) => { if (live) cliInventory = next; },
    (cause) => { if (live) cliInventory = { available: false, error: cause instanceof Error ? cause.message : String(cause), skills: [], mcp: [] }; },
  );
  return () => { live = false; };
});

const originLabel = (id: string) => ORIGINS.find((entry) => entry.id === id)?.label ?? id;

/** What the filter keeps, in every tab and section: the counts and the open list both read these. */
function listFor(id: Section): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot') : list);
  const all = id === 'skills' ? own(caps.skills) : id === 'agents' ? caps.agents : id === 'mcp' ? own(caps.mcp) : [];
  return filtering ? all.filter((row) => matches(query, row.id, row.description, originLabel(row.origin), row.kind)) : all;
}

function cliRowsFor(id: Section): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  const all = id === 'skills' ? cliInventory.skills : id === 'mcp' ? cliInventory.mcp : [];
  return filtering ? all.filter((row) => matches(query, row.name, row.group, row.detail)) : all;
}

function toolsKept(): ScopeCliCapabilityRow[] {
  const all = caps?.cli ?? [];
  return filtering ? all.filter((tool) => matches(query, tool.id, tool.name)) : all;
}

type Group = { id: string; label: string; rows: ScopeCapabilityRow[]; cli: CopilotCliResource[] };

function buildGroups(own: ScopeCapabilityRow[], cli: CopilotCliResource[]): Group[] {
  const fromCli = new Map<string, CopilotCliResource[]>();
  for (const row of cli) fromCli.set(row.group, [...(fromCli.get(row.group) ?? []), row]);
  const mine = ORIGINS.map((entry) => ({ id: entry.id as string, label: entry.label as string, rows: own.filter((row) => row.origin === entry.id), cli: [] as CopilotCliResource[] }));
  const theirs = [...fromCli].map(([label, items]) => ({ id: `cli:${label}`, label, rows: [] as ScopeCapabilityRow[], cli: items }));
  // The same order as Configure on this backend: the CLI's own list first, howlness's library after it.
  return [...theirs, ...mine];
}

const kept = $derived(buildGroups(listFor(section), cliRowsFor(section)));
/** Every source that has resources at all, each counting what the filter keeps. */
const tabs = $derived.by(() => {
  return buildGroups(unfilteredRows(), unfilteredCli()).filter((entry) => entry.rows.length > 0 || entry.cli.length > 0).map((entry) => {
    const left = kept.find((other) => other.id === entry.id);
    return { id: entry.id, label: entry.label, count: (left?.rows.length ?? 0) + (left?.cli.length ?? 0) };
  });
});
const activeId = $derived(activeTab(tabs, origin, filtering));
const group = $derived(kept.find((entry) => entry.id === activeId) ?? null);
const cliLoading = $derived(copilotBackend && (section === 'skills' || section === 'mcp') && cliInventory === null);

function unfilteredRows(): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot') : list);
  return section === 'skills' ? own(caps.skills) : section === 'agents' ? caps.agents : section === 'mcp' ? own(caps.mcp) : [];
}

function unfilteredCli(): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  return section === 'skills' ? cliInventory.skills : section === 'mcp' ? cliInventory.mcp : [];
}

const overrideCount = $derived(!caps ? 0
  : [...caps.skills, ...caps.agents, ...caps.mcp].filter((row) => row.override).length + caps.cli.filter((tool) => tool.overrideMode).length);

function countFor(id: Section): number {
  return id === 'cli' ? toolsKept().length : listFor(id).length + cliRowsFor(id).length;
}

function offFor(id: Section): number {
  if (!caps) return 0;
  if (id === 'cli') return toolsKept().filter((tool) => tool.mode === 'disabled').length;
  return listFor(id).filter((row) => row.effective === 'off').length + cliRowsFor(id).filter((row) => !row.enabled).length;
}

/** A CLI resource of the Copilot CLI is the CLI's own list: howlness cannot scope it to one workspace. */
function fixed(row: ScopeCapabilityRow | ScopeCliCapabilityRow): boolean {
  const origin = (row as ScopeCapabilityRow).origin;
  return copilotBackend && origin === 'copilot';
}

async function setRow(row: ScopeCapabilityRow, value: 'on' | 'off' | null): Promise<void> {
  if (fixed(row)) return;
  await store.setScopeCapability(scopeId, { kind: row.kind, ids: [row.id], value });
}

async function setMode(tool: ScopeCliCapabilityRow, mode: CliToolMode | null): Promise<void> {
  await store.setScopeCapability(scopeId, { kind: 'cli', ids: [tool.id], value: mode });
}

const noun = $derived(section === 'cli' ? 'CLI tools' : section === 'mcp' ? 'MCP servers' : section);
const shown = $derived(section === 'cli' ? toolsKept().length : kept.reduce((sum, entry) => sum + entry.rows.length + entry.cli.length, 0));
</script>

<div class="hl-scroll scope-caps" style="padding:8px 10px;width:100%;box-sizing:border-box;display:grid;gap:5px;max-width:1280px;margin:0 auto;align-content:start">
  <header class="caps-head">
    <h2><Icon name="shield-check" size={15} /> Capabilities</h2>
    {#if caps && overrideCount > 0}
      <Chip tone="info" title={`${overrideCount} setting${overrideCount === 1 ? '' : 's'} differ from Configure`}>{overrideCount} changed here</Chip>
    {/if}
    <span class="ws-faint small caps-sub" title={`What sessions in ${scope?.label ?? 'this workspace'} may use: every row follows Configure until this workspace changes it, and a change here reaches no other workspace.`}>
      What sessions in {scope?.label ?? 'this workspace'} may use: every row follows Configure until it is changed here.
    </span>
  </header>

  <!-- One bar for everything you can press: the type tabs, the filter, then the page's own actions on the right. -->
  <div class="caps-bar">
    <div class="caps-tabs" role="tablist" aria-label="Capability type">
      {#each SECTIONS as tab (tab.id)}
        <Button size="sm" class={section === tab.id ? 'caps-selected' : ''} pressed={section === tab.id} role="tab" aria-selected={section === tab.id}
          onclick={() => (section = tab.id)} title={tab.note}>
          <Icon name={tab.icon} size={13} /> {tab.label}
          {#if caps}<span class="caps-count">{countFor(tab.id)}</span>{/if}
          {#if caps && offFor(tab.id) > 0}<span class="caps-off">{offFor(tab.id)} off</span>{/if}
        </Button>
      {/each}
    </div>
    <ResourceFilter bind:value={query} noun={noun} />
    <span class="caps-actions">
      <Button size="sm" icon="wrench" onclick={() => store.openCustomize(section === 'cli' ? 'cli' : section === 'mcp' ? 'mcp' : section === 'agents' ? 'agents' : 'skills')}>Manage in Configure</Button>
      {#if caps && overrideCount > 0}
        <Button size="sm" busy={store.scopeCapabilitiesBusy} onclick={() => void store.resetScopeCapabilities(scopeId)} title="Follow Configure again for every capability in this workspace">Reset to global</Button>
      {/if}
    </span>
  </div>

  {#if !caps}
    <Card><span class="ws-faint small"><Spinner size={12} /> Reading this workspace's capabilities…</span></Card>
  {:else if section === 'cli'}
    <div class="rg">
      {#each toolsKept() as tool (tool.id)}
        <ResourceItem name={tool.name} desc={`Configure: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`} title={`Configure: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`}>
          {#snippet badges()}
            {#if !tool.installed}<span class="ri-badge warn">not installed</span>{/if}
            {#if tool.overrideMode}<span class="ri-badge edited" title={`Overrides global (Configure: ${modeWord(tool.inheritedMode)})`}>overrides global</span>{/if}
          {/snippet}
          {#snippet actions()}
            <div class="caps-seg" role="radiogroup" aria-label={`${tool.name} access in this workspace`} data-testid={`cap-cli-${tool.id}`}>
              {#each MODES as item (item.id)}
                <Button size="sm" variant={tool.mode === item.id ? 'primary' : 'default'} class="caps-choice" pressed={tool.mode === item.id} role="radio" aria-checked={tool.mode === item.id}
                  title={`${item.hint}${tool.defaultMode === item.id ? ' (the default)' : ''}. Applies to this workspace's sessions at their next command.`}
                  onclick={() => void setMode(tool, item.id)}>{item.label}{#if tool.defaultMode === item.id}<span class="caps-default">•</span>{/if}</Button>
              {/each}
            </div>
            <span class="caps-slot">
              {#if tool.overrideMode}
                <IconButton icon="rotate-cw" size="sm" label={`Follow Configure again (${modeWord(tool.inheritedMode)})`} onclick={() => void setMode(tool, null)} />
              {/if}
            </span>
          {/snippet}
        </ResourceItem>
      {/each}
    </div>
    {#if filtering && shown === 0}<p class="ws-faint small">No CLI tool matches &ldquo;{query.trim()}&rdquo;.</p>{/if}
    <p class="ws-faint small caps-foot" title="A mode is enforced on every command a session here runs, whatever its approvals. Installing a tool and the account it uses are app-wide: Configure → CLI tools.">A mode (• marks the default) is enforced on every command, whatever the approvals. Installing and accounts are app-wide: Configure → CLI tools.</p>
  {:else}
    <ResourceTabs {tabs} active={activeId} {filtering} label="Where these come from" onpick={(id) => (origin = id)} />
    {#if cliInventory?.error && (section === 'skills' || section === 'mcp')}
      <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> The Copilot CLI's list could not be read: {cliInventory.error}</div>
    {/if}
    {#if group && group.cli.length > 0}
      <p class="ws-faint small caps-foot" title="Listed by the Copilot CLI for this folder. Sessions here start with these as the CLI keeps them, so their switch is app-wide.">Listed by the Copilot CLI for this folder: the switch is app-wide (Configure → {section === 'mcp' ? 'MCP servers' : 'Skills'} → Copilot CLI).</p>
      <div class="rg">
        {#each group.cli as row (row.name)}
          <ResourceItem name={row.name} desc={row.detail ?? ''} mono title={row.detail ?? undefined} off={!row.enabled}>
            {#snippet actions()}
              <span data-testid={`cap-cli-${section}-${row.name}`}><Chip tone={row.enabled ? 'ok' : 'warn'} title="The Copilot CLI's own setting, the same in every workspace">{row.enabled ? 'On' : 'Off'} · app-wide</Chip></span>
              <span class="caps-slot"></span>
            {/snippet}
          </ResourceItem>
        {/each}
      </div>
    {:else if group && group.rows.length > 0}
      <div class="rg">
        {#each group.rows as row (row.id)}
          <ResourceItem name={row.id} desc={row.description ?? ''} off={row.effective === 'off'}
            title={[row.description, fixed(row) ? 'The Copilot CLI\'s own list: its switch is app-wide.' : ''].filter(Boolean).join('\n') || undefined}>
            {#snippet badges()}
              {#if row.override}<span class="ri-badge edited" title={`Overrides global (Configure: ${row.inherited})`}>overrides global</span>{/if}
              {#if row.kind === 'mcp' && row.trusted === false && row.effective === 'off'}<span class="ri-badge warn" title="Turning it on trusts it: howlness will run its program for this workspace's sessions.">trusts on enable</span>{/if}
              {#if row.origin === 'builtin' && row.effective === 'off'}<span class="ri-badge" title="A stage session that names this skill in this workspace will not get it.">stages skip it</span>{/if}
            {/snippet}
            {#snippet actions()}
              <span data-testid={`cap-${row.kind}-${row.id}`} class="caps-act">
                <ResourceActions resource={{ kind: row.kind, name: row.id, cwd: scope?.path ?? '', scopeId }} folder={!(row.kind === 'agent' && row.origin === 'builtin')} />
                <div class="caps-seg" role="radiogroup" aria-label={`${row.id} in this workspace`}>
                  <Button size="sm" variant={row.effective === 'on' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'on'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'on'}
                    title="Sessions in this workspace load or start it"
                    onclick={() => void setRow(row, 'on')}>On</Button>
                  <Button size="sm" variant={row.effective === 'off' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'off'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'off'}
                    title="Sessions in this workspace do not load or start it"
                    onclick={() => void setRow(row, 'off')}>Off</Button>
                </div>
              </span>
              <span class="caps-slot">
                {#if row.override}
                  <IconButton icon="rotate-cw" size="sm" label={`Follow Configure again (${row.inherited})`} onclick={() => void setRow(row, null)} />
                {/if}
              </span>
            {/snippet}
          </ResourceItem>
        {/each}
      </div>
      <p class="ws-faint small caps-foot">New sessions only: a session that is already open keeps what it started with.</p>
    {:else if cliLoading}
      <Card><span class="ws-faint small"><Spinner size={12} /> Asking the Copilot CLI…</span></Card>
    {:else if filtering}
      <p class="ws-faint small">No {noun === 'skills' || noun === 'agents' ? noun.slice(0, -1) : 'MCP server'} matches &ldquo;{query.trim()}&rdquo;.</p>
    {:else}
      <Card variant="empty"><p>Nothing of this kind is available here.</p></Card>
    {/if}
  {/if}
</div>

<style>
  .caps-head { display: flex; gap: 8px; align-items: center; min-width: 0; }
  .caps-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 14px; white-space: nowrap; }
  .caps-sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The tabs, the filter and the page's own actions share one line, and wrap on a narrow window. */
  .caps-bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; padding-bottom: 5px; border-bottom: 1px solid var(--border); }
  .caps-actions { display: flex; gap: 5px; align-items: center; margin-left: auto; }
  .caps-tabs { display: flex; gap: 3px; flex-wrap: wrap; }
  .scope-caps :global(.caps-selected) { color: #edd9b7; border-color: rgba(217, 164, 65, 0.5); background: rgba(217, 164, 65, 0.15); }
  .caps-count { opacity: .6; font-size: 11px; margin-left: 2px; }
  .caps-off { color: var(--warn); font-size: 11px; margin-left: 4px; }
  .caps-act { display: inline-flex; align-items: center; gap: 3px; }
  .caps-seg { display: flex; gap: 3px; align-items: center; }
  /* `primary` is the taller `ws-btn-new` and `default` the 24px `ws-btn-tiny`: pin both to the small control height, so
     picking a mode recolours the row and never resizes it. */
  .scope-caps :global(.caps-choice) { height: var(--ctl-sm); min-height: var(--ctl-sm); padding: 0 8px; font-size: 12px; }
  .caps-default { margin-left: 4px; opacity: .7; }
  /* The reset action lives in this slot and nowhere else: empty on an inherited row, one icon on an overridden one. */
  .caps-slot { display: inline-flex; align-items: center; justify-content: center; width: 26px; min-width: 26px; flex: none; }
  .caps-foot { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>