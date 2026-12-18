<script lang="ts">
/**
 * The workspace's own Capabilities tab: every skill, agent, MCP server and CLI tool a session here can use, with what
 * the app-wide Capabilities say and what this workspace says. A row is switched here or left to the app-wide Capabilities, and the reset arrow next to
 * the controls drops the override again. Only the exception is written out: an overridden row carries an "Overrides global" chip
 * and the arrow, an inherited row says nothing. Authoring (upload, edit, delete, install) stays in the app-wide Capabilities: one place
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
import { OPENSPEC_SECTION, splitOpenSpec } from '../hooks';
import { sourceOf, type SourceTab } from '../resourceSources';

let { scopeId }: { scopeId: string } = $props();

type Section = 'skills' | 'agents' | 'mcp' | 'hooks' | 'cli';
interface SectionDef {
  id: Section;
  label: string;
  icon: 'sparkles' | 'bot' | 'plug' | 'zap' | 'terminal';
  note: string;
}

const SECTIONS: SectionDef[] = [
  { id: 'skills', label: 'Skills', icon: 'sparkles', note: 'Instructions a session loads only when a task needs them.' },
  { id: 'agents', label: 'Personas', icon: 'bot', note: 'The specialists a session here can start as.' },
  { id: 'mcp', label: 'MCP servers', icon: 'plug', note: 'Programs howlness starts for this workspace, and the tools they add to a prompt.' },
  { id: 'hooks', label: 'Agentic hooks', icon: 'zap', note: 'Hooks that watch this workspace\'s sessions: yours, and the ones howlness ships.' },
  { id: 'cli', label: 'CLI tools', icon: 'terminal', note: 'Modes are enforced on every shell command, whatever the session approval mode.' },
];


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
let origin = $state<string>('howlness');
let query = $state('');
// A howlness:settings link names the list and the entry it is about: open that list filtered to it, once.
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'workspace') return;
  section = focus.section;
  query = focus.name ?? '';
  changedOnly = false;
  store.settingsFocus = null;
});
/** Only the rows this workspace overrides. */
let changedOnly = $state(false);
const filtering = $derived(query.trim() !== '' || changedOnly);

const caps = $derived(store.scopeCapabilitiesFor === scopeId ? store.scopeCapabilities : null);
const scope = $derived(store.scope(scopeId));
const copilotBackend = $derived(store.backend === 'copilot');

$effect(() => {
  if (scopeId) void store.loadScopeCapabilities(scopeId);
});

/**
 * On the Copilot backend, Skills and MCP list what the Copilot CLI itself reports, in the groups the app-wide Capabilities show (Personal,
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

/** The same source tabs the app-wide Capabilities show, in the same order and words, so a row is recognisable in both places. */
const ownSource = (row: ScopeCapabilityRow): SourceTab => sourceOf({ origin: row.origin, howlness: row.howlness });
const cliSource = (row: CopilotCliResource): SourceTab => sourceOf({ origin: 'copilot', group: row.group });
const originLabel = (row: ScopeCapabilityRow) => ownSource(row).label;

/** What the filter keeps, in every tab and section: the counts and the open list both read these. */
function listFor(id: Section): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot') : list);
  const all = id === 'skills' ? own(caps.skills) : id === 'agents' ? caps.agents : id === 'mcp' ? own(caps.mcp) : id === 'hooks' ? caps.hooks : [];
  return all.filter((row) => (!changedOnly || !!row.override) && matches(query, row.id, row.label, row.description, originLabel(row), row.kind));
}

/** The Copilot CLI's skills or servers this workspace switched off: the only override a CLI entry can have. */
function offHere(id: Section): Set<string> {
  return new Set((id === 'skills' ? caps?.copilotOff?.skills : id === 'mcp' ? caps?.copilotOff?.mcp : null) ?? []);
}

function cliRowsFor(id: Section): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  const all = id === 'skills' ? cliInventory.skills : id === 'mcp' ? cliInventory.mcp : [];
  const off = offHere(id);
  return all.filter((row) => (!changedOnly || off.has(row.name)) && matches(query, row.name, row.group, row.detail));
}

function toolsKept(): ScopeCliCapabilityRow[] {
  return (caps?.cli ?? []).filter((tool) => (!changedOnly || !!tool.overrideMode) && matches(query, tool.id, tool.name));
}

type Group = { id: string; label: string; rows: ScopeCapabilityRow[]; cli: CopilotCliResource[] };

