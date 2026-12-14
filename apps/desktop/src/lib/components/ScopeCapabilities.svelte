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
import Spinner from './Spinner.svelte';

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

function listFor(id: Section): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot') : list);
  if (id === 'skills') return own(caps.skills);
  if (id === 'agents') return caps.agents;
  if (id === 'mcp') return own(caps.mcp);
  return [];
}

function cliRowsFor(id: Section): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  return id === 'skills' ? cliInventory.skills : id === 'mcp' ? cliInventory.mcp : [];
}

type Group = { id: string; label: string; rows: ScopeCapabilityRow[]; cli: CopilotCliResource[] };

const rows = $derived(listFor(section));
const cliRows = $derived(cliRowsFor(section));
const groups = $derived.by((): Group[] => {
  const fromCli = new Map<string, CopilotCliResource[]>();
  for (const row of cliRows) fromCli.set(row.group, [...(fromCli.get(row.group) ?? []), row]);
  const own = ORIGINS.map((entry) => ({ id: entry.id as string, label: entry.label as string, rows: rows.filter((row) => row.origin === entry.id), cli: [] as CopilotCliResource[] }));
  const cli = [...fromCli].map(([label, items]) => ({ id: `cli:${label}`, label, rows: [] as ScopeCapabilityRow[], cli: items }));
  // The same order as Configure on this backend: the CLI's own list first, howlness's library after it.
  return [...cli, ...own].filter((entry) => entry.rows.length > 0 || entry.cli.length > 0);
});
const group = $derived(groups.find((entry) => entry.id === origin) ?? groups[0] ?? null);
const cliLoading = $derived(copilotBackend && (section === 'skills' || section === 'mcp') && cliInventory === null);

const overrideCount = $derived(!caps ? 0
  : [...caps.skills, ...caps.agents, ...caps.mcp].filter((row) => row.override).length + caps.cli.filter((tool) => tool.overrideMode).length);

function countFor(id: Section): number {
  return id === 'cli' ? caps?.cli.length ?? 0 : listFor(id).length + cliRowsFor(id).length;
}

