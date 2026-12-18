<script lang="ts">
import { onDestroy } from 'svelte';
import type { DeployRun, DeployWorkflow, TargetRepo } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Input from '../ui/Input.svelte';
import Popover from '../ui/Popover.svelte';
import Select from '../ui/Select.svelte';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import { deployFields, deployInputs, deployControlIcon, deployControlLabel, deployControlTip, deployRunText } from './deployControl';
import { fetchDeployRun, fetchDeployWorkflows, runDeployWorkflow, saveDeployWorkflow, saveManualDeploy } from './openspec.svelte';

/**
 * The "Deploy manually" control of a repo of a change: its checkbox says the repo deploys by hand instead of on push,
 * and pressing it opens the manual deploy — the workflow GitHub would dispatch, its inputs as GitHub's Run workflow form
 * shows them (last remembered values first, still editable), the branch it runs on, and the run's state with a link to
 * it on GitHub. A successful run marks the pushed head as deployed so the pending warning clears itself.
 */
let { scopeId, change, target, name, label, branch, disabled, onToggle, onDeployed }: {
  scopeId: string;
  change: string;
  target: TargetRepo;
  /** The repo row's own name: what the engine matches in its API calls. */
  name: string;
  /** The short display name the popover shows for the repo. */
  label: string;
  branch: string;
  disabled: boolean;
  /** Switches the repo to "Deploys on push" (the other state of the checkbox). */
  onToggle: () => void;
  /** Reads the repos again after a successful run (the deployed mark changed). */
  onDeployed: () => Promise<void>;
} = $props();

let open = $state(false);
let loaded = false;
let workflows = $state<DeployWorkflow[] | null>(null);
let reason = $state<string | null>(null);
let error = $state<string | null>(null);
let chosen = $state('');
let values = $state<Record<string, string>>({});
let run = $state<DeployRun | null>(null);
let dispatching = $state(false);
let poll: ReturnType<typeof setInterval> | null = null;

// Loaded the first time the panel opens (the popover's own `open` is the state the trigger flips).
$effect(() => {
  if (open && !loaded) void load();
});

const workflow = $derived((workflows ?? []).find((item) => item.path === chosen) ?? null);
const fields = $derived(workflow ? deployFields(workflow, values) : []);
const running = $derived(dispatching || (!!run && run.status !== 'completed'));
const missing = $derived(deployInputs(fields).missing);

function stopPolling(): void {
  if (poll) clearInterval(poll);
  poll = null;
}
onDestroy(stopPolling);

async function load(): Promise<void> {
  loaded = true;
  error = null;
  try {
    const result = await fetchDeployWorkflows(scopeId, change, name);
    workflows = result.workflows;
    reason = result.reason;
    const remembered = target.deployWorkflow ?? null;
    values = { ...(remembered?.inputs ?? {}) };
    chosen = result.workflows.some((item) => item.path === remembered?.workflow) ? remembered!.workflow : result.workflows[0]?.path ?? '';
  } catch (failure) {
    workflows = [];
    error = failure instanceof Error ? failure.message : String(failure);
  }
}


function setValue(field: string, value: string): void {
  values = { ...values, [field]: value };
}

async function watched(runId: number): Promise<void> {
  stopPolling();
  poll = setInterval(() => {
    void (async () => {
      try {
        const state = await fetchDeployRun(scopeId, change, name, runId);
        run = state;
        if (state.status !== 'completed') return;
        stopPolling();
        if (state.conclusion === 'success' && target.target) {
          await saveManualDeploy(scopeId, change, target.target, true).catch(() => undefined);
          await onDeployed();
        }
      } catch {
        stopPolling();
      }
    })();
  }, 3000);
}

async function start(): Promise<void> {
  if (!workflow || running) return;
  const { inputs, missing } = deployInputs(fields);
  if (missing.length) {
    error = `Fill the required inputs: ${missing.join(', ')}.`;
    return;
  }
  error = null;
  dispatching = true;
  try {
    await saveDeployWorkflow(scopeId, change, name, workflow.path, inputs).catch(() => undefined);
    const started = await runDeployWorkflow(scopeId, change, name, workflow.path, inputs);
    run = started.runId
      ? { id: started.runId, status: 'queued', conclusion: null, url: started.url ?? '', createdAt: new Date().toISOString() }
      : { id: 0, status: 'in_progress', conclusion: null, url: started.url ?? '', createdAt: new Date().toISOString() };
    if (started.runId) void watched(started.runId);
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    dispatching = false;
  }
}
</script>