function buildGroups(own: ScopeCapabilityRow[], cli: CopilotCliResource[]): Group[] {
  const groups = new Map<string, Group & { rank: number }>();
  const groupOf = (tab: SourceTab) => {
    const found = groups.get(tab.id);
    if (found) return found;
    const next = { id: tab.id, label: tab.label, rank: tab.rank, rows: [] as ScopeCapabilityRow[], cli: [] as CopilotCliResource[] };
    groups.set(tab.id, next);
    return next;
  };
  for (const row of own) groupOf(ownSource(row)).rows.push(row);
  // A Copilot CLI entry howlness already lists (a howlness skill or server the CLI was handed) is shown once, as howlness's row.
  const listed = new Set(own.map((row) => row.id));
  for (const row of cli) if (!listed.has(row.name)) groupOf(cliSource(row)).cli.push(row);
  return [...groups.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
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
const empty = $derived(!group || group.rows.length + group.cli.length === 0);
const cliLoading = $derived(copilotBackend && (section === 'skills' || section === 'mcp') && cliInventory === null);

function unfilteredRows(): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot') : list);
  return section === 'skills' ? own(caps.skills) : section === 'agents' ? caps.agents : section === 'mcp' ? own(caps.mcp) : section === 'hooks' ? caps.hooks : [];
}

function unfilteredCli(): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  return section === 'skills' ? cliInventory.skills : section === 'mcp' ? cliInventory.mcp : [];
}

/** What one section overrides, unfiltered: the ids its "Reset" button sends back to the app-wide Capabilities. */
function overridesOf(id: Section): string[] {
  if (!caps) return [];
  if (id === 'cli') return caps.cli.filter((tool) => tool.overrideMode).map((tool) => tool.id);
  const rows = id === 'skills' ? caps.skills : id === 'agents' ? caps.agents : id === 'hooks' ? caps.hooks : caps.mcp;
  const own = rows.filter((row) => row.override && !(copilotBackend && row.kind !== 'agent' && row.origin === 'copilot')).map((row) => row.id);
  return [...new Set([...own, ...(copilotBackend ? offHere(id) : [])])];
}

const overrideCount = $derived(SECTIONS.reduce((sum, entry) => sum + overridesOf(entry.id).length, 0));
// Off by itself once nothing is changed here, since its button goes away with the last change.
$effect(() => { if (overrideCount === 0) changedOnly = false; });
let resetting = $state<Section | null>(null);

async function resetSection(id: Section): Promise<void> {
  const ids = overridesOf(id);
  if (!ids.length) return;
  resetting = id;
  try {
    await store.setScopeCapability(scopeId, { kind: id === 'cli' ? 'cli' : id === 'skills' ? 'skill' : id === 'agents' ? 'agent' : id === 'hooks' ? 'hook' : 'mcp', ids, value: null });
  } finally {
    resetting = null;
  }
}

/** A Copilot CLI entry: off here, or back to the CLI's app-wide answer. It cannot be turned on where the CLI has it off. */
async function setCliRow(name: string, value: 'off' | null): Promise<void> {
  await store.setScopeCapability(scopeId, { kind: section === 'skills' ? 'skill' : 'mcp', ids: [name], value });
}

function countFor(id: Section): number {
  return id === 'cli' ? toolsKept().length : listFor(id).length + cliRowsFor(id).length;
}

function offFor(id: Section): number {
  if (!caps) return 0;
  if (id === 'cli') return toolsKept().filter((tool) => tool.mode === 'disabled').length;
  const off = offHere(id);
  return listFor(id).filter((row) => row.effective === 'off').length + cliRowsFor(id).filter((row) => !row.enabled || off.has(row.name)).length;
}

/**
 * A skill or MCP server read from ~/.copilot by howlness's own scan, on the Copilot backend: the CLI's list stands for it
 * (and is switched there), so this row is never shown. Agents are howlness's list on every backend, so they always switch.
 */
function fixed(row: ScopeCapabilityRow | ScopeCliCapabilityRow): boolean {
  const item = row as ScopeCapabilityRow;
  return copilotBackend && item.origin === 'copilot' && item.kind !== 'agent';
}

async function setRow(row: ScopeCapabilityRow, value: 'on' | 'off' | null): Promise<void> {
  if (fixed(row)) return;
  await store.setScopeCapability(scopeId, { kind: row.kind, ids: [row.id], value });
}