function offFor(id: Section): number {
  if (!caps) return 0;
  if (id === 'cli') return caps.cli.filter((tool) => tool.mode === 'disabled').length;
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
</script>

<div class="hl-scroll scope-caps" style="padding:12px;display:grid;gap:12px;max-width:980px;margin:0 auto;align-content:start">
  <header class="caps-head">
    <div class="caps-title">
      <h2><Icon name="shield-check" size={16} /> Capabilities</h2>
      {#if caps && overrideCount > 0}
        <Chip tone="info" title={`${overrideCount} setting${overrideCount === 1 ? '' : 's'} differ from Configure`}>{overrideCount} changed here</Chip>
      {/if}
    </div>
    <span class="ws-faint small">
      What sessions in {scope?.label ?? 'this workspace'} may use: every row follows <strong>Configure</strong> until this
      workspace changes it, and a change here reaches no other workspace.
    </span>
  </header>

  <!-- One bar for everything you can press: the type tabs, then the page's own actions on the right. -->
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
    <div class="caps-list">
      {#each caps.cli as tool (tool.id)}
        <div class="caps-row" data-testid={`cap-cli-${tool.id}`}>
          <div class="caps-main">
            <span class="caps-name">
              <span class="caps-label">{tool.name}</span>
              {#if !tool.installed}<Chip tone="warn">not installed</Chip>{/if}
              {#if tool.overrideMode}
                <Chip class="caps-own" title={`Overrides global (Configure: ${modeWord(tool.inheritedMode)})`}>Overrides global</Chip>
              {/if}
            </span>
            <span class="ws-faint small caps-meta">Configure: {modeWord(tool.inheritedMode)} by default{identityNote(tool)}</span>
          </div>
          <div class="caps-controls">
            <div class="caps-seg" role="radiogroup" aria-label={`${tool.name} access in this workspace`}>
              {#each MODES as item (item.id)}
                <Button size="sm" variant={tool.mode === item.id ? 'primary' : 'default'} class="caps-choice" pressed={tool.mode === item.id} role="radio" aria-checked={tool.mode === item.id}
                  title={`${item.hint}. Applies to this workspace's sessions at their next command.`}
                  onclick={() => void setMode(tool, item.id)}>{item.label}<span class="caps-default" class:on={tool.defaultMode === item.id}> · default</span></Button>
              {/each}
            </div>
            <span class="caps-slot">
              {#if tool.overrideMode}
                <IconButton icon="rotate-cw" size="sm" label={`Follow Configure again (${modeWord(tool.inheritedMode)})`} onclick={() => void setMode(tool, null)} />
              {/if}
            </span>
          </div>
        </div>
      {/each}
    </div>
    <p class="ws-faint small caps-foot">A mode is enforced on every command a session here runs, whatever its approvals. Installing a tool and the account it uses are app-wide: Configure → CLI tools.</p>
  {:else}
    {#if groups.length > 1}
      <div class="caps-subtabs" role="tablist" aria-label="Where these come from">
        {#each groups as entry (entry.id)}
          <Button size="sm" class={group?.id === entry.id ? 'caps-selected' : ''} pressed={group?.id === entry.id} role="tab" aria-selected={group?.id === entry.id}
            onclick={() => (origin = entry.id)}>{entry.label} <span class="caps-count">{entry.rows.length + entry.cli.length}</span></Button>
        {/each}
      </div>
    {/if}
    {#if cliInventory?.error && (section === 'skills' || section === 'mcp')}
      <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> The Copilot CLI's list could not be read: {cliInventory.error}</div>
    {/if}
    {#if group && group.cli.length > 0}
      <p class="ws-faint small caps-foot">Listed by the Copilot CLI for this folder. Sessions here start with these as the CLI keeps them, so their switch is app-wide: Configure → {section === 'mcp' ? 'MCP servers' : 'Skills'} → Copilot CLI.</p>
      <div class="caps-list">
        {#each group.cli as row (row.name)}
          <div class="caps-row" data-testid={`cap-cli-${section}-${row.name}`}>
            <div class="caps-main">
              <span class="caps-name"><span class="caps-label">{row.name}</span></span>
              {#if row.detail}<span class="ws-faint small caps-desc" title={row.detail}>{row.detail}</span>{/if}
            </div>
            <div class="caps-controls">
              <Chip tone={row.enabled ? 'ok' : 'warn'} title="The Copilot CLI's own setting, the same in every workspace">{row.enabled ? 'On' : 'Off'} · app-wide</Chip>
              <span class="caps-slot"></span>
            </div>
          </div>
        {/each}
      </div>
    {:else if group}
      <div class="caps-list">
        {#each group.rows as row (row.id)}
          <div class="caps-row" data-testid={`cap-${row.kind}-${row.id}`}>
            <div class="caps-main">
              <span class="caps-name">
                <span class="caps-label">{row.id}</span>
                {#if row.override}
                  <Chip class="caps-own" title={`Overrides global (Configure: ${row.inherited})`}>Overrides global</Chip>
                {/if}
              </span>
              {#if row.description}<span class="ws-faint small caps-desc">{row.description}</span>{/if}
              {#if row.kind === 'mcp' && row.trusted === false && row.effective === 'off'}
                <span class="ws-faint small">Turning it on trusts it: howlness will run its program for this workspace's sessions.</span>
              {/if}
              {#if row.origin === 'builtin' && row.effective === 'off'}
                <span class="ws-faint small">A stage session that names this skill in this workspace will not get it.</span>
              {/if}
              {#if fixed(row)}<span class="ws-faint small">The Copilot CLI's own list: its switch is app-wide (Configure → {row.kind === 'mcp' ? 'MCP servers' : 'Skills'}).</span>{/if}
            </div>
            <div class="caps-controls">
              <ResourceActions resource={{ kind: row.kind, name: row.id, cwd: scope?.path ?? '', scopeId }} folder={!(row.kind === 'agent' && row.origin === 'builtin')} />
              <div class="caps-seg" role="radiogroup" aria-label={`${row.id} in this workspace`}>
                <Button size="sm" variant={row.effective === 'on' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'on'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'on'}
                  title="Sessions in this workspace load or start it"
                  onclick={() => void setRow(row, 'on')}>On</Button>
                <Button size="sm" variant={row.effective === 'off' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'off'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'off'}
                  title="Sessions in this workspace do not load or start it"
                  onclick={() => void setRow(row, 'off')}>Off</Button>
              </div>
              <span class="caps-slot">
                {#if row.override}
                  <IconButton icon="rotate-cw" size="sm" label={`Follow Configure again (${row.inherited})`} onclick={() => void setRow(row, null)} />
                {/if}
              </span>
            </div>
          </div>
        {/each}
      </div>
      <p class="ws-faint small caps-foot">New sessions only: a session that is already open keeps the skills, agents and servers it started with.</p>
    {:else if cliLoading}
      <Card><span class="ws-faint small"><Spinner size={12} /> Asking the Copilot CLI…</span></Card>
    {:else}
      <Card variant="empty"><p>Nothing of this kind is available here.</p></Card>
    {/if}
  {/if}
</div>

<style>
  .caps-head { display: grid; gap: 4px; }
  .caps-title { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .caps-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 15px; }
  /* The tabs take the line; the page's own actions stay at its right end, and only the tabs wrap on a narrow window. */
  .caps-bar { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding-bottom: 6px; border-bottom: 1px solid var(--border); }
  .caps-actions { display: flex; gap: 6px; align-items: center; margin-left: auto; }
  .caps-tabs, .caps-subtabs { display: flex; gap: 4px; flex-wrap: wrap; }
  /* Selected and quiet only change colour: every control keeps the one small-button height (24px), so a row never
     shifts when the choice moves. */
  .scope-caps :global(.caps-selected) { color: #edd9b7; border-color: rgba(217, 164, 65, 0.5); background: rgba(217, 164, 65, 0.15); }
  .caps-count { opacity: .6; font-size: 11px; margin-left: 2px; }
  .caps-off { color: var(--warn); font-size: 11px; margin-left: 6px; }
  .caps-list { display: grid; gap: 6px; }
  /* Two columns on every row: the text, then a control column of one fixed shape. The mode group is the same three
     buttons on every row of a section and the slot after it never collapses, so both ends of the column are at the same
     x down the page whatever a row says. */
  .caps-list > .caps-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: start; padding: 8px 10px; border: 1px solid var(--border); background: var(--panel); }
  .caps-main { display: grid; gap: 2px; min-width: 0; }
  .caps-name { display: inline-flex; gap: 7px; align-items: center; min-height: var(--ctl-sm); font-weight: 600; font-size: 12.5px; min-width: 0; }
  .caps-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .caps-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .caps-desc { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; max-width: 62ch; }
  .caps-controls { display: flex; gap: 6px; align-items: center; justify-content: flex-end; align-self: start; }
  .caps-seg { display: flex; gap: 4px; align-items: center; }
  /* `primary` is the taller `ws-btn-new` and `default` the 24px `ws-btn-tiny`: pin both to the small control height and
     one font size, so picking a mode recolours the row and never resizes it. The " · default" marker keeps its width
     where it is not shown, so the group is exactly as wide and each button exactly where it is on every row. */
  .scope-caps :global(.caps-choice) { height: var(--ctl-sm); min-height: var(--ctl-sm); padding: 0 10px; font-size: 12px; justify-content: flex-start; }
  .caps-default { font-size: 11px; opacity: .6; visibility: hidden; }
  .caps-default.on { visibility: visible; }
  /* The reset action lives in this slot and nowhere else: empty on an inherited row, one 26px icon on an overridden one. */
  .caps-slot { display: inline-flex; align-items: center; justify-content: center; width: 26px; min-width: 26px; flex: none; }
  .caps-foot { margin: 0; }
</style>
