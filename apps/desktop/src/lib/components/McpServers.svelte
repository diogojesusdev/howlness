<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import SearchField from '../ui/SearchField.svelte';
import MenuButton from '../ui/MenuButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Switch from '../ui/Switch.svelte';
import { confirmAction } from '../ui/confirm.svelte';
import Input from '../ui/Input.svelte';
import Field from '../ui/Field.svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Card from '../ui/Card.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { BulkInstallResult, BulkOutcome, CopilotCliResource, CopilotImportKind, McpExposure, McpPresetInfo, McpServerConfig, McpServerInfo, McpTestResult } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import GroupBar from './GroupBar.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import ImportReview from './ImportReview.svelte';
import Spinner from './Spinner.svelte';
import CopilotImport from './CopilotImport.svelte';
import IconButton from '../ui/IconButton.svelte';
import ResourceItem from './ResourceItem.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import { activeTab, matches } from '../resourceFilter';
import { sourceOf, sourceTabs, type SourceTab } from '../resourceSources';
import { loadSubtab, saveSubtab } from '../subtab-store';

let {
  servers,
  cliRows = null,
  errors = [],
  cwd = '',
  copilotImport = true,
  onChanged,
}: {
  servers: McpServerInfo[];
  /** On the Copilot backend, the CLI's own list: rows howlness does not list itself (plugin, built-in) are added. */
  cliRows?: CopilotCliResource[] | null;
  errors?: string[];
  cwd?: string;
  /** Show "Import from Copilot" (off on the Copilot backend, which uses its servers in place). */
  copilotImport?: boolean;
  onChanged: () => void | Promise<void>;
} = $props();

type ToolsMode = 'all' | 'only' | 'none';

let query = $state('');
// A howlness:settings link names the server it is about: show just that one, once.
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'app' || focus.section !== 'mcp') return;
  query = focus.name ?? '';
  store.settingsFocus = null;
});
const filtering = $derived(query.trim() !== '');

/** A server howlness lists (editable), or a Copilot CLI row it does not (switch only). */
type Row =
  | { kind: 'server'; key: string; server: McpServerInfo; origin: string; howlness: boolean; group?: string }
  | { kind: 'cli'; key: string; row: CopilotCliResource; origin: string; group: string };
const rows = $derived<Row[]>([
  ...servers.filter((server) => !(server.origin === 'plugin' && (cliRows ?? []).some((row) => row.name === server.name)))
    .map((server): Row => ({ kind: 'server', key: `s:${server.name}`, server, origin: server.origin, group: server.plugin ? `Plugin · ${server.plugin}` : undefined, howlness: Boolean(server.preset) })),
  ...(cliRows ?? []).filter((row) => !servers.some((server) => server.name === row.name && server.origin !== 'plugin'))
    .map((row): Row => ({ kind: 'cli', key: `c:${row.group}:${row.name}`, row, origin: 'copilot', group: row.group })),
]);
const rowMatches = (row: Row): boolean => row.kind === 'server'
  ? matches(query, row.server.name, row.server.summary, row.server.transport, row.server.source)
  : matches(query, row.row.name, row.row.group, row.row.detail);
const visible = $derived(filtering ? rows.filter(rowMatches) : rows);
/** Presets not installed yet: installed ones are listed as their server. */
const presetsLeft = $derived(store.mcpPresets.filter((preset) => !servers.some((server) => server.preset === preset.id)));
const visiblePresets = $derived(filtering ? presetsLeft.filter((preset) => matches(query, preset.name, preset.id, preset.description)) : presetsLeft);
const notes: Record<string, string> = {
  howlness: 'Installed from howlness presets into your howlness data folder. Edit one and Revert to original brings back the preset entry.',
  user: 'Stored in ~/.howlness/customize/mcp.json and shared by every folder.',
  project: 'Read from .mcp.json, .github/mcp.json or .pi/mcp.json. Enable one to trust and run it; keep secrets in ${VAR} references.',
  'copilot:personal': 'Read in place from mcp-config.json in your Copilot folder. Edits change that file; Revert to original puts the entry back.',
};
const pluginNote = cliRows
  ? 'Listed by the Copilot CLI from an installed plugin: switch it here; its definition is read only.'
  : 'Read from an installed Copilot plugin. Switch it here; its definition stays with the plugin.';