async function setMode(tool: ScopeCliCapabilityRow, mode: CliToolMode | null): Promise<void> {
  await store.setScopeCapability(scopeId, { kind: 'cli', ids: [tool.id], value: mode });
}

const noun = $derived(section === 'cli' ? 'CLI tools' : section === 'mcp' ? 'MCP servers' : section === 'hooks' ? 'hooks' : section === 'agents' ? 'personas' : section);
const shown = $derived(section === 'cli' ? toolsKept().length : kept.reduce((sum, entry) => sum + entry.rows.length + entry.cli.length, 0));
</script>

<div class="hl-scroll scope-caps" style="padding:8px 10px;width:100%;box-sizing:border-box;display:grid;gap:5px;max-width:1280px;margin:0 auto;align-content:start">
  <header class="caps-head">
    <h2><Icon name="shield-check" size={15} /> Capabilities</h2>
    {#if caps && overrideCount > 0}
      <Button size="sm" class={changedOnly ? 'caps-selected caps-changed' : 'caps-changed'} pressed={changedOnly} onclick={() => (changedOnly = !changedOnly)}
        title={changedOnly ? 'Show everything again' : `Show only the ${overrideCount} setting${overrideCount === 1 ? '' : 's'} this workspace changes`}>
        <Icon name="sliders" size={12} /> {overrideCount} changed here
      </Button>
    {/if}
    <span class="ws-faint small caps-sub" title={`What sessions in ${scope?.label ?? 'this workspace'} may use: every row follows the app-wide Capabilities until this workspace changes it, and a change here reaches no other workspace.`}>
      What sessions in {scope?.label ?? 'this workspace'} may use: every row follows the app-wide Capabilities until it is changed here.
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
          {#if caps && overridesOf(tab.id).length > 0}<span class="caps-own" title="Changed in this workspace">{overridesOf(tab.id).length} changed</span>{/if}
        </Button>
      {/each}
    </div>
    <ResourceFilter bind:value={query} noun={noun} />
    <span class="caps-actions">
      <Button size="sm" icon="wrench" onclick={() => store.openCustomize(section)}>Manage in Capabilities</Button>
      {#if caps && overridesOf(section).length > 0}
        <Button size="sm" icon="rotate-cw" busy={resetting === section} disabled={!!resetting} onclick={() => void resetSection(section)}
          title={`Follow the app-wide Capabilities again for every ${noun === 'CLI tools' ? 'CLI tool' : noun === 'MCP servers' ? 'MCP server' : noun.slice(0, -1)} this workspace changes`}>
          Reset {SECTIONS.find((entry) => entry.id === section)?.label} ({overridesOf(section).length})
        </Button>
      {/if}
      {#if caps && overrideCount > overridesOf(section).length}
        <Button size="sm" busy={store.scopeCapabilitiesBusy} onclick={() => void store.resetScopeCapabilities(scopeId)} title="Follow the app-wide Capabilities again for every capability in this workspace, in every tab">Reset all ({overrideCount})</Button>
      {/if}
    </span>
  </div>

  {#if !caps}
    <Card><span class="ws-faint small"><Spinner size={12} /> Reading this workspace's capabilities…</span></Card>
  {:else if section === 'cli'}
    <div class="rg">
      {#each toolsKept() as tool (tool.id)}
        <ResourceItem name={tool.name} changed={!!tool.overrideMode} desc={`Capabilities: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`} title={`Capabilities: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`}>
          {#snippet badges()}
            {#if !tool.installed}<span class="ri-badge warn">not installed</span>{/if}
            {#if tool.overrideMode}<span class="ri-badge edited" title={`Overrides global (Capabilities: ${modeWord(tool.inheritedMode)})`}>overrides global</span>{/if}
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
                <IconButton icon="rotate-cw" size="sm" label={`Follow the app-wide Capabilities again (${modeWord(tool.inheritedMode)})`} onclick={() => void setMode(tool, null)} />
              {/if}
            </span>
          {/snippet}
        </ResourceItem>
      {/each}
    </div>
    {#if filtering && shown === 0}<p class="ws-faint small">{changedOnly && !query.trim() ? 'This workspace changes no CLI tool.' : `No CLI tool matches “${query.trim()}”.`}</p>{/if}
    <p class="ws-faint small caps-foot" title="A mode is enforced on every command a session here runs, whatever its approvals. Installing a tool and the account it uses are app-wide: Capabilities → CLI tools.">A mode (• marks the default) is enforced on every command, whatever the approvals. Installing and accounts are app-wide: Capabilities → CLI tools.</p>
  {:else}
    <ResourceTabs {tabs} active={activeId} {filtering} label="Where these come from" onpick={(id) => (origin = id)} />
    {#if cliInventory?.error && (section === 'skills' || section === 'mcp')}
      <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> The Copilot CLI's list could not be read: {cliInventory.error}</div>
    {/if}
    {#if group && group.cli.length > 0}
      <p class="ws-faint small caps-foot" title={section === 'mcp'
        ? 'Listed by the Copilot CLI for this folder. One Copilot CLI serves every workspace, so a server switched off here keeps running; its tools are refused in this workspace\'s sessions. A server the CLI has off can only be switched on app-wide.'
        : 'Listed by the Copilot CLI for this folder. One Copilot CLI serves every workspace, so a skill switched off here stays listed to the agent; its sessions are told not to use it. A skill the CLI has off can only be switched on app-wide.'}>
        {section === 'mcp' ? 'Off here refuses the server\'s tools in this workspace.' : 'Off here tells this workspace\'s sessions not to use the skill (the CLI still lists it).'} What the CLI has off is switched on app-wide: Capabilities → Copilot CLI.
      </p>
      {@const off = offHere(section)}
      <div class="rg">
        {#each group.cli as row (row.name)}
          {@const here = off.has(row.name)}
          {@const on = row.enabled && !here}
          <ResourceItem name={row.name} desc={row.detail ?? ''} mono title={row.detail ?? undefined} off={!on} changed={here}>
            {#snippet badges()}
              {#if here}<span class="ri-badge edited" title="Overrides global (Copilot CLI: on)">overrides global</span>{:else if !row.enabled}<span class="ri-badge warn" title="Off in the Copilot CLI, for every workspace">off app-wide</span>{/if}
            {/snippet}
            {#snippet actions()}
              <div class="caps-seg" role="radiogroup" aria-label={`${row.name} in this workspace`} data-testid={`cap-cli-${section}-${row.name}`}>
                <Button size="sm" variant={on ? 'primary' : 'default'} class="caps-choice" pressed={on} disabled={!row.enabled} role="radio" aria-checked={on}
                  title={row.enabled ? 'Follow the Copilot CLI: on' : 'Off in the Copilot CLI: switch it on app-wide in Capabilities → Copilot CLI'}
                  onclick={() => void setCliRow(row.name, null)}>On</Button>
                <Button size="sm" variant={!on ? 'primary' : 'default'} class="caps-choice" pressed={!on} disabled={!row.enabled} role="radio" aria-checked={!on}
                  title={section === 'mcp' ? 'Refuse its tools in this workspace' : 'Tell this workspace\'s sessions not to use it'}
                  onclick={() => void setCliRow(row.name, 'off')}>Off</Button>
              </div>
              <span class="caps-slot">
                {#if here}<IconButton icon="rotate-cw" size="sm" label="Follow the Copilot CLI again (on)" onclick={() => void setCliRow(row.name, null)} />{/if}
              </span>
            {/snippet}
          </ResourceItem>
        {/each}
      </div>
    {/if}
    {#if group && group.rows.length > 0}
      {@const split = splitOpenSpec(group.rows)}
      {#if split.general.length > 0}
        <div class="rg">
          {#each split.general as row (row.id)}{@render capRow(row)}{/each}
        </div>
      {/if}
      {#if split.openspec.length > 0}
        <div class="caps-section-head">
          <Icon name="layers" size={13} />
          <span class="caps-section-name">{OPENSPEC_SECTION.label}</span>
          <span class="ws-faint small">{OPENSPEC_SECTION.description}</span>
        </div>
        <div class="rg">
          {#each split.openspec as row (row.id)}{@render capRow(row)}{/each}
        </div>
      {/if}
      <p class="ws-faint small caps-foot">{section === 'hooks' ? 'Hooks start off. Turn one on here or follow the app-wide Capabilities. Changes apply at the next trigger in this workspace.' : 'New sessions only: a session that is already open keeps what it started with.'}</p>
    {/if}
    {#if empty && cliLoading}
      <Card><span class="ws-faint small"><Spinner size={12} /> Asking the Copilot CLI…</span></Card>
    {:else if empty && filtering}
      <p class="ws-faint small">{changedOnly && !query.trim() ? `This workspace changes no ${noun}.` : `No ${noun === 'skills' || noun === 'personas' || noun === 'hooks' ? noun.slice(0, -1) : 'MCP server'} matches “${query.trim()}”${changedOnly ? ' among the changed ones' : ''}.`}</p>
    {:else if empty}
      <Card variant="empty"><p>Nothing of this kind is available here.</p></Card>
    {/if}
  {/if}
</div>

{#snippet capRow(row: ScopeCapabilityRow)}
  <ResourceItem name={row.label ?? row.id} desc={row.description ?? ''} off={row.effective === 'off'} changed={!!row.override}
    title={[row.description, fixed(row) ? 'The Copilot CLI\'s own list: its switch is app-wide.' : ''].filter(Boolean).join('\n') || undefined}>
    {#snippet badges()}
      {#if row.override}<span class="ri-badge edited" title={`Overrides global (Capabilities: ${row.inherited})`}>overrides global</span>{/if}
      {#if row.kind === 'mcp' && row.trusted === false && row.effective === 'off'}<span class="ri-badge warn" title="Turning it on trusts it: howlness will run its program for this workspace's sessions.">trusts on enable</span>{/if}
      {#if row.kind === 'skill' && row.origin === 'builtin' && row.effective === 'off'}<span class="ri-badge" title="A stage session that names this skill in this workspace will not get it.">stages skip it</span>{/if}
    {/snippet}
    {#snippet actions()}
      <span data-testid={`cap-${row.kind}-${row.id}`} class="caps-act">
        {#if row.kind === 'hook'}
          <IconButton icon="pencil" size="sm" label="Open the hook in Capabilities" onclick={() => store.openSettings('app', 'hooks', row.id)} />
        {:else}
          <ResourceActions resource={{ kind: row.kind, name: row.id, cwd: scope?.path ?? '', scopeId }} folder={!(row.kind === 'agent' && row.origin === 'builtin')} />
        {/if}
        <div class="caps-seg" role="radiogroup" aria-label={`${row.label ?? row.id} in this workspace`}>
          <Button size="sm" variant={row.effective === 'on' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'on'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'on'}
            title={row.kind === 'hook' ? 'The hook runs for sessions in this workspace' : 'Sessions in this workspace load or start it'}
            onclick={() => void setRow(row, 'on')}>On</Button>
          <Button size="sm" variant={row.effective === 'off' ? 'primary' : 'default'} class="caps-choice" pressed={row.effective === 'off'} disabled={fixed(row)} role="radio" aria-checked={row.effective === 'off'}
            title={row.kind === 'hook' ? 'The hook never runs for sessions in this workspace' : 'Sessions in this workspace do not load or start it'}
            onclick={() => void setRow(row, 'off')}>Off</Button>
        </div>
      </span>
      <span class="caps-slot">
        {#if row.override}
          <IconButton icon="rotate-cw" size="sm" label={`Follow the app-wide Capabilities again (${row.inherited})`} onclick={() => void setRow(row, null)} />
        {/if}
      </span>
    {/snippet}
  </ResourceItem>
{/snippet}

<style>
  .caps-head { display: flex; gap: 8px; align-items: center; min-width: 0; }
  .caps-head h2 { margin: 0; display: inline-flex; gap: 6px; align-items: center; font-size: 14px; white-space: nowrap; }
  .caps-sub { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The tabs, the filter and the page's own actions share one line, and wrap on a narrow window. */
  .caps-bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; padding-bottom: 5px; border-bottom: 1px solid var(--border); }
  .caps-actions { display: flex; gap: 5px; align-items: center; margin-left: auto; }
  .caps-tabs { display: flex; gap: 3px; flex-wrap: wrap; }
  .scope-caps :global(.caps-selected) { color: var(--primary-text); border-color: color-mix(in srgb, var(--primary) 50%, transparent); background: color-mix(in srgb, var(--primary) 15%, transparent); }
  .caps-count { opacity: .6; font-size: 11px; margin-left: 2px; }
  .caps-off { color: var(--warn); font-size: 11px; margin-left: 4px; }
  .caps-own { color: var(--info); font-size: 11px; margin-left: 4px; }
  .caps-section-head { display: flex; align-items: center; gap: 8px; margin: 12px 0 2px; padding-top: 8px; border-top: 1px solid var(--border); color: var(--info); }
  .caps-section-name { font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; }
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
