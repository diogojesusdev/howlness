<script lang="ts">
import Input from '../ui/Input.svelte';
import Field from '../ui/Field.svelte';
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Card from '../ui/Card.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { BulkInstallResult, BulkOutcome, CopilotImportKind, McpExposure, McpPresetInfo, McpServerConfig, McpServerInfo, McpTestResult } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import GroupBar from './GroupBar.svelte';
import Icon from './Icon.svelte';
import ResourceActions from './ResourceActions.svelte';
import ImportReview from './ImportReview.svelte';
import Spinner from './Spinner.svelte';
import CopilotImport from './CopilotImport.svelte';
import { loadSubtab, saveSubtab } from '../subtab-store';

let {
  servers,
  errors = [],
  cwd = '',
  copilotImport = true,
  onChanged,
}: {
  servers: McpServerInfo[];
  errors?: string[];
  cwd?: string;
  /** Show "Import from Copilot" (off on the Copilot backend, which uses its servers in place). */
  copilotImport?: boolean;
  onChanged: () => void | Promise<void>;
} = $props();

type ToolsMode = 'all' | 'only' | 'none';

const groups = $derived([
  { origin: 'project' as const, label: 'Current Session Workspace', note: 'Read from .mcp.json, .github/mcp.json or .pi/mcp.json. Enable one to trust and run it; keep secrets in ${VAR} references.' },
  { origin: 'user' as const, label: 'Your library', note: 'Stored in your howlness data folder and shared by every folder.' },
  { origin: 'copilot' as const, label: 'Copilot', note: store.copilotResources?.found ? `Read in place from mcp-config.json in ${store.copilotResources.home}. Switching off never touches that file; Delete removes the entry from it.` : 'The GitHub Copilot folder was not found on this machine.' },
].map((group) => ({ ...group, items: servers.filter((server) => server.origin === group.origin) })).filter((group) => group.items.length > 0));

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
let chosen = $state(loadSubtab('mcp'));
const subtabs = $derived([
  ...(store.mcpPresets.length ? [{ id: 'presets', label: 'Howlness', count: store.mcpPresets.length }] : []),
  ...groups.map((g) => ({ id: g.origin as string, label: g.label, count: g.items.length })),
]);
const activeId = $derived(subtabs.find((t) => t.id === chosen)?.id ?? subtabs[0]?.id ?? '');
function pick(id: string): void { chosen = id; saveSubtab('mcp', id); }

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
  // A Copilot entry is never edited in its own file: saving makes your own copy, which wins by name.
  target = server.origin === 'copilot' ? 'user' : server.origin;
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
    store.toast('info', `${server.name} is trusted in the current session workspace`);
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function remove(): Promise<void> {
  if (!editing) return;
  if (!window.confirm(`Delete the MCP server "${editing.name}"?`)) return;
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
  if (!window.confirm(`Delete the MCP server "${server.name}" from ${where}? This cannot be undone.`)) return;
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
      {#if editing?.origin === 'copilot'}<span class="ws-faint small">Saving makes your own copy that overrides this entry. The Copilot file is not changed.</span>{/if}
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
      <label class="mcp-check"><input type="checkbox" bind:checked={enabled} /> Enabled</label>
    </div>

    <div class="mcp-editor-actions">
      <Button variant="send" class={` ${busy ? 'is-busy' : ''}`} disabled={busy || testing} onclick={save}>
        {#if busy}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
        {editing ? 'Save changes' : 'Add server'}
      </Button>
      {#if editing}
        <Button class={` ${testing ? 'is-busy' : ''}`} disabled={busy || testing} onclick={test} title="Connect using the saved configuration">
          {#if testing}<Spinner size={12} />{:else}<Icon name="flask" size={13} />{/if}
          {testing ? 'Connecting…' : 'Test connection'}
        </Button>
        <Button variant="danger" size="md" disabled={busy || testing} onclick={remove}>
          <Icon name="trash" size={12} /> Delete
        </Button>
      {/if}
      <Button disabled={busy || testing} onclick={reset}>Cancel</Button>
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
<Chip variant="count">{servers.length}</Chip>
    {#if copilotImport}<CopilotImport kind="mcp" noun="MCP server" onChanged={() => onChanged()} />{/if}
    <Button disabled={busy || testing} onclick={() => onChanged()}>
      <Icon name="rotate-cw" size={12} /> Refresh
    </Button>
    <Button disabled={busy || testing} onclick={startImport}>
      <Icon name="arrow-down" size={12} /> Import JSON
    </Button>
    <Button variant="primary" disabled={busy || testing} onclick={startNew}>
      <Icon name="plus" size={13} /> Add
    </Button>
{/snippet}
  <p class="ws-faint small mcp-blurb">
    Tools from local (stdio) or remote (HTTP) Model Context Protocol servers, in the same <code>mcpServers</code> format as GitHub Copilot. Tools appear as <code>mcp__server__tool</code> and go through the approval gate; changes apply to new sessions.
  </p>

  {#if errors.length}
    <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> {errors.join(' · ')}</div>
  {/if}

  {#if subtabs.length > 1}
    <div class="subtabs" role="tablist" aria-label="MCP server source">
      {#each subtabs as tab (tab.id)}
        <Tab variant="sub" selected={activeId === tab.id} role="tab" aria-selected={activeId === tab.id} onclick={() => pick(tab.id)}>
          {tab.label} <span class="subtab-count">{tab.count}</span>
        </Tab>
      {/each}
    </div>
  {/if}

  {#if store.mcpPresets.length && activeId === 'presets'}
    <div class="mcp-group">
      <div class="mcp-group-head"><span class="mcp-group-name">Howlness</span><span class="ws-faint small">Installed into your howlness data folder and saved in your library.</span></div>
      <div class="mcp-items">
        {#each store.mcpPresets as preset (preset.id)}
          <div class="mcp-item mcp-preset">
            <div class="mcp-item-main">
              <span class="mcp-item-name">
                {preset.name}
                <span class="origin-badge">{preset.version}</span>
                {#if preset.configured}<span class="origin-badge">configured</span>{:else if preset.installed}<span class="origin-badge">installed</span>{/if}
              </span>
              <span class="mcp-item-meta">{preset.unavailable ?? preset.description}</span>
              {#if preset.disabledTools.length}
                <span class="mcp-item-meta">Disabled tools: <code>{preset.disabledTools.join(', ')}</code></span>
              {/if}
              <span class="mcp-item-meta">Attached only to sessions whose preset or OpenSpec stage lists <code>{preset.id}</code>.</span>
            </div>
            <div class="mcp-item-actions">
              <Button size="sm" disabled={Boolean(preset.unavailable) || Boolean(installingPreset)} onclick={() => installPreset(preset)}>
                {#if installingPreset === preset.id}<Spinner size={12} />{:else}<Icon name="arrow-down" size={12} />{/if}
                {preset.configured ? 'Reinstall' : 'Install and configure'}
              </Button>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  {#each groups.filter((g) => g.origin === activeId) as group (group.origin)}
    <div class="mcp-group">
      <GroupBar
        kind="mcp"
        origin={group.origin}
        label={group.label}
        note={group.note}
        total={group.items.length}
        off={group.items.filter((entry) => !entry.enabled).length}
        confirmEnable={group.origin === 'copilot' ? 'Switch on every Copilot MCP server? Each one starts the program its entry names, and counts as trusted.' : group.origin === 'project' ? 'Switch on every MCP server in the current session workspace? Each one starts the program its entry names, and counts as trusted.' : ''} />
      <div class="mcp-items">
        {#each group.items as server (server.name)}
          <div class="mcp-item" class:on={editing?.name === server.name}>
            <button type="button" class="mcp-item-main" onclick={() => edit(server)}>
              <span class="mcp-item-name">
                {server.name}
                <span class="origin-badge">{server.transport === 'stdio' ? 'stdio' : 'http'}</span>
                {#if server.origin !== 'user' && !server.trusted}<span class="origin-badge warn">not trusted</span>{/if}
                {#if server.disabled}<span class="origin-badge warn">off</span>{/if}
                {#if server.onRequest}<span class="origin-badge" title="Attached only to sessions whose preset or OpenSpec stage lists it">on request</span>{/if}
              </span>
              <span class="mcp-item-summary" title={server.summary}>{server.summary}</span>
              <span class="mcp-item-meta">{server.tools.includes('*') ? 'all tools' : server.tools.length ? `${server.tools.length} tool${server.tools.length === 1 ? '' : 's'}` : 'no tools'} · {server.exposure}</span>
            </button>
            <div class="mcp-item-actions">
              <ResourceActions resource={{ kind: 'mcp', name: server.name, cwd }} />
              {#if server.origin !== 'user' && !server.trusted}
                <Button size="sm" title={server.origin === 'copilot' ? 'Trust this Copilot configuration' : 'Trust this configuration in the current session workspace'} onclick={() => trust(server)}>
                  <Icon name="shield-check" size={12} /> Trust
                </Button>
              {:else}
                <Button size="sm" title={server.enabled ? 'Disable' : 'Enable'} onclick={() => toggle(server)}>
                  <Icon name={server.enabled ? 'check' : 'circle-slash'} size={12} /> {server.enabled ? 'On' : 'Off'}
                </Button>
              {/if}
              <Button variant="danger" size="sm" title="Delete" aria-label={`Delete ${server.name}`} onclick={() => removeServer(server)}>
                <Icon name="trash" size={12} />
              </Button>
            </div>
          </div>
          {#if editing?.name === server.name}{@render editor()}{/if}
        {/each}
      </div>
    </div>
  {/each}

  {#if servers.length === 0}
    <p class="ws-faint small">No MCP servers here yet. Add one, import a GitHub <code>mcpServers</code> block, or drop a <code>.mcp.json</code> in the folder.</p>
  {/if}

  {#if creating}{@render editor()}{/if}

  {#if importOpen}
    <div class="mcp-editor">
      <header class="mcp-editor-head"><span><Icon name="arrow-down" size={13} /> Import MCP JSON</span></header>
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
            <button type="button" class="chip-x" aria-label={`Remove ${file.name}`} onclick={() => { importFiles = importFiles.filter((entry) => entry.name !== file.name); void checkImport(); }}>×</button>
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
        <Button variant="send" class={` ${importing ? 'is-busy' : ''}`} disabled={importing || importDocuments().length === 0} onclick={runImport}>
          {#if importing}<Spinner size={13} />{:else}<Icon name="arrow-down" size={13} />{/if}
          Import
        </Button>
        <Button disabled={importing} onclick={() => (importOpen = false)}>Cancel</Button>
      </div>
    </div>
  {/if}
</Card>

<style>
  :global(.mcp) { display: grid; gap: 8px; }
  .mcp-blurb { margin: 0; }
  .mcp-copilot-import { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .import-check { display: inline-flex; gap: 6px; align-items: center; font-size: 12px; padding-bottom: 6px; }
  .chip-x { all: unset; cursor: pointer; margin-left: 4px; color: var(--muted); }
  .chip-x:hover { color: var(--text); }
  .mcp-group { margin-top: 6px; display: grid; gap: 4px; }
  .mcp-group-head { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
  .mcp-group-name { font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; color: var(--accent); }
  .mcp-items { display: grid; gap: 4px; }
  .mcp-item { display: flex; gap: 8px; align-items: center; border: 1px solid var(--border); background: var(--panel); padding: 6px 8px; }
  .mcp-item.on { border-color: var(--primary); background: #2a2413; }
  .mcp-item-main { flex: 1; min-width: 0; display: grid; gap: 2px; background: none; border: 0; color: var(--text); text-align: left; cursor: pointer; padding: 0; }
  .mcp-item-name { display: flex; gap: 7px; align-items: baseline; font-weight: 600; }
  .mcp-item-summary { color: var(--muted); font: 11px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mcp-item-meta { color: var(--faint); font-size: 11px; }
  .mcp-item-actions { display: flex; gap: 4px; align-items: center; }
  .mcp-preset .mcp-item-main { cursor: default; }
  .origin-badge { font: 9px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); border: 1px solid var(--border-strong); padding: 1px 5px; }
  .origin-badge.warn { color: var(--warn); border-color: rgba(201, 150, 46, 0.6); }
  .mcp-editor { display: grid; gap: 8px; border: 1px solid var(--border-strong); padding: 9px; margin-top: 6px; }
  .mcp-editor-head { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; font: 12px var(--mono); }
  .mcp-grid { display: flex; gap: 10px; flex-wrap: wrap; align-items: flex-start; }
  .mcp-grid :global(.hl-field) { flex: 1; min-width: 200px; }
  .mcp-check { display: inline-flex; gap: 6px; align-items: center; align-self: center; font-size: 12px; }
  .mcp-editor-actions { display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap; }
  .mcp-test { border: 1px solid var(--border); padding: 6px 8px; display: grid; gap: 5px; font: 11.5px var(--mono); color: var(--warn); white-space: pre-wrap; }
  .mcp-test.ok { color: var(--ok, #9ece6a); }
  .mcp-test :global(.hl-chip) { color: var(--text); }
</style>
