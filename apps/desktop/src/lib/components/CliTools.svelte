<script lang="ts">
/**
 * The "CLI tools" tab of Customize: kubectl, aws, gh and git as things sessions can run in their shell, with the
 * mode the user allows for each (off, read-only, read/write), what is installed and signed in on this machine, which
 * contexts/profiles/accounts sessions may use (and the default context or profile), and a one-click install for a missing tool. The engine enforces
 * the mode on every shell command (`cli-tools.ts`), so this page is the whole control.
 */
import type { CliToolInstallState, CliToolMode, CliToolStatus } from '@howlness/protocol';
import { onMount } from 'svelte';
import Button from '../ui/Button.svelte';
import Card from '../ui/Card.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import { api } from '../api';
import { everyAccount, installCliTool, toggleAccount } from '../cliTools';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import ResourceTabs from './ResourceTabs.svelte';
import Spinner from './Spinner.svelte';

let tools = $state<CliToolStatus[]>([]);
let loaded = $state(false);
let failed = $state('');
let installs = $state<Record<string, CliToolInstallState>>({});
let focusId = $state<string | null>(null);
// A settings link or a usage row names one CLI tool: scroll to it and mark its card, once.
$effect(() => {
  const focus = store.settingsFocus;
  if (!focus || focus.level !== 'app' || focus.section !== 'cli') return;
  focusId = focus.name?.trim().toLowerCase() ?? null;
  store.settingsFocus = null;
});
$effect(() => {
  if (!focusId || !loaded) return;
  const id = focusId;
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>(`[data-cli-tool="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' });
  });
});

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

/** The default context or profile is one sessions may use, so making one the default ticks it as well. */
async function makeDefault(tool: CliToolStatus, id: string, ids: string[]): Promise<void> {
  if (!tool.allowed.includes(id)) await allow(tool, toggleAccount(tool.allowed, id, ids));
  await pick(tool, id);
}

/** Ticks or unticks one account, or all of them: the list sessions may use is posted as it now stands. */
async function allow(tool: CliToolStatus, next: string[]): Promise<void> {
  const before = tool.allowed;
  tool.allowed = next;
  try {
    await api.post(`/api/cli-tools/${tool.id}`, { allowed: next });
  } catch (error) {
    tool.allowed = before;
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function install(tool: CliToolStatus): Promise<void> {
  try {
    const result = await installCliTool(tool.id, (state) => { installs[tool.id] = state; });
    if (result.state === 'done') {
      store.toast('info', `${tool.name} installed`);
      await load();
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function copyInstall(tool: CliToolStatus): Promise<void> {
  try {
    await navigator.clipboard.writeText(tool.install.manual);
    store.toast('info', `Copied: ${tool.install.manual}`);
  } catch {
    store.toast('error', 'Could not copy to the clipboard');
  }
}

const authTone = (tool: CliToolStatus) => (tool.auth === 'ok' ? 'ok' : tool.auth === 'none' ? 'warn' : '');
const modeHint = (tool: CliToolStatus) => MODES.find((item) => item.id === tool.mode)?.hint ?? '';

onMount(() => void load());
</script>

<div class="cli-tools">
  <p class="ws-faint small cli-blurb" title="Programs sessions can run in their shell instead of an MCP server: nothing is added to the prompt, and each tool's mode is enforced on every command, whatever a session's approval mode is. Howlness stores no credentials; it uses what each CLI already has.">
    Programs sessions can run in their shell instead of an MCP server: nothing is added to the prompt, and each tool's mode below is
    enforced on every command, whatever a session's approval mode is. Howlness stores no credentials; it uses what each CLI already has.
  </p>

  <!-- Every CLI tool here is one howlness knows how to gate: one source tab, as in the other Customize sections. -->
  <ResourceTabs tabs={[{ id: 'howlness', label: 'Howlness', count: tools.length }]} active="howlness" label="CLI tool source" onpick={() => undefined} />

  {#if !loaded}
    <div class="ws-faint small"><Spinner size={12} /> Looking for the tools on this machine…</div>
  {:else if failed}
    <Card variant="empty">Could not read the CLI tools: {failed}</Card>
  {/if}

  <div class="cli-cards">
  {#each tools as tool (tool.id)}
    {@const job = installs[tool.id]}
    <Card as="section" title={tool.name} icon="terminal" aria-label={`${tool.name} CLI tool`} data-cli-tool={tool.id} class={focusId === tool.id ? 'cli-focus' : ''}>
      {#snippet actions()}
        {#if tool.installed}
          <Chip tone="ok" title={tool.path}>{tool.version ? `v${tool.version.replace(/^v/, '')}` : 'installed'}</Chip>
          {#if tool.auth !== 'n/a'}<Chip tone={authTone(tool)}>{tool.authSummary}</Chip>{/if}
        {:else}
          <Chip tone="warn">not installed</Chip>
        {/if}
        <a class="cli-docs" href={tool.docs} target="_blank" rel="noreferrer" title={`${tool.name} documentation`}>Docs</a>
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
          {@const ids = tool.identities.map((item) => item.id)}
          {@const noun = tool.identityNoun}
          {@const nouns = `${noun}s`}
          {@const hasDefault = noun !== 'account'}
          <div class="cli-accounts" role="group" aria-label={`${nouns[0]!.toUpperCase()}${nouns.slice(1)} sessions may use for ${tool.name}`}>
            <div class="cli-accounts-head">
              <span class="ws-faint small">{nouns[0]!.toUpperCase()}{nouns.slice(1)} sessions may use{tool.allowed.length === 0 ? ` (none: every ${noun} is unticked)` : ''}{hasDefault && tool.allowed.length > 1 ? `; they pass --${noun} to use one that is not the default` : ''}</span>
              <div class="cli-accounts-all">
                <Button size="sm" title={`Tick every ${noun}`} disabled={tool.allowed.length === ids.length} onclick={() => void allow(tool, everyAccount(ids))}>All</Button>
                <Button size="sm" title={`Untick every ${noun}, so sessions are told none may be used`} disabled={tool.allowed.length === 0} onclick={() => void allow(tool, [])}>None</Button>
              </div>
            </div>
            <div class="cli-account-list">
              {#each tool.identities as account (account.id)}
                <label class="cli-account">
                  <input type="checkbox" class="cli-check" checked={tool.allowed.includes(account.id)}
                    onchange={() => void allow(tool, toggleAccount(tool.allowed, account.id, ids))} />
                  <span class="cli-account-name">{account.label}</span>
                  <span class="cli-account-end">
                    {#if account.detail}<span class="ws-faint small">{account.detail}</span>{/if}
                    {#if tool.selected === account.id}
                      <span class="cli-account-active" title={hasDefault ? `Sessions use this ${noun} when a command names none` : 'The account gh uses now'}>{hasDefault ? 'default' : 'active'}</span>
                    {:else if hasDefault}
                      <Button size="sm" class="cli-make-default" title={`Sessions use this ${noun} when a command names none (ticks it too)`}
                        onclick={(event) => { event.preventDefault(); void makeDefault(tool, account.id, ids); }}>Make default</Button>
                    {/if}
                  </span>
                </label>
              {/each}
            </div>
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
            <IconButton icon="copy" label="Copy the install command" size="sm" onclick={() => void copyInstall(tool)} />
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
</div>

<style>
  .cli-tools { display: grid; gap: 6px; }
  .cli-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 520px), 1fr)); gap: 6px; align-items: start; }
  .cli-cards :global(.cli-focus) { border-color: var(--primary); }
  .cli-blurb { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cli-body { display: grid; gap: 4px; }
  .cli-modes { display: flex; gap: 4px; flex-wrap: wrap; }
  .cli-default { opacity: .6; }
  .cli-accounts { display: grid; gap: 4px; }
  .cli-accounts-head { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .cli-accounts-all { display: flex; gap: 4px; }
  .cli-account-list { display: grid; gap: 2px; }
  .cli-account { display: flex; gap: 8px; align-items: center; padding: 3px 6px; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; font-size: 12px; }
  .cli-account:hover { background: var(--hover, color-mix(in srgb, var(--white) 4%, transparent)); }
  .cli-check { margin: 0; flex: none; accent-color: var(--primary); cursor: pointer; }
  .cli-account-name { font: 12px var(--mono); }
  .cli-account-end { margin-left: auto; display: inline-flex; gap: 8px; align-items: center; }
  .cli-account :global(.cli-make-default) { visibility: hidden; }
  .cli-account:hover :global(.cli-make-default), .cli-account :global(.cli-make-default:focus-visible) { visibility: visible; }
  .cli-account-active { font-size: 10px; text-transform: uppercase; letter-spacing: .04em; color: var(--ok); }
  .cli-docs { font-size: 12px; color: var(--accent); }
  .cli-path { font: 11px var(--mono); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cli-install { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .cli-log { margin: 0; padding: 6px 8px; max-height: 150px; overflow: auto; border: 1px solid var(--border); background: var(--panel); font: 11px/1.45 var(--mono); white-space: pre-wrap; }
  .cli-log.err { border-color: var(--warn); }
  .cli-error { color: var(--warn); font-size: 12px; }
  .cli-done { color: var(--ok); font-size: 12px; display: inline-flex; gap: 4px; align-items: center; }
</style>