const noteOf = (id: string): string => notes[id] ?? (id.startsWith('copilot:Plugin') ? pluginNote : cliRows ? 'Listed by the Copilot CLI: switch it here; its definition is read only.' : '');
const subtabs = $derived.by(() => {
  const tabs: Array<SourceTab & { count: number }> = sourceTabs(rows, visible);
  if (presetsLeft.length) {
    const own = tabs.find((tab) => tab.id === 'howlness');
    if (own) own.count += visiblePresets.length;
    else tabs.unshift({ id: 'howlness', label: 'Howlness', rank: 0, count: visiblePresets.length });
  }
  return tabs;
});
const total = $derived(rows.length + presetsLeft.length);
const shown = $derived(visible.length + visiblePresets.length);

let editing = $state<McpServerInfo | null>(null);
let creating = $state(false);
let name = $state('');
let target = $state<'user' | 'project'>('user');
let transport = $state<'stdio' | 'http'>('stdio');
let command = $state('');
let workdir = $state('');
let argsText = $state('');
let envText = $state('');
let url = $state('');
let headersText = $state('');
let toolsMode = $state<ToolsMode>('all');
let toolsText = $state('');
let exposure = $state<McpExposure>('direct');
let timeout = $state(60);
let enabled = $state(true);
let description = $state('');
let busy = $state(false);
let testing = $state(false);
let testResult = $state<McpTestResult | null>(null);
let importOpen = $state(false);
let importJson = $state('');
let importTarget = $state<'user' | 'project'>('user');
let importing = $state(false);
let importFiles = $state<Array<{ name: string; text: string }>>([]);
let importOverwrite = $state(false);
let importOutcomes = $state<BulkOutcome[]>([]);
let importPreview = $state(true);
let importFileInput = $state<HTMLInputElement | null>(null);
let installingPreset = $state('');
let cliWorking = $state<string | null>(null);
let chosen = $state(loadSubtab('mcp'));
const activeId = $derived(activeTab(subtabs, chosen, filtering));
const activeRows = $derived(visible.filter((row) => sourceOf(row).id === activeId));
const activeLabel = $derived(subtabs.find((tab) => tab.id === activeId)?.label ?? '');
function pick(id: string): void { chosen = id; saveSubtab('mcp', id); }

const isOn = (row: Row): boolean => row.kind === 'server' ? row.server.enabled : row.row.enabled;

/** Switch the open tab's rows: the CLI's in Copilot, the rest by origin. */
async function setAll(list: Row[], disabled: boolean): Promise<number | null> {
  const pending = list.filter((row) => isOn(row) === disabled);
  let changed = 0;
  const cli = pending.flatMap((row) => row.kind === 'cli' ? [row.row.name] : []);
  if (cli.length) changed += (await store.toggleCopilotCli('mcp', cli, !disabled))?.changed.length ?? 0;
  const own = pending.flatMap((row) => row.kind === 'server' ? [row.server] : []);
  for (const origin of new Set(own.map((server) => server.origin))) {
    const ids = own.filter((server) => server.origin === origin).map((server) => server.name);
    changed += (await store.toggleResources({ kind: 'mcp', ids, origin, disabled }))?.changed.length ?? 0;
  }
  return changed;
}

async function toggleCli(row: CopilotCliResource): Promise<void> {
  if (!row.enabled && !(await confirmAction({ title: `Turn on ${row.name} in the Copilot CLI?`, body: 'It starts the program its entry names.', action: 'Turn on', icon: 'plug' }))) return;
  cliWorking = row.name;
  try {
    await store.toggleCopilotCli('mcp', [row.name], !row.enabled);
  } finally {
    cliWorking = null;
  }
}

