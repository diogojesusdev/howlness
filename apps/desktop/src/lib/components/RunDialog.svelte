<script lang="ts">
import type { LocalEnvStatus, LocalEnvService, RunState } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Field from '../ui/Field.svelte';
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import Markdown from './Markdown.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';
import TextOverlay from '../openspec/TextOverlay.svelte';
import { store } from '../store.svelte';
import { fileFind } from '../fileFind.svelte';
import {
  fetchWorkspaceEnv,
  fetchWorkspaceLog,
  fetchWorkspaceRunbook,
  rediscoverWorkspaceRun,
  saveWorkspaceRunbook,
  startWorkspaceRun,
  stopWorkspaceRun,
} from '../runApi';

/**
 * The Run dialog of a workspace: its environment (env.json, probed now) and
 * RUNBOOK.md over the workspace, the way a change's Local env overlay shows
 * them. *Run* saves an edited runbook and then starts the services; the app
 * starts them itself, detached, from the commands env.json holds. When there
 * is no env.json yet, the runbook is the template and *Run* starts the
 * temporary agent session that works the project out and writes both files.
 * The per-service logs live here too (the header only shows the state).
 */
const { scopeId, label, run, onClose }: {
  scopeId: string;
  label: string;
  run: RunState | null;
  onClose: () => void;
} = $props();

let env = $state<LocalEnvStatus | null>(null);
let runbook = $state<{ text: string; at: string; etag: string; exists: boolean } | null>(null);
let loading = $state(true);
let loadError = $state<string | null>(null);
let error = $state<string | null>(null);
let conflict = $state<string | null>(null);
let editing = $state(false);
let draft = $state('');
let busy = $state<string | null>(null);
let note = $state('');
let log = $state<{ title: string; text: string; loading: boolean; error: string | null } | null>(null);

const phase = $derived(run?.state ?? 'stopped');
const running = $derived(phase === 'running' || phase === 'starting');
const dirty = $derived(editing && runbook !== null && draft.replace(/\r\n/g, '\n') !== runbook.text.replace(/\r\n/g, '\n'));
const toStart = $derived((env?.services ?? []).filter((service) => !service.remote
  && service.canStart && service.status !== 'running' && service.status !== 'starting'));

const message = (failure: unknown) => (failure instanceof Error ? failure.message : String(failure));

async function load(): Promise<void> {
  loading = true;
  try {
    const [next, book] = await Promise.all([fetchWorkspaceEnv(scopeId), fetchWorkspaceRunbook(scopeId)]);
    env = next;
    runbook = book;
    if (!editing) draft = book.text;
    loadError = null;
  } catch (failure) {
    loadError = message(failure);
  } finally {
    loading = false;
  }
}

// A different workspace in the same mounted dialog starts over.
let shown = '';
$effect(() => {
  if (shown === scopeId) return;
  shown = scopeId;
  edit(false);
  log = null;
  note = '';
  error = null;
  conflict = null;
  void load();
});

function edit(next: boolean): void {
  editing = next;
  if (runbook) draft = runbook.text;
}

function cancelEdit(): void {
  if (dirty && !window.confirm('Discard your unsaved edits to the runbook?')) return;
  edit(false);
}

function close(): void {
  if (dirty && !window.confirm('Close without saving your edits to the runbook?')) return;
  onClose();
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (log) log = null;
  else close();
}

async function save(): Promise<boolean> {
  if (!runbook) return false;
  busy = 'save';
  error = null;
  conflict = null;
  try {
    const result = await saveWorkspaceRunbook(scopeId, draft, runbook.etag);
    runbook = { ...runbook, text: draft, etag: result.etag, exists: true };
    return true;
  } catch (failure) {
    const text = message(failure);
    // The agent wrote the runbook again while it was open: keep the edit, show what is on disk.
    if (/changed on disk/i.test(text)) {
      conflict = text;
      await load();
      editing = true;
    } else {
      error = text;
    }
    return false;
  } finally {
    busy = null;
  }
}

async function runNow(): Promise<void> {
  if (busy) return;
  busy = 'run';
  error = null;
  conflict = null;
  try {
    if (dirty && !(await save())) return;
    // The engine starts only the exact command texts it is given back: what the dialog showed.
    const confirm = toStart.map((service) => service.startCommand).filter((command): command is string => !!command);
    await startWorkspaceRun(scopeId, { confirm });
    await store.refreshState();
    onClose();
  } catch (failure) {
    error = message(failure);
  } finally {
    busy = null;
  }
}

async function stopNow(): Promise<void> {
  if (busy) return;
  busy = 'stop';
  error = null;
  try {
    await stopWorkspaceRun(scopeId);
    await store.refreshState();
    await load();
  } catch (failure) {
    error = message(failure);
  } finally {
    busy = null;
  }
}

