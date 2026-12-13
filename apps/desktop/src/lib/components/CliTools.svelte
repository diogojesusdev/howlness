<script lang="ts">
/**
 * The "CLI tools" tab of Customize: kubectl, aws, gh and git as things sessions can run in their shell, with the
 * mode the user allows for each (off, read-only, read/write), what is installed and signed in on this machine, which
 * context/profile/account sessions are told to use, and a one-click install for a missing tool. The engine enforces
 * the mode on every shell command (`cli-tools.ts`), so this page is the whole control.
 */
import type { CliToolInstallState, CliToolMode, CliToolStatus } from '@howlness/protocol';
import { onMount } from 'svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Select from '../ui/Select.svelte';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let tools = $state<CliToolStatus[]>([]);
let loaded = $state(false);
let failed = $state('');
let installs = $state<Record<string, CliToolInstallState>>({});

const MODES: Array<{ id: CliToolMode; label: string; hint: string }> = [
  { id: 'disabled', label: 'Off', hint: 'Sessions cannot run it. A command is refused with a message telling the agent to ask you.' },
  { id: 'read-only', label: 'Read-only', hint: 'Only commands that read run (get, describe, list, view, logs, status). Anything that changes something, and anything that prints secret values, is refused.' },
  { id: 'read-write', label: 'Read/write', hint: 'Any command, still behind the usual approvals (Ask, Safe or Allow all) of the session.' },
];

async function load(): Promise<void> {
  try {
    tools = (await api.get<{ tools: CliToolStatus[] }>('/api/cli-tools')).tools;
    failed = '';
  } catch (error) {
    failed = error instanceof Error ? error.message : String(error);
  } finally {
    loaded = true;
  }
}

async function setMode(tool: CliToolStatus, mode: CliToolMode): Promise<void> {
  if (tool.mode === mode) return;
  const before = tool.mode;
  tool.mode = mode;
  try {
    await api.post(`/api/cli-tools/${tool.id}`, { mode });
    store.toast('info', `${tool.name}: ${MODES.find((item) => item.id === mode)!.label}. Applies to running sessions at their next command.`);
  } catch (error) {
    tool.mode = before;
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function pick(tool: CliToolStatus, selected: string): Promise<void> {
  const before = tool.selected;
  tool.selected = selected;
  try {
    await api.post(`/api/cli-tools/${tool.id}`, { selected });
  } catch (error) {
    tool.selected = before;
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function install(tool: CliToolStatus): Promise<void> {
  try {
    installs[tool.id] = await api.post<CliToolInstallState>(`/api/cli-tools/${tool.id}/install`);
    while (installs[tool.id]?.state === 'running') {
      await new Promise((resolve) => setTimeout(resolve, 900));
      installs[tool.id] = await api.get<CliToolInstallState>(`/api/cli-tools/${tool.id}/install`);
    }
    if (installs[tool.id]?.state === 'done') {
      store.toast('info', `${tool.name} installed`);
      await load();
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

const authTone = (tool: CliToolStatus) => (tool.auth === 'ok' ? 'ok' : tool.auth === 'none' ? 'warn' : '');
const modeHint = (tool: CliToolStatus) => MODES.find((item) => item.id === tool.mode)?.hint ?? '';

onMount(() => void load());
</script>

<div class="cli">
  <p class="ws-faint small cli-blurb">
    Programs sessions can run in their shell instead of an MCP server: nothing is added to the prompt, and each tool's mode below is
    enforced on every command, whatever a session's approval mode is. Howlness stores no credentials; it uses what each CLI already has.
  </p>

  {#if !loaded}
    <div class="ws-faint small"><Spinner size={12} /> Looking for the tools on this machine…</div>
  {:else if failed}
    <Card variant="empty">Could not read the CLI tools: {failed}</Card>
  {/if}

  {#each tools as tool (tool.id)}
    {@const job = installs[tool.id]}
    <Card as="section" title={tool.name} icon="terminal" aria-label={`${tool.name} CLI tool`}>
      {#snippet actions()}
        {#if tool.installed}
          <Chip tone="ok" title={tool.path}>{tool.version ? `v${tool.version.replace(/^v/, '')}` : 'installed'}</Chip>
          {#if tool.auth !== 'n/a'}<Chip tone={authTone(tool)}>{tool.authSummary}</Chip>{/if}
        {:else}
          <Chip tone="warn">not installed</Chip>
        {/if}
        <IconButton icon="rotate-cw" label="Look for the tools again" size="sm" onclick={() => void load()} />
      {/snippet}

      <div class="cli-body">
        <span class="ws-faint small">{tool.description}</span>

        <div class="cli-modes" role="radiogroup" aria-label={`${tool.name} access for sessions`}>
          {#each MODES as item (item.id)}
            <Button size="sm" variant={tool.mode === item.id ? "primary" : "default"} pressed={tool.mode === item.id} role="radio" aria-checked={tool.mode === item.id} title={item.hint}
              onclick={() => void setMode(tool, item.id)}>{item.label}{#if tool.defaultMode === item.id}<span class="cli-default"> · default</span>{/if}</Button>
          {/each}
        </div>
        <span class="ws-faint small" data-testid="cli-mode-hint">{modeHint(tool)}</span>

        {#if tool.installed && tool.identities.length > 0 && tool.identityNoun}
          <div class="cli-identity">
            <span class="ws-faint small">Sessions use this {tool.identityNoun}</span>
            <Select
              ariaLabel={`Default ${tool.identityNoun} for ${tool.name}`}
              options={tool.identities.map((item) => ({ value: item.id, label: item.label, hint: item.detail }))}
              value={tool.selected ?? ''}
              onchange={(next) => void pick(tool, next)} />
          </div>
        {/if}

        {#if tool.installed && tool.path}<span class="cli-path ws-faint">{tool.path}</span>{/if}

        {#if !tool.installed}
          <div class="cli-install">
            <Button size="sm" variant="primary" icon="arrow-down" busy={job?.state === 'running'} disabled={!tool.install.available || job?.state === 'running'}
              title={tool.install.available ? `Install with ${tool.install.manager}` : 'No package manager howlness can use was found'}
              onclick={() => void install(tool)}>
              Install{tool.install.manager ? ` with ${tool.install.manager}` : ''}
            </Button>
            <span class="ws-faint small">Or by hand: <code>{tool.install.manual}</code></span>
          </div>
        {/if}

        {#if job && job.state !== 'idle'}
          <pre class="cli-log" class:err={job.state === 'error'} aria-label={`${tool.name} install progress`}>{job.log.slice(-12).join('\n')}</pre>
          {#if job.state === 'error'}<div class="cli-error">{job.error}</div>{/if}
          {#if job.state === 'done'}<div class="cli-done"><Icon name="check" size={12} /> Installed.</div>{/if}
        {/if}
      </div>
    </Card>
  {/each}
</div>

<style>
  .cli { display: grid; gap: 10px; }
  .cli-blurb { margin: 0; }
  .cli-body { display: grid; gap: 6px; }
  .cli-modes { display: flex; gap: 4px; flex-wrap: wrap; }
  .cli-default { opacity: .6; }
  .cli-identity { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .cli-path { font: 11px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cli-install { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .cli-log { margin: 0; padding: 6px 8px; max-height: 150px; overflow: auto; border: 1px solid var(--border); background: var(--panel); font: 11px/1.45 var(--mono); white-space: pre-wrap; }
  .cli-log.err { border-color: var(--warn); }
  .cli-error { color: var(--warn); font-size: 12px; }
  .cli-done { color: var(--ok, #9ece6a); font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
</style>
