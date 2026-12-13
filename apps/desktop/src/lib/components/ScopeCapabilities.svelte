<script lang="ts">
/**
 * The workspace's own Capabilities tab: every skill, agent, MCP server and CLI tool a session here can use, with what
 * Configure says, what this workspace says, and what that comes to. A row is switched here or left to Configure, and
 * "Use Configure's setting" drops the override again. Authoring (upload, edit, delete, install) stays in Configure:
 * one place creates a resource, this page only decides what this workspace may use.
 */
import type { CliToolMode, ScopeCapabilityRow, ScopeCliCapabilityRow } from '@howlness/protocol';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import Icon from './Icon.svelte';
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
  return tool.identityNoun && tool.selected ? `, ${tool.identityNoun} ${tool.selected}` : '';
}

let section = $state<Section>('skills');
let origin = $state<string>('project');

const caps = $derived(store.scopeCapabilitiesFor === scopeId ? store.scopeCapabilities : null);
const scope = $derived(store.scope(scopeId));
const copilotBackend = $derived(store.backend === 'copilot');

$effect(() => {
  if (scopeId) void store.loadScopeCapabilities(scopeId);
});

function listFor(id: Section): ScopeCapabilityRow[] {
  if (!caps) return [];
  if (id === 'skills') return caps.skills;
  if (id === 'agents') return caps.agents;
  if (id === 'mcp') return caps.mcp;
  return [];
}

const rows = $derived(listFor(section));
const groups = $derived(ORIGINS.map((group) => ({ ...group, rows: rows.filter((row) => row.origin === group.id) })).filter((group) => group.rows.length > 0));
const group = $derived(groups.find((entry) => entry.id === origin) ?? groups[0] ?? null);

const overrideCount = $derived(!caps ? 0
  : [...caps.skills, ...caps.agents, ...caps.mcp].filter((row) => row.override).length + caps.cli.filter((tool) => tool.overrideMode).length);

function countFor(id: Section): number {
  return id === 'cli' ? caps?.cli.length ?? 0 : listFor(id).length;
}

function offFor(id: Section): number {
  if (!caps) return 0;
  if (id === 'cli') return caps.cli.filter((tool) => tool.mode === 'disabled').length;
  return listFor(id).filter((row) => row.effective === 'off').length;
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
      What sessions in {scope?.label ?? 'this workspace'} may use. Each row follows <strong>Configure</strong> unless you
      change it here, and changing it here affects this workspace only. CLI modes are enforced on every command; skills,
      agents and MCP servers are what sessions here load or start.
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
        <Button size="sm" busy={store.scopeCapabilitiesBusy} onclick={() => void store.resetScopeCapabilities(scopeId)} title="Follow Configure again for every capability in this workspace">Reset all</Button>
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
            <span class="caps-name">{tool.name}{#if !tool.installed}<Chip tone="warn">not installed</Chip>{/if}</span>
            <span class="ws-faint small">
              Configure: {modeWord(tool.defaultMode)} by default{identityNote(tool)}.
            </span>
          </div>
          <div class="caps-controls">
            {#each MODES as item (item.id)}
              <Button size="sm" class={tool.mode === item.id ? 'caps-selected' : ''} pressed={tool.mode === item.id} role="radio" aria-checked={tool.mode === item.id}
                title={`${item.hint}. Applies to this workspace's sessions at their next command.`}
                onclick={() => void setMode(tool, item.id)}>{item.label}</Button>
            {/each}
            <span class="caps-from" class:own={!!tool.overrideMode}>{tool.overrideMode ? 'set here' : 'from Configure'}</span>
            {#if tool.overrideMode}
              <Button size="sm" class="caps-quiet" onclick={() => void setMode(tool, null)} title="Follow Configure again">Use Configure's setting</Button>
            {/if}
          </div>
        </div>
      {/each}
    </div>
    <p class="ws-faint small">Installing a tool and the context, profile or account sessions use stay app-wide: those are facts about this machine, not about a workspace. They are in Configure → CLI tools.</p>
  {:else}
    {#if groups.length > 1}
      <div class="caps-subtabs" role="tablist" aria-label="Where these come from">
        {#each groups as entry (entry.id)}
          <Button size="sm" class={group?.id === entry.id ? 'caps-selected' : ''} pressed={group?.id === entry.id} role="tab" aria-selected={group?.id === entry.id}
            onclick={() => (origin = entry.id)}>{entry.label} <span class="caps-count">{entry.rows.length}</span></Button>
        {/each}
      </div>
    {/if}
    {#if group}
      <div class="caps-list">
        {#each group.rows as row (row.id)}
          <div class="caps-row" data-testid={`cap-${row.kind}-${row.id}`}>
            <div class="caps-main">
              <span class="caps-name">{row.id}</span>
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
              <Button size="sm" class={row.effective === 'on' ? 'caps-selected' : ''} pressed={row.effective === 'on'} disabled={fixed(row)}
                title="Sessions in this workspace load or start it"
                onclick={() => void setRow(row, 'on')}>On</Button>
              <Button size="sm" class={row.effective === 'off' ? 'caps-selected' : ''} pressed={row.effective === 'off'} disabled={fixed(row)}
                title="Sessions in this workspace do not load or start it"
                onclick={() => void setRow(row, 'off')}>Off</Button>
              <span class="caps-from" class:own={!!row.override}>
                {row.override ? `set here (Configure: ${row.inherited})` : `from Configure (${row.inherited})`}
              </span>
              {#if row.override}
                <Button size="sm" class="caps-quiet" onclick={() => void setRow(row, null)} title="Follow Configure again">Use Configure's setting</Button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
      <p class="ws-faint small">Changes apply to new sessions in this workspace. A session that is already open keeps the skills, agents and servers it started with.</p>
    {:else}
      <Card variant="empty"><p>Nothing of this kind comes from {ORIGINS.find((entry) => entry.id === origin)?.label ?? 'here'}.</p></Card>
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
  .scope-caps :global(.caps-quiet) { color: var(--muted); border-color: var(--border); }
  .scope-caps :global(.caps-quiet:hover:not(:disabled)) { color: var(--text); }
  .caps-count { opacity: .6; font-size: 11px; margin-left: 2px; }
  .caps-off { color: var(--warn); font-size: 11px; margin-left: 6px; }
  .caps-list { display: grid; gap: 6px; }
  .caps-list > .caps-row { display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; padding: 8px 10px; border: 1px solid var(--border); background: var(--panel); }
  .caps-main { display: grid; gap: 2px; min-width: 0; }
  .caps-name { display: inline-flex; gap: 6px; align-items: center; font-weight: 600; font-size: 12.5px; }
  .caps-desc { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; max-width: 62ch; }
  .caps-controls { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
  .caps-from { font-size: 11px; color: var(--muted); white-space: nowrap; }
  .caps-from.own { color: var(--accent, var(--text)); font-weight: 600; }
</style>
