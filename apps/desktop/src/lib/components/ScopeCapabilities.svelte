<script lang="ts">
import Card from '../ui/Card.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import Loading from '../ui/Loading.svelte';
import EmptyState from '../ui/EmptyState.svelte';
import SearchField from '../ui/SearchField.svelte';
import Segmented from '../ui/Segmented.svelte';
import Switch from '../ui/Switch.svelte';
/**
 * The workspace's own Capabilities tab: every skill, agent, MCP server and CLI tool a session here can use, with what
 * the app-wide settings say and what this workspace says. A row is switched here or left to the app-wide settings, and the reset arrow next to
 * the controls drops the override again. Only the exception is written out: an overridden row carries an "Overrides global" chip
 * and the arrow, an inherited row says nothing. Authoring (upload, edit, delete, install) stays in Settings: one place
 * creates a resource, this page only decides what this workspace may use.
 */
import type { CliToolMode, SettingsSection, CopilotCliResource, CopilotCliResources, ScopeCapabilityRow, ScopeCliCapabilityRow } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import IconButton from '../ui/IconButton.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import { RESOURCE_SECTIONS } from '../settingsNav';
import { activeTab, matches } from '../resourceFilter';
import { OPENSPEC_SECTION, splitOpenSpec } from '../hooks';
import { sourceOf, type SourceTab } from '../resourceSources';
import HowItWorks from './HowItWorks.svelte';
import { PERSISTENT_HELP, persistentTip } from '../persistentSkills';

/** One list of what sessions of this workspace may use: a section of its settings. */
let { scopeId, section }: { scopeId: string; section: Section } = $props();

type Section = SettingsSection;
const SECTIONS = RESOURCE_SECTIONS;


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

let origin = $state<string>('howlness');
let query = $state('');
// A howlness:settings link names the list and the entry it is about: open that list filtered to it, once.
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'workspace' || focus.section !== section) return;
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


/**
 * On the Copilot backend, Skills and MCP list what the Copilot CLI itself reports, in the groups the app-wide settings show (Personal,
 * Workspace, each plugin, built in), read for this workspace's folder. A session there starts with that list as the CLI
 * keeps it, so those rows show the app-wide state; howlness's own scan of ~/.copilot would show the same entries twice.
 */
let cliInventory = $state<CopilotCliResources | null>(null);
let cliFor = '';
$effect(() => {
  const path = scope?.path ?? '';
  void store.copilotCli;
  // The persistent marks of the CLI's skills come with the list, so a change here reads it again.
  void caps;
  if (!copilotBackend || !path) {
    cliInventory = null;
    return;
  }
  let live = true;
  if (cliFor !== path) cliInventory = null;
  cliFor = path;
  api.get<CopilotCliResources>(`/api/copilot/cli-resources?cwd=${encodeURIComponent(path)}&scopeId=${encodeURIComponent(scopeId)}`).then(
    (next) => { if (live) cliInventory = next; },
    (cause) => { if (live) cliInventory = { available: false, error: cause instanceof Error ? cause.message : String(cause), skills: [], mcp: [] }; },
  );
  return () => { live = false; };
});

/** The same source tabs the app-wide settings show, in the same order and words, so a row is recognisable in both places. */
const ownSource = (row: ScopeCapabilityRow): SourceTab => sourceOf({ origin: row.origin, howlness: row.howlness, group: row.group });
const cliSource = (row: CopilotCliResource): SourceTab => sourceOf({ origin: 'copilot', group: row.group });
const originLabel = (row: ScopeCapabilityRow) => ownSource(row).label;

/** A row this workspace changes: its on/off switch, or (skills) its persistent mark. */
const changesHere = (row: ScopeCapabilityRow): boolean => !!row.override || !!row.persistentOverride;

