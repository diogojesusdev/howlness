<script lang="ts">
import type { BulkInstallResult, BulkOutcome, CopilotImportKind, McpExposure, McpPresetInfo, McpServerConfig, McpServerInfo, McpTestResult } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import GroupBar from './GroupBar.svelte';
import Icon from './Icon.svelte';
import ImportReview from './ImportReview.svelte';
import Spinner from './Spinner.svelte';

let {
  servers,
  errors = [],
  cwd = '',
  onChanged,
}: {
  servers: McpServerInfo[];
  errors?: string[];
  cwd?: string;
  onChanged: () => void | Promise<void>;
} = $props();

type ToolsMode = 'all' | 'only' | 'none';

const groups = $derived([
  { origin: 'project' as const, label: 'This folder', note: 'Read from .mcp.json, .github/mcp.json or .pi/mcp.json. Enable one to trust and run it; keep secrets in ${VAR} references.' },
  { origin: 'user' as const, label: 'Your library', note: 'Stored in your howlness data folder and shared by every folder.' },
  { origin: 'copilot' as const, label: 'Copilot CLI', note: store.copilotResources?.found ? `Read in place from mcp-config.json in ${store.copilotResources.home}. Switching off never touches that file; Delete removes the entry from it.` : 'The GitHub Copilot CLI folder was not found on this machine.' },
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
let copilotImporting = $state<CopilotImportKind | ''>('');

const copilotImports: Array<{ kind: CopilotImportKind; label: string; noun: string; count: number }> = $derived([
  { kind: 'mcp', label: 'MCP servers', noun: 'MCP server', count: store.copilotResources?.mcp ?? 0 },
  { kind: 'skills', label: 'Skills', noun: 'skill', count: store.copilotResources?.skills ?? 0 },
  { kind: 'agents', label: 'Agents', noun: 'agent', count: store.copilotResources?.agents ?? 0 },
]);

/** Copy every resource of one kind from the local Copilot CLI folder into the howlness library. */
async function importFromCopilot(item: { kind: CopilotImportKind; noun: string }): Promise<void> {
  copilotImporting = item.kind;
  try {
    const result = await api.post<BulkInstallResult>('/api/copilot/import', { kind: item.kind });
    const added = result.outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length;
    const existing = result.outcomes.filter((entry) => entry.status === 'conflict').length;
    const failed = result.outcomes.filter((entry) => entry.status === 'invalid').length;
    const plural = (n: number) => `${n} ${item.noun}${n === 1 ? '' : 's'}`;
    const parts = [`Imported ${plural(added)} from the Copilot CLI`];
    if (existing) parts.push(`${existing} already in your library`);
    if (failed) parts.push(`${failed} could not be read`);
    store.toast(failed ? 'error' : 'info', parts.join(', '));
    await store.refreshLibrary();
    await onChanged();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    copilotImporting = '';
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
  editing = server;
  creating = false;
  name = server.name;
  // A Copilot CLI entry is never edited in its own file: saving makes your own copy, which wins by name.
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
    store.toast('info', `${server.name} is trusted in this folder`);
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
  const where = server.origin === 'copilot' ? 'the Copilot CLI file (the CLI loses it too)' : server.origin === 'project' ? 'this folder' : 'your library';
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

<section class="ws-group mcp" aria-label="MCP servers">
  <header class="ws-group-head">
    <span class="ws-group-name"><Icon name="plug" size={14} /> MCP servers</span>
    <span class="ws-count">{servers.length}</span>
    <button type="button" class="ws-btn-small" disabled={busy || testing} onclick={() => onChanged()}>
      <Icon name="rotate-cw" size={12} /> Refresh
    </button>
    <button type="button" class="ws-btn-small" disabled={busy || testing} onclick={startImport}>
      <Icon name="arrow-down" size={12} /> Import JSON
    </button>
    <button type="button" class="ws-btn-new" disabled={busy || testing} onclick={startNew}>
      <Icon name="plus" size={13} /> Add
    </button>
  </header>
  <p class="ws-faint small mcp-blurb">
    Tools from local (stdio) or remote (HTTP) Model Context Protocol servers, in the same <code>mcpServers</code> format as GitHub Copilot. Tools appear as <code>mcp__server__tool</code> and go through the approval gate; changes apply to new sessions.
  </p>

  {#if store.copilotResources?.found}
    <div class="mcp-copilot-import" role="group" aria-label="Import from Copilot CLI">
      <span class="ws-faint small">Import from Copilot CLI into your library:</span>
      {#each copilotImports as item (item.kind)}
        <button type="button" class="ws-btn-small" disabled={item.count === 0 || Boolean(copilotImporting) || busy}
          title={item.count === 0 ? `No ${item.label.toLowerCase()} found in ${store.copilotResources.home}` : `Copy all ${item.count} from ${store.copilotResources.home}. Existing names are kept.`}
          onclick={() => importFromCopilot(item)}>
          {#if copilotImporting === item.kind}<Spinner size={12} />{:else}<Icon name="arrow-down" size={12} />{/if}
          {item.label} ({item.count})
        </button>
      {/each}
    </div>
  {/if}

  {#if errors.length}
    <div class="banner banner-error small"><Icon name="triangle-alert" size={12} /> {errors.join(' · ')}</div>
  {/if}

  {#if store.mcpPresets.length}
    <div class="mcp-group">
      <div class="mcp-group-head"><span class="mcp-group-name">Presets</span><span class="ws-faint small">Installed into your howlness data folder and saved in your library.</span></div>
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
              <span class="mcp-item-meta">Disabled tools: <code>{preset.disabledTools.join(', ')}</code></span>
              <span class="mcp-item-meta">Attached only to sessions whose preset or OpenSpec stage lists <code>{preset.id}</code>.</span>
            </div>
            <div class="mcp-item-actions">
              <button type="button" class="ws-btn-tiny" disabled={Boolean(preset.unavailable) || Boolean(installingPreset)} onclick={() => installPreset(preset)}>
                {#if installingPreset === preset.id}<Spinner size={12} />{:else}<Icon name="arrow-down" size={12} />{/if}
                {preset.configured ? 'Reinstall' : 'Install and configure'}
              </button>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}

  {#each groups as group (group.origin)}
    <div class="mcp-group">
      <GroupBar
        kind="mcp"
        origin={group.origin}
        label={group.label}
        note={group.note}
        total={group.items.length}
        off={group.items.filter((entry) => !entry.enabled).length}
        confirmEnable={group.origin === 'copilot' ? 'Switch on every Copilot CLI MCP server? Each one starts the program its entry names, and counts as trusted.' : group.origin === 'project' ? 'Switch on every MCP server in this folder? Each one starts the program its entry names, and counts as trusted.' : ''} />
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
              {#if server.origin !== 'user' && !server.trusted}
                <button type="button" class="ws-btn-tiny" title={server.origin === 'copilot' ? 'Trust this Copilot CLI configuration' : 'Trust this configuration in this folder'} onclick={() => trust(server)}>
                  <Icon name="shield-check" size={12} /> Trust
                </button>
              {:else}
                <button type="button" class="ws-btn-tiny" title={server.enabled ? 'Disable' : 'Enable'} onclick={() => toggle(server)}>
                  <Icon name={server.enabled ? 'check' : 'circle-slash'} size={12} /> {server.enabled ? 'On' : 'Off'}
                </button>
              {/if}
              <button type="button" class="ws-btn-tiny ws-btn-danger" title="Delete" aria-label={`Delete ${server.name}`} onclick={() => removeServer(server)}>
                <Icon name="trash" size={12} />
              </button>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/each}

  {#if servers.length === 0}
    <p class="ws-faint small">No MCP servers here yet. Add one, import a GitHub <code>mcpServers</code> block, or drop a <code>.mcp.json</code> in the folder.</p>
  {/if}

  {#if creating || editing}
    <div class="mcp-editor">
      <header class="mcp-editor-head">
        <span><Icon name="plug" size={13} /> {editing ? editing.name : 'New MCP server'}</span>
        {#if editing}<span class="ws-faint small">{editing.source}</span>{/if}
        {#if editing?.origin === 'copilot'}<span class="ws-faint small">Saving makes your own copy that overrides this entry. The Copilot CLI file is not changed.</span>{/if}
      </header>

      <div class="mcp-grid">
        <label class="hl-field"><span>Name</span>
          <input bind:value={name} disabled={Boolean(editing)} placeholder="playwright" spellcheck="false" />
        </label>
        {#if !editing}
          <label class="hl-field"><span>Where</span>
            <select bind:value={target}>
              <option value="user">Your library</option>
              <option value="project">This folder</option>
            </select>
          </label>
        {/if}
        <label class="hl-field"><span>Transport</span>
          <select bind:value={transport}>
            <option value="stdio">STDIO (local process)</option>
            <option value="http">HTTP (remote)</option>
          </select>
        </label>
        <label class="hl-field"><span>Timeout (seconds)</span>
          <input type="number" min="1" max="600" bind:value={timeout} />
        </label>
      </div>

      {#if transport === 'stdio'}
        <div class="mcp-grid">
          <label class="hl-field"><span>Command</span>
            <input bind:value={command} placeholder="npx" spellcheck="false" />
          </label>
          <label class="hl-field"><span>Arguments (one per line)</span>
            <textarea bind:value={argsText} placeholder="-y&#10;@playwright/mcp@latest" spellcheck="false" rows="3"></textarea>
          </label>
          <label class="hl-field"><span>Working directory (optional)</span>
            <input bind:value={workdir} placeholder="." spellcheck="false" />
          </label>
        </div>
        <label class="hl-field"><span>Environment (KEY=VALUE, one per line; <code>{'${VAR}'}</code> is expanded)</span>
          <textarea bind:value={envText} placeholder={'GITHUB_TOKEN=${GITHUB_TOKEN}'} spellcheck="false" rows="3"></textarea>
        </label>
      {:else}
        <div class="mcp-grid">
          <label class="hl-field"><span>URL</span>
            <input bind:value={url} placeholder="https://api.githubcopilot.com/mcp/" spellcheck="false" />
          </label>
          <label class="hl-field"><span>Headers (Name: value, one per line)</span>
            <textarea bind:value={headersText} placeholder={'Authorization: Bearer ${GITHUB_TOKEN}'} spellcheck="false" rows="3"></textarea>
          </label>
        </div>
      {/if}

      <div class="mcp-grid">
        <label class="hl-field"><span>Tools</span>
          <select bind:value={toolsMode}>
            <option value="all">All tools</option>
            <option value="only">Only listed tools</option>
            <option value="none">None (disabled)</option>
          </select>
        </label>
        {#if toolsMode === 'only'}
          <label class="hl-field"><span>Tool names (comma separated)</span>
            <input bind:value={toolsText} placeholder="search_code, get_file" spellcheck="false" />
          </label>
        {:else if toolsMode === 'all'}
          <label class="hl-field"><span>Exposure</span>
            <select bind:value={exposure}>
              <option value="direct">Direct — tools declared to the model</option>
              <option value="deferred">Searchable — loaded by tool_search</option>
              <option value="codemode">Script only — through codemode</option>
              <option value="hidden">Hidden</option>
            </select>
          </label>
        {:else}
          <div class="hl-field"><span>Exposure</span><small class="ws-faint">Hidden — no tools are exposed</small></div>
        {/if}
        <label class="hl-field"><span>Description</span>
          <input bind:value={description} placeholder="What this server offers" />
        </label>
        <label class="mcp-check"><input type="checkbox" bind:checked={enabled} /> Enabled</label>
      </div>

      <div class="mcp-editor-actions">
        <button type="button" class="ws-btn-send" class:is-busy={busy} disabled={busy || testing} onclick={save}>
          {#if busy}<Spinner size={13} />{:else}<Icon name="save" size={14} />{/if}
          {editing ? 'Save changes' : 'Add server'}
        </button>
        {#if editing}
          <button type="button" class="ws-btn-small" class:is-busy={testing} disabled={busy || testing} onclick={test} title="Connect using the saved configuration">
            {#if testing}<Spinner size={12} />{:else}<Icon name="flask" size={13} />{/if}
            {testing ? 'Connecting…' : 'Test connection'}
          </button>
          <button type="button" class="ws-btn-small ws-btn-danger" disabled={busy || testing} onclick={remove}>
            <Icon name="trash" size={12} /> Delete
          </button>
        {/if}
        <button type="button" class="ws-btn-small" disabled={busy || testing} onclick={reset}>Cancel</button>
      </div>

      {#if testResult}
        <div class="mcp-test" class:ok={testResult.ok}>
          {#if testResult.ok}
            <div><Icon name="check" size={12} /> Connected{testResult.server ? ` to ${testResult.server.name} ${testResult.server.version}` : ''} · {testResult.tools.length} tool{testResult.tools.length === 1 ? '' : 's'}</div>
            {#if testResult.tools.length}
              <div class="hl-chips">
                {#each testResult.tools as tool (tool.name)}<span class="hl-chip" title={tool.description}>{tool.name}</span>{/each}
              </div>
            {/if}
          {:else}
            <div><Icon name="circle-x" size={12} /> {testResult.error}</div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if importOpen}
    <div class="mcp-editor">
      <header class="mcp-editor-head"><span><Icon name="arrow-down" size={13} /> Import MCP JSON</span></header>
      <label class="hl-field"><span>Paste one or more GitHub <code>mcpServers</code> blocks, a bare server map, or one server with a <code>name</code></span>
        <textarea bind:value={importJson} rows="8" spellcheck="false" onchange={checkImport} placeholder={`{
  "mcpServers": {
    "playwright": { "type": "local", "command": "npx", "args": ["@playwright/mcp@latest"], "tools": ["*"] },
    "docs": { "type": "http", "url": "https://example.com/mcp" }
  }
}`}></textarea>
      </label>
      <div class="mcp-editor-actions">
        <button type="button" class="ws-btn-small" disabled={importing} onclick={() => importFileInput?.click()}>
          <Icon name="upload" size={12} /> Load .json files
        </button>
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
        <label class="hl-field" style="min-width:180px"><span>Where</span>
          <select bind:value={importTarget} onchange={checkImport}>
            <option value="user">Your library</option>
            <option value="project">This folder</option>
          </select>
        </label>
        <label class="import-check">
          <input type="checkbox" bind:checked={importOverwrite} onchange={checkImport} /> Replace servers that already exist
        </label>
        <button type="button" class="ws-btn-small" disabled={importing || importDocuments().length === 0} onclick={checkImport}>Check</button>
        <button type="button" class="ws-btn-send" class:is-busy={importing} disabled={importing || importDocuments().length === 0} onclick={runImport}>
          {#if importing}<Spinner size={13} />{:else}<Icon name="arrow-down" size={13} />{/if}
          Import
        </button>
        <button type="button" class="ws-btn-small" disabled={importing} onclick={() => (importOpen = false)}>Cancel</button>
      </div>
    </div>
  {/if}
</section>

<style>
  .mcp { display: grid; gap: 8px; }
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
  .mcp-grid .hl-field { flex: 1; min-width: 200px; }
  .mcp-check { display: inline-flex; gap: 6px; align-items: center; align-self: center; font-size: 12px; }
  .mcp-editor-actions { display: flex; gap: 6px; align-items: flex-end; flex-wrap: wrap; }
  .mcp-test { border: 1px solid var(--border); padding: 6px 8px; display: grid; gap: 5px; font: 11.5px var(--mono); color: var(--warn); white-space: pre-wrap; }
  .mcp-test.ok { color: var(--ok, #9ece6a); }
  .mcp-test .hl-chip { color: var(--text); }
</style>