async function rediscover(): Promise<void> {
  if (busy) return;
  busy = 'rediscover';
  error = null;
  conflict = null;
  try {
    if (dirty && !(await save())) return;
    await rediscoverWorkspaceRun(scopeId, { note: note.trim() || undefined });
    await store.refreshState();
    store.toast('info', 'The agent is working out how to run this project again.');
    onClose();
  } catch (failure) {
    error = message(failure);
  } finally {
    busy = null;
  }
}

async function openLog(service: LocalEnvService): Promise<void> {
  log = { title: `${service.name} log`, text: '', loading: true, error: null };
  try {
    const result = await fetchWorkspaceLog(scopeId, service.name);
    if (log?.title === `${service.name} log`) log = { ...log, text: result.text, loading: false };
  } catch (failure) {
    if (log?.title === `${service.name} log`) log = { ...log, loading: false, error: message(failure) };
  }
}

const tone = (status: LocalEnvService['status']) => (status === 'running' ? 'ok'
  : status === 'unhealthy' || status === 'starting' ? 'warn'
    : status === 'stopped' ? 'info' : '');
</script>

<svelte:window onkeydown={onKey} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) close(); }}>
  <div class="hl-modal os-dialog os-artifact-overlay rd-dialog" role="dialog" aria-modal="true" aria-label={`Run ${label}`} use:fileFind={{ key: scopeId, content: '.rd-runbook' }}>
    <header class="hl-modal-head">
      <Icon name="play" size={14} />
      <h2>Run <span class="os-id">{label}</span></h2>
      {#if env?.manifest}<Chip tone={env.services.some((service) => service.status === 'running') ? 'ok' : ''}>{env.services.length} service{env.services.length === 1 ? '' : 's'}</Chip>{/if}
      <IconButton icon="x" label="Close" onclick={close} />
    </header>
    <div class="hl-modal-body">
      {#if loading && !env}
        <p class="ws-faint small"><Spinner size={11} /> Reading the environment…</p>
      {:else if loadError}
        <div class="os-banner err" role="alert">{loadError}</div>
      {:else}
        {#if error}<div class="os-banner err" role="alert">{error}</div>{/if}
        {#if conflict}
          <div class="os-banner warn" role="alert">
            <span>{conflict}</span>
            <span class="os-banner-actions">
              <Button onclick={() => { if (runbook) { draft = runbook.text; conflict = null; } }}>Load theirs</Button>
              <Button disabled={!!busy} onclick={() => void save()}>Overwrite with mine</Button>
            </span>
          </div>
        {/if}

        {#if env && !env.manifest}
          <div class="os-banner" role="status">
            <Icon name="sparkles" size={13} />
            <span>
              {#if env.error}{env.error}{:else}
                There is no <code>env.json</code> for this workspace yet: <strong>Run</strong> starts a temporary agent session that works out how the project runs and writes <code>env.json</code> and <code>RUNBOOK.md</code> into
                <code>{env.dir}</code>. Then the app starts and stops the services itself.
              {/if}
            </span>
          </div>
        {:else if env}
          <section class="rd-services" aria-label="Services">
            <div class="rd-svc-head"><span class="ws-row-label">Services</span><span class="ws-faint small">{env.dir}</span></div>
            {#if env.services.length === 0}
              <p class="ws-faint small">env.json lists no services.</p>
            {/if}
            <ul class="rd-svc-list">
              {#each env.services as service (service.name)}
                <li class="rd-svc" >
                  <div class="rd-svc-line">
                    <span class="rd-svc-name">{service.name}</span>
                    {#if service.remote}<span class="ws-faint small">remote{service.feature ? ` · ${service.feature}` : ''}</span>{/if}
                    {#if service.port}<span class="rd-svc-port">:{service.port}</span>{/if}
                    <Chip tone={tone(service.status)} title={service.detail}>{service.status}</Chip>
                    <span class="grow"></span>
                    {#if service.url && !service.remote}<a class="rd-svc-url" href={service.url} target="_blank" rel="noreferrer">{service.url.replace(/^https?:\/\//i, '')} <Icon name="arrow-up-right" size={10} /></a>{/if}
                    {#if service.log}
                      <IconButton size="sm" icon="file-text" label={`Read the ${service.name} log`} onclick={() => void openLog(service)} />
                    {/if}
                  </div>
                  {#if service.startCommand}<div class="rd-svc-cmd"><span class="ws-faint small">start</span><code>{service.startCommand}</code></div>{/if}
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        <section class="rd-runbook" aria-label="Runbook" use:fileFind={{ key: scopeId }}>
          <div class="rd-runbook-head">
            <span class="ws-row-label">RUNBOOK.md</span>
            {#if runbook && !runbook.exists}<span class="ws-faint small">not written yet — the template the agent starts from</span>
            {:else if runbook?.at}<span class="ws-faint small">written {new Date(runbook.at).toLocaleString()}</span>{/if}
            <span class="grow"></span>
            {#if !editing}
              <Button size="sm" icon="pencil" onclick={() => edit(true)} disabled={!runbook} title="Edit the runbook before running">Edit</Button>
            {:else}
              <Button size="sm" icon="x" onclick={cancelEdit} disabled={!!busy}>Cancel edit</Button>
              <Button size="sm" icon="save" busy={busy === 'save'} disabled={!!busy || !dirty} onclick={() => void save()}>Save</Button>
            {/if}
          </div>
          {#if runbook}
            {#if editing}
              <Field variant="os" label="Markdown: what a person (and the next discovery run) needs to know">
                <Textarea bind:value={draft} autosize minRows={8} maxRows={26} class="rd-runbook-edit" aria-label="RUNBOOK.md" />
              </Field>
            {:else}
              <div class="rd-runbook-view"><Markdown text={runbook.text} /></div>
            {/if}
          {/if}
        </section>

        <section class="rd-again" aria-label="Work it out again">
          <span class="ws-row-label">Not right?</span>
          <p class="ws-faint small">Let the agent look again: it gets this runbook in its prompt, so what you wrote is respected instead of being overwritten blindly. It only reads your project.</p>
          <div class="rd-again-row">
            <Input bind:value={note} placeholder="What should it look at again? (optional)" aria-label="What the agent should look at" />
            <Button disabled={!!busy || running} busy={busy === 'rediscover'} onclick={() => void rediscover()} title={running ? 'Stop the project first' : 'A temporary session works the project out again and rewrites env.json and RUNBOOK.md'}>
              <Icon name="rotate-cw" size={12} />Work it out again
            </Button>
          </div>
        </section>
        <div class="os-dialog-foot rd-foot">
          {#if env?.manifest && env.services.length > 0 && !env.services.some((service) => service.status === 'running' || service.status === 'starting')}
            <span class="ws-faint small">Every service is stopped.</span>
          {/if}
          <span class="grow"></span>
          <Button onclick={close}>Cancel</Button>
          {#if running}
            <Button variant="danger" icon="square" busy={busy === 'stop'} disabled={!!busy} onclick={() => void stopNow()}>Stop</Button>
          {:else}
            <Button variant="primary" icon="play" busy={busy === 'run'} disabled={!!busy || loading} onclick={() => void runNow()} title={env?.manifest ? 'Save the runbook and start the services env.json describes' : 'Start the agent session that works this project out'}>
              Run
            </Button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

{#if log}
  <TextOverlay title={log.title} text={log.text} markdown={false} loading={log.loading} error={log.error} onClose={() => (log = null)} />
{/if}

<style>
  .rd-dialog { width: min(1120px, 92vw); }
  .rd-foot { gap: 8px; }
  .rd-services { display: flex; flex-direction: column; gap: 4px; }
  .rd-svc-head { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
  .rd-svc-head .ws-row-label, .rd-runbook-head .ws-row-label, .rd-again > .ws-row-label { width: auto; white-space: nowrap; }
  .rd-svc-head .ws-faint { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: 11px; }
  .rd-svc-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  .rd-svc { padding: 5px 8px; border: 1px solid var(--border); }
  .rd-svc-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .rd-svc-name { font-weight: 600; }
  .rd-svc-port { font: 600 12px var(--mono); color: var(--info); }
  .rd-svc-url { font-size: 11.5px; color: var(--primary); text-decoration: none; }
  .rd-svc-url:hover { text-decoration: underline; }
  .rd-svc-cmd { display: flex; align-items: baseline; gap: 7px; margin-top: 2px; min-width: 0; }
  .rd-svc-cmd code { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11.5px; color: var(--muted); }
  .rd-runbook { display: flex; flex-direction: column; gap: 5px; min-height: 0; }
  .rd-runbook-head { display: flex; align-items: center; gap: 8px; }
  .rd-runbook-view { max-height: min(52vh, 520px); overflow: auto; padding: 10px 12px; border: 1px solid var(--border); }
  :global(.rd-runbook-edit) { font-family: var(--mono); font-size: 12px; }
  .rd-again { display: flex; flex-direction: column; gap: 4px; padding-top: 6px; border-top: 1px solid var(--border); }
  .rd-again-row { display: flex; align-items: center; gap: 8px; }
  .rd-again-row :global(input) { flex: 1; }
</style>