/** Back to the original entry (the preset's, or Copilot's before howlness changed it), or forward to the edit it replaced. */
async function switchVersion(action: 'revert' | 'restore'): Promise<void> {
  const server = editing;
  if (!server) return;
  busy = true;
  try {
    await api.post(`/api/mcp/${encodeURIComponent(server.name)}/${action}`, { cwd });
    store.toast('info', action === 'revert' ? 'Original restored. Restore my edit brings your version back.' : 'Your edit is back');
    await onChanged();
    const fresh = servers.find((entry) => entry.name === server.name);
    reset();
    if (fresh) edit(fresh);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

async function installPreset(preset: McpPresetInfo): Promise<void> {
  installingPreset = preset.id;
  try {
    const result = await store.installMcpPreset(preset.id);
    store.toast('info', `${result.preset.name} MCP server installed and configured`);
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    installingPreset = '';
  }
}

function lines(value: string): string[] {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function parseMap(value: string, separator: '=' | ':'): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of lines(value)) {
    const index = line.indexOf(separator);
    if (index <= 0) continue;
    out[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return out;
}

function mapText(value: Record<string, string> | undefined, separator: '=' | ':'): string {
  return Object.entries(value ?? {}).map(([key, entry]) => `${key}${separator === '=' ? '=' : ': '}${entry}`).join('\n');
}

function reset(): void {
  editing = null;
  creating = false;
  name = '';
  target = 'user';
  transport = 'stdio';
  command = '';
  workdir = '';
  argsText = '';
  envText = '';
  url = '';
  headersText = '';
  toolsMode = 'all';
  toolsText = '';
  exposure = 'direct';
  timeout = 60;
  enabled = true;
  description = '';
  testResult = null;
}

function startNew(): void {
  reset();
  creating = true;
  name = '';
  target = 'user';
}

function startImport(): void {
  importOpen = true;
  importJson = '';
  importTarget = 'user';
  importFiles = [];
  importOutcomes = [];
  importOverwrite = false;
  importPreview = true;
}

function edit(server: McpServerInfo): void {
  if (editing?.name === server.name) { reset(); return; }
  editing = server;
  creating = false;
  name = server.name;
  // A Copilot entry is edited in its own file (the engine finds it by name).
  target = server.origin === 'project' ? 'project' : 'user';
  transport = server.transport;
  command = server.config.command ?? '';
  workdir = server.config.cwd ?? '';
  argsText = (server.config.args ?? []).join('\n');
  envText = mapText(server.config.env, '=');
  url = server.config.url ?? '';
  headersText = mapText(server.config.headers, ':');
  const tools = server.config.tools ?? ['*'];
  toolsMode = tools.includes('*') ? 'all' : tools.length === 0 ? 'none' : 'only';
  toolsText = tools.filter((tool) => tool !== '*').join(', ');
  exposure = server.exposure;
  timeout = server.config.timeout ?? 60;
  enabled = server.config.enabled !== false;
  description = server.config.description ?? '';
  testResult = null;
}

function formConfig(): McpServerConfig {
  const tools = toolsMode === 'all' ? ['*'] : toolsMode === 'none' ? [] : toolsText.split(',').map((tool) => tool.trim()).filter(Boolean);
  const config: McpServerConfig = {
    ...(editing?.config ?? {}),
    type: transport === 'stdio' ? 'local' : 'http',
    tools,
    enabled,
    description: description.trim() || undefined,
    timeout: Number(timeout) > 0 ? Number(timeout) : 60,
    exposure: toolsMode === 'only' || toolsMode === 'none' ? 'hidden' : exposure,
  };
  if (transport === 'stdio') {
    config.command = command.trim();
    config.args = lines(argsText);
    config.cwd = workdir.trim() || undefined;
    const env = parseMap(envText, '=');
    config.env = Object.keys(env).length ? env : undefined;
    delete config.url;
    delete config.headers;
  } else {
    config.url = url.trim();
    const headers = parseMap(headersText, ':');
    config.headers = Object.keys(headers).length ? headers : undefined;
    delete config.command;
    delete config.args;
    delete config.env;
    delete config.cwd;
  }
  delete config.toolExposure;
  return config;
}

async function save(): Promise<void> {
  if (!name.trim()) {
    store.toast('error', 'Give the server a name.');
    return;
  }
  busy = true;
  try {
    const body = { config: formConfig(), target: editing ? (editing.origin === 'copilot' ? 'user' : editing.origin) : target, cwd };
    if (editing) await api.put(`/api/mcp/${encodeURIComponent(editing.name)}`, body);
    else await api.post('/api/mcp', { ...body, name: name.trim() });
    store.toast('info', `MCP server ${editing ? 'saved' : 'added'}`);
    reset();
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

async function toggle(server: McpServerInfo): Promise<void> {
  try {
    await api.post(`/api/mcp/${encodeURIComponent(server.name)}/toggle`, { cwd, enabled: !server.enabled });
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function trust(server: McpServerInfo): Promise<void> {
  try {
    await api.post(`/api/mcp/${encodeURIComponent(server.name)}/trust`, { cwd });
    store.toast('info', server.origin === 'plugin' ? `${server.name} is trusted` : `${server.name} is trusted in the current session workspace`);
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function remove(): Promise<void> {
  if (!editing) return;
  if (!(await confirmAction({ title: `Delete the MCP server “${editing.name}”?`, body: 'Its entry is removed. This cannot be undone.', action: 'Delete server', tone: 'danger' }))) return;
  busy = true;
  try {
    await api.del(`/api/mcp/${encodeURIComponent(editing.name)}?cwd=${encodeURIComponent(cwd)}`);
    store.toast('info', 'MCP server deleted');
    reset();
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

async function test(): Promise<void> {
  if (!editing) return;
  testing = true;
  testResult = null;
  try {
    testResult = await api.post<McpTestResult>(`/api/mcp/${encodeURIComponent(editing.name)}/test`, { cwd });
  } catch (error) {
    testResult = { ok: false, tools: [], error: error instanceof Error ? error.message : String(error) };
  } finally {
    testing = false;
  }
}

/** Everything to import: the pasted text and every loaded file. */
function importDocuments(): string[] {
  return [importJson, ...importFiles.map((file) => file.text)].filter((text) => text.trim().length > 0);
}

async function loadImportFiles(event: Event): Promise<void> {
  const input = event.currentTarget as HTMLInputElement;
  const picked = Array.from(input.files ?? []);
  input.value = '';
  const loaded = await Promise.all(picked.map(async (file) => ({ name: file.name, text: await file.text() })));
  importFiles = [...importFiles.filter((old) => !loaded.some((file) => file.name === old.name)), ...loaded];
  await checkImport();
}

async function checkImport(): Promise<void> {
  const jsons = importDocuments();
  if (jsons.length === 0) {
    importOutcomes = [];
    return;
  }
  try {
    const result = await api.post<{ outcomes: BulkOutcome[] }>('/api/mcp/import', {
      jsons, target: importTarget, cwd, overwrite: importOverwrite, dryRun: true,
    });
    importOutcomes = result.outcomes;
    importPreview = true;
  } catch (error) {
    importOutcomes = [];
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function runImport(): Promise<void> {
  const jsons = importDocuments();
  if (jsons.length === 0) return;
  importing = true;
  try {
    const result = await api.post<{ outcomes: BulkOutcome[] }>('/api/mcp/import', {
      jsons, target: importTarget, cwd, overwrite: importOverwrite,
    });
    importOutcomes = result.outcomes;
    importPreview = false;
    const done = result.outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length;
    const failed = result.outcomes.length - done;
    store.toast(failed ? 'error' : 'info', `Imported ${done} MCP server${done === 1 ? '' : 's'}${failed ? `, ${failed} not imported` : ''}`);
    if (failed === 0) {
      importOpen = false;
      importJson = '';
      importFiles = [];
    }
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    importing = false;
  }
}

async function removeServer(server: McpServerInfo): Promise<void> {
  const where = server.origin === 'copilot' ? 'the Copilot file (the CLI loses it too)' : server.origin === 'project' ? 'the current session workspace' : 'your library';
  if (!(await confirmAction({ title: `Delete the MCP server “${server.name}”?`, body: `It is removed from ${where}. This cannot be undone.`, action: 'Delete server', tone: 'danger' }))) return;
  try {
    await api.del(`/api/mcp/${encodeURIComponent(server.name)}?cwd=${encodeURIComponent(cwd)}`);
    store.toast('info', 'MCP server deleted');
    if (editing?.name === server.name) reset();
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
</script>

{#snippet editor()}
{#if creating || editing}
  <div class="mcp-editor">
    <header class="mcp-editor-head">
      <span><Icon name="plug" size={13} /> {editing ? editing.name : 'New MCP server'}</span>
      {#if editing}<span class="ws-faint small">{editing.source}</span>{/if}
      {#if editing?.origin === 'copilot'}<span class="ws-faint small">Saving changes the entry in Copilot's mcp-config.json; Revert to original puts it back.</span>{/if}
    </header>

    <div class="mcp-grid">
      <Field label="Name">
        <Input bind:value={name} disabled={Boolean(editing)} placeholder="playwright" spellcheck="false" />
      </Field>
      {#if !editing}
        <Field label="Where">
          <Select options={[{ value: 'user', label: 'Your library' }, { value: 'project', label: 'Current Session Workspace' }]} value={target} onchange={(next) => { target = next as typeof target; }} />
        </Field>
      {/if}
      <Field label="Transport">
        <Select options={[{ value: 'stdio', label: 'STDIO (local process)' }, { value: 'http', label: 'HTTP (remote)' }]} value={transport} onchange={(next) => { transport = next as typeof transport; }} />
      </Field>
      <Field label="Timeout (seconds)">
        <Input type="number" min={1} max={600} bind:value={timeout} />
      </Field>
    </div>

    {#if transport === 'stdio'}
      <div class="mcp-grid">
        <Field label="Command">
          <Input bind:value={command} placeholder="npx" spellcheck="false" />
        </Field>
        <Field label="Arguments (one per line)">
          <Textarea bind:value={argsText} placeholder="-y&#10;@playwright/mcp@latest" spellcheck="false" rows={3} />
        </Field>
        <Field label="Working directory (optional)">
          <Input bind:value={workdir} placeholder="." spellcheck="false" />
        </Field>
      </div>
      <Field>
{#snippet caption()}Environment (KEY=VALUE, one per line; <code>{'${VAR}'}</code> is expanded){/snippet}
        <Textarea bind:value={envText} placeholder={'GITHUB_TOKEN=${GITHUB_TOKEN}'} spellcheck="false" rows={3} />
      </Field>
    {:else}
      <div class="mcp-grid">
        <Field label="URL">
          <Input bind:value={url} placeholder="https://api.githubcopilot.com/mcp/" spellcheck="false" />
        </Field>
        <Field label="Headers (Name: value, one per line)">
          <Textarea bind:value={headersText} placeholder={'Authorization: Bearer ${GITHUB_TOKEN}'} spellcheck="false" rows={3} />
        </Field>
      </div>
    {/if}

    <div class="mcp-grid">
      <Field label="Tools">
        <Select options={[{ value: 'all', label: 'All tools' }, { value: 'only', label: 'Only listed tools' }, { value: 'none', label: 'None (disabled)' }]} value={toolsMode} onchange={(next) => { toolsMode = next as typeof toolsMode; }} />
      </Field>
      {#if toolsMode === 'only'}
        <Field label="Tool names (comma separated)">
          <Input bind:value={toolsText} placeholder="search_code, get_file" spellcheck="false" />
        </Field>
      {:else if toolsMode === 'all'}
        <Field label="Exposure">
          <Select options={[{ value: 'direct', label: 'Direct — tools declared to the model' }, { value: 'deferred', label: 'Searchable — loaded by tool_search' }, { value: 'codemode', label: 'Script only — through codemode' }, { value: 'hidden', label: 'Hidden' }]} value={exposure} onchange={(next) => { exposure = next as typeof exposure; }} />
        </Field>
      {:else}
        <div class="hl-field"><span>Exposure</span><small class="ws-faint">Hidden — no tools are exposed</small></div>
      {/if}
      <Field label="Description">
        <Input bind:value={description} placeholder="What this server offers" />
      </Field>
      <Switch class="mcp-check" bind:checked={enabled} label="Server on" text="On" />
    </div>

    <div class="mcp-editor-actions">
      {#if editing}
        <Button class={` ${testing ? 'is-busy' : ''}`} disabled={busy || testing} onclick={test} title="Connect using the saved configuration">
          {#if testing}<Spinner size={12} />{:else}<Icon name="flask" size={13} />{/if}
          {testing ? 'Connecting…' : 'Test connection'}
        </Button>
        {#if editing.edit?.edited}
          <Button disabled={busy || testing} onclick={() => switchVersion('revert')} title="Your edit is kept: Restore my edit brings it back until you save again.">
            <Icon name="undo" size={12} /> Revert to original
          </Button>
        {/if}
        {#if editing.edit?.canRestore}
          <Button disabled={busy || testing} onclick={() => switchVersion('restore')} title="Put back the edit Revert to original replaced.">
            <Icon name="redo" size={12} /> Restore my edit
          </Button>
        {/if}
        <Button variant="danger" quiet disabled={busy || testing} onclick={remove}>
          <Icon name="trash" size={12} /> Delete
        </Button>
      {/if}
      <span class="grow"></span>
      <Button disabled={busy || testing} onclick={reset}>Cancel</Button>
      <Button variant="primary" class={` ${busy ? 'is-busy' : ''}`} disabled={busy || testing} onclick={save}>
        {#if busy}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
        {editing ? 'Save changes' : 'Add server'}
      </Button>
    </div>

    {#if testResult}
      <div class="mcp-test" class:ok={testResult.ok}>
        {#if testResult.ok}
          <div><Icon name="check" size={12} /> Connected{testResult.server ? ` to ${testResult.server.name} ${testResult.server.version}` : ''} · {testResult.tools.length} tool{testResult.tools.length === 1 ? '' : 's'}</div>
          {#if testResult.tools.length}
            <div class="hl-chips">
              {#each testResult.tools as tool (tool.name)}<Chip title={tool.description}>{tool.name}</Chip>{/each}
            </div>
          {/if}
        {:else}
          <div><Icon name="circle-x" size={12} /> {testResult.error}</div>
        {/if}
      </div>
    {/if}
  </div>
{/if}
{/snippet}

<Card as="section" class="mcp" aria-label="MCP servers" icon="plug" title="MCP servers">
  {#snippet actions()}
    <SearchField bind:value={query} noun="MCP servers" {shown} {total} />
    <span class="grow"></span>
    <IconButton quiet action="refresh" label="Refresh the MCP servers" disabled={busy || testing} onclick={() => onChanged()} />
    <MenuButton size="md" variant="primary" icon="plus" text="Add" label="Add an MCP server" disabled={busy || testing}>
      <MenuItem onclick={startNew}><Icon name="plug" size={14} />New server</MenuItem>
      <MenuItem action="download" onclick={startImport}>Import JSON…</MenuItem>
      {#if copilotImport}<CopilotImport kind="mcp" noun="MCP server" onChanged={() => onChanged()} />{/if}
    </MenuButton>
  {/snippet}
  <p class="ws-faint small mcp-blurb" title="Tools from local (stdio) or remote (HTTP) Model Context Protocol servers, in the same mcpServers format as GitHub Copilot. Tools appear as mcp__server__tool and go through the approval gate; changes apply to new sessions.">
    Tools from local (stdio) or remote (HTTP) MCP servers, in the <code>mcpServers</code> format of GitHub Copilot. They go through the approval gate; changes apply to new sessions.
  </p>

  {#if errors.length}
    <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> {errors.join(' · ')}</div>
  {/if}

  <ResourceTabs tabs={subtabs} active={activeId} {filtering} label="MCP server source" onpick={pick} />

  {#if activeId && activeRows.length > 0}
    <GroupBar
      kind="mcp"
      origin={activeRows.find((row) => row.kind === 'server')?.origin as McpServerInfo['origin'] ?? 'copilot'}
      label={activeLabel}
      note={noteOf(activeId)}
      total={activeRows.length}
      off={activeRows.filter((row) => !isOn(row)).length}
      filtered={filtering}
      onSetAll={(disabled) => setAll(activeRows, disabled)}
      confirmEnable={activeId === 'user' || activeId === 'howlness' ? '' : `Switch on every ${activeLabel} MCP server? Each one starts the program its entry names, and counts as trusted.`} />
  {/if}
  <div class="rg">
    {#each activeRows as entry (entry.key)}
      {#if entry.kind === 'server'}
        {@const server = entry.server}
        <ResourceItem name={server.name} desc={server.summary} mono selected={editing?.name === server.name} off={server.disabled}
          title={`${server.summary}\n${server.tools.includes('*') ? 'all tools' : server.tools.length ? `${server.tools.length} tool${server.tools.length === 1 ? '' : 's'}` : 'no tools'} · ${server.exposure}`}
          onopen={server.origin === 'plugin' ? undefined : () => edit(server)}>
          {#snippet badges()}
            <span class="ri-badge">{server.transport === 'stdio' ? 'stdio' : 'http'}</span>
            {#if server.edit?.edited}<span class="ri-badge edited" title="Changed from its original. Open it to revert.">edited</span>{/if}
            {#if server.origin !== 'user' && !server.trusted}<span class="ri-badge warn">not trusted</span>{/if}
            {#if server.disabled && server.origin !== 'user' && !server.trusted}<span class="ri-badge warn">off</span>{/if}
            {#if server.origin === 'plugin' && server.definedOff}<span class="ri-badge">ships off</span>{/if}
            {#if server.onRequest}<span class="ri-badge" title="Attached only to sessions whose preset or OpenSpec stage lists it">on request</span>{/if}
          {/snippet}
          {#snippet actions()}
            {#if server.origin !== 'plugin'}
              <ResourceActions resource={{ kind: 'mcp', name: server.name, cwd }}>
              {#if server.preset}
                {@const preset = store.mcpPresets.find((entry) => entry.id === server.preset)}
                {#if preset}
                  <MenuItem action="undo" title={preset.unavailable ?? undefined} disabled={Boolean(preset.unavailable) || Boolean(installingPreset)} onclick={() => installPreset(preset)}>Reset to the preset</MenuItem>
                {/if}
              {/if}
                <MenuItem action="delete" onclick={() => removeServer(server)}>Delete…</MenuItem>
              </ResourceActions>
            {/if}
            {#if server.origin !== 'user' && !server.trusted}
              <Button size="sm" icon="shield-check" title={server.origin === 'copilot' ? 'Trust this Copilot configuration' : server.origin === 'plugin' ? 'Trust this plugin configuration' : 'Trust this configuration in the current session workspace'} onclick={() => trust(server)}>Trust</Button>
            {:else}
              <Switch checked={server.enabled} label={server.name} title={server.enabled ? 'On: sessions can use it' : 'Off: it is not started'} onchange={() => toggle(server)} />
            {/if}
          {/snippet}
        </ResourceItem>
        {#if editing?.name === server.name}<div class="rs-span">{@render editor()}</div>{/if}
      {:else}
        {@const row = entry.row}
        <ResourceItem name={row.name} desc={row.detail ?? ''} mono title={row.detail ?? undefined} off={!row.enabled}>
          {#snippet badges()}{#if row.definedOff}<span class="ri-badge" title={row.definedOff}>{row.enabled ? 'howlness sessions only' : 'ships off'}</span>{/if}{/snippet}
          {#snippet actions()}
            <Switch checked={row.enabled} label={row.name} busy={cliWorking === row.name} disabled={cliWorking !== null} title={row.enabled ? 'On in Copilot' : 'Off in Copilot'} onchange={() => toggleCli(row)} />
          {/snippet}
        </ResourceItem>
      {/if}
    {/each}
    {#if activeId === 'howlness'}
      {#each visiblePresets as preset (preset.id)}
        <ResourceItem name={preset.name} desc={preset.unavailable ?? preset.description} title={`Attached only to sessions whose preset or OpenSpec stage lists ${preset.id}${preset.disabledTools.length ? `. Disabled tools: ${preset.disabledTools.join(', ')}` : ''}`}>
          {#snippet badges()}
            {#if preset.unavailable}<span class="ri-badge warn">needs setup</span>{/if}
          {/snippet}
          {#snippet actions()}
            {#if preset.id === 'jira' && preset.unavailable && !store.app?.settings.jiraBaseUrl}
              <Button size="sm" icon="settings" onclick={() => store.openSettingsTab('jira')}>Set the Jira address</Button>
            {:else}
              <Button size="sm" icon="plus" busy={installingPreset === preset.id} disabled={Boolean(preset.unavailable) || Boolean(installingPreset)} title={`Adds ${preset.name} ${preset.version} to your servers`} onclick={() => installPreset(preset)}>Add</Button>
            {/if}
          {/snippet}
        </ResourceItem>
      {/each}
    {/if}
  </div>
  {#if filtering && activeRows.length === 0 && (activeId !== 'howlness' || visiblePresets.length === 0)}<EmptyState line>Nothing here matches &ldquo;{query.trim()}&rdquo;.</EmptyState>{/if}
  {#if total === 0}
    <EmptyState icon="plug" title="No MCP servers yet">Add one, import a GitHub <code>mcpServers</code> block, or drop a <code>.mcp.json</code> in the folder.</EmptyState>
  {:else if filtering && shown === 0}
    <EmptyState line>No MCP server matches &ldquo;{query.trim()}&rdquo;.</EmptyState>
  {/if}

  {#if creating}{@render editor()}{/if}

  {#if importOpen}
    <div class="mcp-editor">
      <header class="mcp-editor-head"><span><Icon name="file-code" size={13} /> Import MCP JSON</span></header>
      <Field>
{#snippet caption()}Paste one or more GitHub <code>mcpServers</code> blocks, a bare server map, or one server with a <code>name</code>{/snippet}
        <Textarea bind:value={importJson} rows={8} spellcheck="false" onchange={checkImport} placeholder={`{
  "mcpServers": {
    "playwright": { "type": "local", "command": "npx", "args": ["@playwright/mcp@latest"], "tools": ["*"] },
    "docs": { "type": "http", "url": "https://example.com/mcp" }
  }
}`} />
      </Field>
      <div class="mcp-editor-actions">
        <Button disabled={importing} onclick={() => importFileInput?.click()}>
          <Icon name="upload" size={12} /> Load .json files
        </Button>
        <input bind:this={importFileInput} type="file" multiple hidden accept=".json,application/json" onchange={loadImportFiles} />
        {#each importFiles as file (file.name)}
          <span class="origin-badge">{file.name}
            <IconButton bare size="sm" icon="x" label={`Remove ${file.name}`} onclick={() => { importFiles = importFiles.filter((entry) => entry.name !== file.name); void checkImport(); }} />
          </span>
        {/each}
      </div>
      {#if importOutcomes.length > 0}
        <ImportReview outcomes={importOutcomes} dryRun={importPreview} />
      {/if}
      <div class="mcp-editor-actions">
        <Field label="Where" style="min-width:180px">
          <Select options={[{ value: 'user', label: 'Your library' }, { value: 'project', label: 'Current Session Workspace' }]} value={importTarget} onchange={(next) => { importTarget = next as typeof importTarget; checkImport(); }} />
        </Field>
        <label class="import-check">
          <input type="checkbox" bind:checked={importOverwrite} onchange={checkImport} /> Replace servers that already exist
        </label>
        <Button disabled={importing || importDocuments().length === 0} onclick={checkImport}>Check</Button>
        <span class="grow"></span>
        <Button disabled={importing} onclick={() => (importOpen = false)}>Cancel</Button>
        <Button variant="primary" class={` ${importing ? 'is-busy' : ''}`} disabled={importing || importDocuments().length === 0} onclick={runImport}>
          {#if importing}<Spinner size={13} />{:else}<Icon name="download" size={13} />{/if}
          Import
        </Button>
      </div>
    </div>
  {/if}
</Card>

<style>
  :global(.mcp) { display: grid; gap: 5px; }
  .mcp-blurb { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  :global(.mcp .grow) { flex: 1; }
  .import-check { display: inline-flex; gap: 6px; align-items: center; font-size: var(--type-hint); padding-bottom: 6px; }
  .origin-badge { font: var(--type-micro) var(--sans); color: var(--muted); border: 1px solid var(--border-strong); padding: 1px 5px; }
  .mcp-editor { display: grid; gap: 6px; border: 1px solid var(--border-strong); padding: 8px; }
  .mcp-editor-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; font: var(--type-hint) var(--sans); }
  .mcp-grid { display: flex; gap: 8px; flex-wrap: wrap; align-items: flex-start; }
  .mcp-grid :global(.hl-field) { flex: 1; min-width: 200px; }
  .mcp-grid :global(.mcp-check) { align-self: center; }
  .mcp-editor-actions { display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap; }
</style>