<Popover label={`Deploy ${label} manually`} align="end" bind:open>
  {#snippet trigger({ open: expanded, toggle })}
    <Button immediate quiet size="sm" icon={deployControlIcon(false)} class="os-deploy-toggle" aria-haspopup="dialog" aria-expanded={expanded}
      title={deployControlTip(label, false)} disabled={disabled} onclick={toggle}>{deployControlLabel(false)}</Button>
  {/snippet}
  <div class="os-deploy-pop">
    <strong>Deploy {label} manually</strong>
    {#if error && (workflows === null || workflows.length === 0)}
      <p class="os-banner err small" role="alert">{error}</p>
    {:else if workflows === null}
      <p class="ws-faint small"><Spinner size={11} /> Reading the workflows…</p>
    {:else if reason}
      <p class="ws-faint small">{reason}</p>
    {:else if workflows.length === 0}
      <p class="ws-faint small">No workflow of this repo can be dispatched by hand: add <code>on: workflow_dispatch</code> to one.</p>
    {:else}
      <label class="os-deploy-row"><span>Workflow</span>
        <Select options={workflows.map((item) => ({ value: item.path, label: item.name, hint: item.path }))} value={chosen} onchange={(next) => (chosen = String(next))} ariaLabel="Workflow to run" />
      </label>
      {#each fields as field (field.name)}
        <label class="os-deploy-row">
          <span>{field.name}{#if field.required} <em aria-hidden="true">*</em>{/if}</span>
          {#if field.type === 'choice'}
            <Select options={field.options.map((option) => ({ value: option, label: option }))} value={field.value} onchange={(next) => setValue(field.name, String(next))} ariaLabel={field.name} />
          {:else if field.type === 'boolean'}
            <input type="checkbox" checked={field.value === 'true'} onchange={(event) => setValue(field.name, event.currentTarget.checked ? 'true' : 'false')} aria-label={field.name} />
          {:else}
            <Input value={field.value} aria-label={field.name} oninput={(event) => setValue(field.name, (event.currentTarget as HTMLInputElement).value)} />
          {/if}
          {#if field.hint}<small class="ws-faint os-deploy-hint">{field.hint}</small>{/if}
        </label>
      {/each}
      <p class="ws-faint small">Runs on branch <code>{branch}</code></p>
      {#if run}
        <p class="os-deploy-status" class:ok={run.status === 'completed' && run.conclusion === 'success'} class:err={run.status === 'completed' && run.conclusion !== 'success'}>
          {#if run.status !== 'completed'}<Spinner size={10} />{/if}{deployRunText(run)}
          {#if run.url}<Button immediate quiet size="sm" icon="external-link" title="Open the run on GitHub" onclick={() => void openExternal(run!.url)}>Open the run on GitHub</Button>{/if}
        </p>
      {/if}
      {#if error}<p class="os-banner err small" role="alert">{error}</p>{/if}
    {/if}
    <!-- The other state of the checkbox stays reachable even when nothing can be dispatched from here. -->
    {#if workflows !== null && (reason || workflows.length === 0)}
      <div class="os-deploy-actions">
        <Button immediate quiet size="sm" disabled={disabled} title={`Switch ${label} to deploying on push instead`} onclick={() => { open = false; onToggle(); }}>Deploys on push instead</Button>
      </div>
    {:else if workflows !== null}
      <div class="os-deploy-actions">
        <Button immediate variant="primary" size="sm" busy={running} disabled={!workflow || running || missing.length > 0}
          title={missing.length ? `Fill the required inputs: ${missing.join(', ')}` : undefined} onclick={() => void start()}>Run workflow</Button>
        <Button immediate quiet size="sm" disabled={disabled} title={`Switch ${label} to deploying on push instead`} onclick={() => { open = false; onToggle(); }}>Deploys on push instead</Button>
      </div>
    {/if}
  </div>
</Popover>

<style>
  .os-deploy-pop { display: grid; gap: 6px; width: min(22rem, 78vw); padding: 0.25rem; color: var(--text); white-space: normal; }
  .os-deploy-pop p { margin: 0; }
  .os-deploy-row { display: grid; gap: 2px; }
  .os-deploy-row > span { font-size: 0.6875rem; color: var(--muted); }
  .os-deploy-row > span em { font-style: normal; color: var(--warn); }
  .os-deploy-hint { line-height: 1.3; }
  .os-deploy-status { display: flex; align-items: center; gap: 6px; font-size: 0.75rem; }
  .os-deploy-status.ok { color: var(--ok); }
  .os-deploy-status.err { color: var(--error); }
  .os-deploy-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
</style>