/** What the filter keeps, in every tab and section: the counts and the open list both read these. */
function listFor(id: Section): ScopeCapabilityRow[] {
  if (!caps) return [];
  const own = (list: ScopeCapabilityRow[]) => (copilotBackend ? list.filter((row) => row.origin !== 'copilot' && row.origin !== 'plugin') : list);
  const all = id === 'skills' ? own(caps.skills) : id === 'agents' ? caps.agents : id === 'mcp' ? own(caps.mcp) : id === 'hooks' ? caps.hooks : [];
  return all.filter((row) => (!changedOnly || changesHere(row)) && matches(query, row.id, row.label, row.description, originLabel(row), row.kind));
}

/** The Copilot CLI's skills or servers this workspace switched off: the only override a CLI entry can have. */
function offHere(id: Section): Set<string> {
  return new Set((id === 'skills' ? caps?.copilotOff?.skills : id === 'mcp' ? caps?.copilotOff?.mcp : null) ?? []);
}

function cliRowsFor(id: Section): CopilotCliResource[] {
  if (!copilotBackend || !cliInventory) return [];
  const all = id === 'skills' ? cliInventory.skills : id === 'mcp' ? cliInventory.mcp : [];
  const off = offHere(id);
  return all.filter((row) => (!changedOnly || off.has(row.name) || row.persistentOverride) && matches(query, row.name, row.group, row.detail));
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

/** What one section overrides, unfiltered: the ids its "Reset" button sends back to the app-wide settings. */
function overridesOf(id: Section): string[] {
  if (!caps) return [];
  if (id === 'cli') return caps.cli.filter((tool) => tool.overrideMode).map((tool) => tool.id);
  const rows = id === 'skills' ? caps.skills : id === 'agents' ? caps.agents : id === 'hooks' ? caps.hooks : caps.mcp;
  const own = rows.filter((row) => changesHere(row) && !(copilotBackend && row.kind !== 'agent' && row.origin === 'copilot')).map((row) => row.id);
  return [...new Set([...own, ...(copilotBackend ? offHere(id) : []), ...(id === 'skills' ? cliPinnedHere() : [])])];
}

/** The Copilot CLI's skills whose persistent mark this workspace overrides. */
const cliPinnedHere = (): string[] => (copilotBackend ? (cliInventory?.skills ?? []).filter((row) => row.persistentOverride).map((row) => row.name) : []);

const overrideCount = $derived(SECTIONS.reduce((sum, entry) => sum + overridesOf(entry.id).length, 0));
// Off by itself once nothing is changed here, since its button goes away with the last change.
$effect(() => { if (overrideCount === 0) changedOnly = false; });
let resetting = $state<Section | null>(null);

async function resetSection(id: Section): Promise<void> {
  const ids = overridesOf(id);
  if (!ids.length) return;
  resetting = id;
  try {
    if (id === 'skills') {
      const marked = [...(caps?.skills ?? []).filter((row) => row.persistentOverride).map((row) => row.id), ...cliPinnedHere()];
      if (marked.length) await store.setScopeCapability(scopeId, { kind: 'skill-persistent', ids: marked, value: null });
      const switched = ids.filter((name) => (caps?.skills ?? []).find((row) => row.id === name)?.override || offHere('skills').has(name));
      if (switched.length) await store.setScopeCapability(scopeId, { kind: 'skill', ids: switched, value: null });
    } else {
      await store.setScopeCapability(scopeId, { kind: id === 'cli' ? 'cli' : id === 'agents' ? 'agent' : id === 'hooks' ? 'hook' : 'mcp', ids, value: null });
    }
  } finally {
    resetting = null;
  }
}

/** A Copilot CLI entry: off here, or back to the CLI's app-wide answer. It cannot be turned on where the CLI has it off. */
async function setCliRow(name: string, value: 'off' | null): Promise<void> {
  await store.setScopeCapability(scopeId, { kind: section === 'skills' ? 'skill' : 'mcp', ids: [name], value });
}

/** The pin of a Copilot CLI skill: this workspace's own answer, or none when it says what every workspace say. */
async function setCliPersistent(row: CopilotCliResource, next: boolean): Promise<void> {
  const value = next === !!row.persistentInherited ? null : next ? 'on' : 'off';
  await store.setScopeCapability(scopeId, { kind: 'skill-persistent', ids: [row.name], value });
}

/** A Copilot CLI skill back to the CLI's answer and every workspace's pin. */
async function resetCliRow(row: CopilotCliResource, here: boolean): Promise<void> {
  if (row.persistentOverride) await store.setScopeCapability(scopeId, { kind: 'skill-persistent', ids: [row.name], value: null });
  if (here) await setCliRow(row.name, null);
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

/** The pin of a skill: this workspace's own answer, or none when it says what every workspace say. */
async function setPersistent(row: ScopeCapabilityRow, next: boolean): Promise<void> {
  if (fixed(row)) return;
  const value = next === !!row.persistentInherited ? null : next ? 'on' : 'off';
  await store.setScopeCapability(scopeId, { kind: 'skill-persistent', ids: [row.id], value });
}

/** The reset arrow of a row: both its switch and its persistent mark follow every workspace again. */
async function resetRow(row: ScopeCapabilityRow): Promise<void> {
  if (fixed(row)) return;
  if (row.persistentOverride) await store.setScopeCapability(scopeId, { kind: 'skill-persistent', ids: [row.id], value: null });
  if (row.override) await setRow(row, null);
}

const changedWhat = (row: ScopeCapabilityRow): string => {
  const parts = [
    row.override ? `switch: ${row.inherited} in every workspace` : '',
    row.persistentOverride ? `persistent: ${row.persistentInherited ? 'yes' : 'no'} in every workspace` : '',
  ].filter(Boolean);
  return `Every workspace: ${parts.join('; ')}`;
};

async function setMode(tool: ScopeCliCapabilityRow, mode: CliToolMode | null): Promise<void> {
  await store.setScopeCapability(scopeId, { kind: 'cli', ids: [tool.id], value: mode });
}

const noun = $derived(section === 'cli' ? 'CLI tools' : section === 'mcp' ? 'MCP servers' : section === 'hooks' ? 'hooks' : section === 'agents' ? 'personas' : section);
const shown = $derived(section === 'cli' ? toolsKept().length : kept.reduce((sum, entry) => sum + entry.rows.length + entry.cli.length, 0));
</script>

<Card as="section" class="scope-caps" icon={SECTIONS.find((entry) => entry.id === section)?.icon} title={SECTIONS.find((entry) => entry.id === section)?.label} aria-label={`${noun[0]!.toUpperCase()}${noun.slice(1)} of ${scope?.label ?? 'this workspace'}`}>
  {#snippet actions()}
    <SearchField bind:value={query} {noun} />
    <span class="grow"></span>
    {#if caps && overridesOf(section).length > 0}
      <Switch bind:checked={changedOnly} label="Only what this workspace changes" text={`Only the ${overridesOf(section).length} changed here`} />
    {/if}
    {#if caps && overrideCount > 0}
      <MenuButton label="Reset this workspace's changes" busy={!!resetting || store.scopeCapabilitiesBusy}>
        <MenuItem action="undo" disabled={overridesOf(section).length === 0} onclick={() => void resetSection(section)}>Reset {noun} ({overridesOf(section).length})</MenuItem>
        <MenuItem action="undo" onclick={() => void store.resetScopeCapabilities(scopeId)}>Reset everything changed here ({overrideCount})</MenuItem>
      </MenuButton>
    {/if}
  {/snippet}
  <p class="ws-faint small caps-foot">Each row follows the settings of every workspace until you switch it here.</p>
  {#if section === 'skills'}<HowItWorks id="persistent-skills-workspace">{PERSISTENT_HELP}</HowItWorks>{/if}

  {#if !caps}
    <Loading what="this workspace's settings" />
  {:else if section === 'cli'}
    <div class="rg">
      {#each toolsKept() as tool (tool.id)}
        <ResourceItem name={tool.name} changed={!!tool.overrideMode} desc={`Capabilities: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`} title={`Capabilities: ${modeWord(tool.inheritedMode)} by default${identityNote(tool)}`}>
          {#snippet badges()}
            {#if !tool.installed}<span class="ri-badge warn">not installed</span>{/if}
            {#if tool.overrideMode}<span class="ri-badge edited" title={`Every workspace: ${modeWord(tool.inheritedMode)})`}>changed here</span>{/if}
          {/snippet}
          {#snippet actions()}
            <span class="caps-slot">
              {#if tool.overrideMode}
                <IconButton action="undo" size="sm" label={`Follow every workspace again (${modeWord(tool.inheritedMode)})`} onclick={() => void setMode(tool, null)} />
              {/if}
            </span>
            <Segmented size="sm" label={`${tool.name} access in this workspace`} data-testid={`cap-cli-${tool.id}`} value={tool.mode} onchange={(mode) => void setMode(tool, mode)}
              options={MODES.map((item) => ({ value: item.id, label: item.label, title: `${item.hint}${tool.defaultMode === item.id ? ' (the default)' : ''}. Applies to this workspace's sessions at their next command.` }))} />
          {/snippet}
        </ResourceItem>
      {/each}
    </div>
    {#if filtering && shown === 0}<EmptyState line>{changedOnly && !query.trim() ? 'This workspace changes no CLI tool.' : `No CLI tool matches “${query.trim()}”.`}</EmptyState>{/if}
    <p class="ws-faint small caps-foot" title="A mode is enforced on every command a session here runs, whatever its approvals. Installing a tool and the account it uses are app-wide: Settings → CLI tools.">A mode (• marks the default) is enforced on every command, whatever the approvals. Installing and accounts are app-wide: Settings → CLI tools.</p>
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
          <ResourceItem name={row.name} desc={row.detail ?? ''} mono title={row.detail ?? undefined} off={!on} changed={here || !!row.persistentOverride}>
            {#snippet badges()}
              {#if here || row.persistentOverride}<span class="ri-badge edited" title={here ? 'The Copilot CLI has it on' : `Every workspace: ${row.persistentInherited ? 'persistent' : 'not persistent'}`}>changed here</span>{:else if !row.enabled}<span class="ri-badge warn" title="Off in the Copilot CLI, for every workspace">off app-wide</span>{/if}
            {/snippet}
            {#snippet actions()}
              <span class="caps-slot">
                {#if here || row.persistentOverride}<IconButton action="undo" size="sm" label="Follow the Copilot CLI and every workspace again" onclick={() => void resetCliRow(row, here)} />{/if}
              </span>
              {#if section === 'skills' && row.persistable}
                <IconButton bare icon="pin" label={persistentTip(row.name, !!row.persistent, 'here')} active={row.persistent} pressed={!!row.persistent}
                  data-testid={`cap-persistent-${row.name}`} onclick={() => void setCliPersistent(row, !row.persistent)} />
              {/if}
              <Switch checked={on} label={`${row.name} in this workspace`} data-testid={`cap-cli-${section}-${row.name}`} disabled={!row.enabled}
                title={!row.enabled ? 'Off in the Copilot CLI: switch it on for every workspace first' : on ? 'On: sessions here can use it' : section === 'mcp' ? 'Off: its tools are refused in this workspace' : 'Off: sessions here are told not to use it'}
                onchange={(next) => void setCliRow(row.name, next ? null : 'off')} />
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
      <p class="ws-faint small caps-foot">{section === 'hooks' ? 'Hooks start off. Turn one on here or follow the app-wide settings. Changes apply at the next trigger in this workspace.' : 'New sessions only: a session that is already open keeps what it started with.'}</p>
    {/if}
    {#if empty && cliLoading}
      <Loading what="the Copilot CLI's list" />
    {:else if empty && filtering}
      <EmptyState line>{changedOnly && !query.trim() ? `This workspace changes no ${noun}.` : `No ${noun === 'skills' || noun === 'personas' || noun === 'hooks' ? noun.slice(0, -1) : 'MCP server'} matches “${query.trim()}”${changedOnly ? ' among the changed ones' : ''}.`}</EmptyState>
    {:else if empty}
      <EmptyState title={`No ${noun} here`} />
    {/if}
  {/if}
</Card>

{#snippet capRow(row: ScopeCapabilityRow)}
  <ResourceItem name={row.label ?? row.id} desc={row.description ?? ''} off={row.effective === 'off'} changed={changesHere(row)}
    title={[row.description, fixed(row) ? 'The Copilot CLI\'s own list: its switch is app-wide.' : ''].filter(Boolean).join('\n') || undefined}>
    {#snippet badges()}
      {#if changesHere(row)}<span class="ri-badge edited" title={changedWhat(row)}>changed here</span>{/if}
      {#if row.kind === 'mcp' && row.trusted === false && row.effective === 'off'}<span class="ri-badge warn" title="Turning it on trusts it: howlness will run its program for this workspace's sessions.">trusts on enable</span>{/if}
      {#if row.kind === 'skill' && row.origin === 'builtin' && row.effective === 'off'}<span class="ri-badge" title="A stage session that names this skill in this workspace will not get it.">stages skip it</span>{/if}
    {/snippet}
    {#snippet actions()}
      <span data-testid={`cap-${row.kind}-${row.id}`} class="caps-act">
        <span class="caps-slot">
          {#if changesHere(row)}
            <IconButton action="undo" size="sm" label={`Follow every workspace again (${[row.override ? row.inherited : '', row.persistentOverride ? (row.persistentInherited ? 'persistent' : 'not persistent') : ''].filter(Boolean).join(', ')})`} onclick={() => void resetRow(row)} />
          {/if}
        </span>
        {#if row.kind === 'skill'}
          <IconButton bare icon="pin" label={persistentTip(row.label ?? row.id, !!row.persistent, 'here')} active={row.persistent} pressed={!!row.persistent}
            disabled={fixed(row)} data-testid={`cap-persistent-${row.id}`} onclick={() => void setPersistent(row, !row.persistent)} />
        {/if}
        {#if row.kind === 'hook'}
          <IconButton action="edit" size="sm" label="Edit the hook in Settings" onclick={() => store.openSettings('app', 'hooks', row.id)} />
        {:else}
          <ResourceActions resource={{ kind: row.kind, name: row.id, cwd: scope?.path ?? '', scopeId }} folder={!(row.kind === 'agent' && row.origin === 'builtin')} />
        {/if}
        <Switch checked={row.effective === 'on'} label={`${row.label ?? row.id} in this workspace`} disabled={fixed(row)}
          title={row.kind === 'hook' ? (row.effective === 'on' ? 'On: it runs for sessions in this workspace' : 'Off: it never runs in this workspace') : row.effective === 'on' ? 'On: sessions in this workspace can use it' : 'Off: sessions in this workspace do not get it'}
          onchange={(next) => void setRow(row, next ? 'on' : 'off')} />
      </span>
    {/snippet}
  </ResourceItem>
{/snippet}

<style>
  .caps-section-head { display: flex; align-items: center; gap: 8px; margin: 12px 0 2px; padding-top: 8px; border-top: 1px solid var(--border); color: var(--info); }
  .caps-section-name { font-weight: 700; font-size: var(--type-control); }
  .caps-act { display: inline-flex; align-items: center; gap: 3px; }
  /* The reset action lives in this slot and nowhere else: empty on an inherited row, one icon on an overridden one. */
  .caps-slot { display: inline-flex; align-items: center; justify-content: center; width: 26px; min-width: 26px; flex: none; }
  .caps-foot { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
