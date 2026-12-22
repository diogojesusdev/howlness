<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import { onDestroy } from 'svelte';
import type { DeployMode, DeployRun, DeployWorkflow, TargetRepo } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Input from '../ui/Input.svelte';
import Menu from '../ui/Menu.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Popover from '../ui/Popover.svelte';
import Select from '../ui/Select.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { deployFields, deployInputs, deployControlIcon, deployControlLabel, deployControlTip, deployInitialWorkflow, deployOptionIcon, deployRunText, deployWorkflowValues } from './deployControl';
import { fetchDeployRun, fetchDeployWorkflows, runDeployWorkflow, saveDeployWorkflow, saveManualDeploy } from './openspec.svelte';

/**
 * A repo's deploy-mode control. The checkbox names the mode: "Deploy mode" until the user picks one, "Deploys on push"
 * (ticked) for automatic, "Manual deploy" (empty) for manual.
 *
 * - Unchosen: pressing it opens a small popover with two options, Automatic (store 'push') and Configure (store
 *   'manual' and open the workflow picker).
 * - Automatic: pressing it opens the same popover with Configure to switch to a manual deploy.
 * - Manual: pressing it opens the manual deploy — the workflow GitHub would dispatch for the repo, its inputs as
 *   GitHub's Run workflow form shows them (last remembered values first, still editable), the branch it runs on, and
 *   the run's state with a link to it on GitHub. A successful run marks the pushed head as deployed so the pending
 *   warning clears itself.
 */
let { scopeId, change, target, name, label, branch, disabled, onMode, onDeployed }: {
  scopeId: string;
  change: string;
  target: TargetRepo;
  /** The repo row's own name: what the engine matches in its API calls. */
  name: string;
  /** The short display name the popover shows for the repo. */
  label: string;
  branch: string;
  disabled: boolean;
  /** Stores the repo's deploy mode; resolves true when it was saved. */
  onMode: (mode: DeployMode) => Promise<boolean>;
  /** Reads the repos again after a successful run (the deployed mark changed). */
  onDeployed: () => Promise<void>;
} = $props();

let open = $state(false);
/** Which panel the popover shows: the mode options (unchosen/automatic) or the manual workflow picker. */
let view = $state<'mode' | 'workflow'>('mode');
let workflows = $state<DeployWorkflow[] | null>(null);
let reason = $state<string | null>(null);
let error = $state<string | null>(null);
let chosen = $state('');
let values = $state<Record<string, string>>({});
let run = $state<DeployRun | null>(null);
let dispatching = $state(false);
let poll: ReturnType<typeof setInterval> | null = null;
/** The branch the workflow panel last read its workflows for; null while the panel is closed, so reopening refreshes. */
let loadedBranch: string | null = null;
/** Counts the reads, so an answer for a branch the user already left is dropped. */
let reads = 0;

const mode = $derived<DeployMode | null>(target.deployMode ?? null);
const address = $derived(target.host && target.repo ? `${target.host}/${target.repo}` : target.repo ?? null);

// The workflow picker reads the repo's workflows for the branch a dispatch runs on (their inputs as that branch has
// them), when the panel opens and again when the branch changes while it stays open — keeping the edits already made.
$effect(() => {
  const wanted = branch;
  if (!open || view !== 'workflow') {
    loadedBranch = null;
    return;
  }
  if (loadedBranch === wanted) return;
  const keep = loadedBranch !== null;
  loadedBranch = wanted;
  void load(keep);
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

function toggle(): void {
  if (open) {
    open = false;
    return;
  }
  view = mode === 'manual' ? 'workflow' : 'mode';
  open = true;
}

async function choose(next: DeployMode): Promise<void> {
  if (disabled) return;
  if (!(await onMode(next))) return;
  if (next === 'push') {
    open = false;
    return;
  }
  view = 'workflow';
}

/**
 * Reads the branch's dispatchable workflows. `keep` refreshes the list for a branch change while the panel stays open:
 * the workflow already chosen and the inputs the user edited stay, as long as the branch still offers that workflow;
 * otherwise the picker starts from the remembered workflow (or the first) and its own values.
 */
async function load(keep = false): Promise<void> {
  const read = ++reads;
  const asked = branch;
  error = null;
  workflows = null;
  if (!target.host || !target.repo) {
    workflows = [];
    reason = 'This repo has no GitHub remote: a manual deploy needs a GitHub Actions workflow in it.';
    return;
  }
  try {
    const result = await fetchDeployWorkflows(scopeId, change, name);
    if (read !== reads || asked !== branch) return;
    workflows = result.workflows;
    reason = result.reason;
    if (keep && result.workflows.some((item) => item.path === chosen)) return;
    const remembered = target.deployWorkflow ?? null;
    chosen = deployInitialWorkflow(result.workflows, remembered);
    // Remembered inputs belong to the remembered workflow only: another one starts from its own defaults.
    values = deployWorkflowValues(chosen, remembered);
  } catch (failure) {
    if (read !== reads) return;
    workflows = [];
    error = failure instanceof Error ? failure.message : String(failure);
  }
}

/** Switching the Workflow select starts the chosen workflow from its own defaults, never the previous one's edits. */
function selectWorkflow(path: string): void {
  chosen = path;
  values = deployWorkflowValues(path, target.deployWorkflow ?? null);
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

<Popover label={view === 'workflow' ? `Deploy ${label} manually` : `Deploy mode of ${label}`} align="end" maxHeight={view === 'workflow' ? 620 : 420} bind:open>
  {#snippet trigger({ open: expanded })}
    <Button immediate quiet size="sm" icon={deployControlIcon(mode)} pressed={mode === 'push'} class="os-deploy-toggle" aria-haspopup="dialog" aria-expanded={expanded}
      title={deployControlTip(label, mode)} disabled={disabled} onclick={toggle}>{deployControlLabel(mode)}</Button>
  {/snippet}
  {#if view === 'mode'}
    <div class="os-deploy-pop os-deploy-modes">
      <strong>Deploy mode</strong>
      <p class="os-deploy-what"><span>{label}</span>{#if address}<code>{address}</code>{/if}</p>
      {#if mode === 'push'}
        <p class="ws-faint small">Deploys on push: pushed work may need the K8s services re-linked once CI passes.</p>
      {:else}
        <p class="ws-faint small">Choose how pushed work reaches the feature environment.</p>
      {/if}
      <Menu>
        {#if mode !== 'push'}
          <MenuItem onclick={() => void choose('push')}>
            <Icon name={deployOptionIcon('push', mode)} size={14} />
            <span class="os-deploy-opt"><strong>Automatic</strong><small>Deploy on push, then re-link the K8s services.</small></span>
          </MenuItem>
        {/if}
        <MenuItem onclick={() => void choose('manual')}>
          <Icon name={deployOptionIcon('manual', mode)} size={14} />
          <span class="os-deploy-opt"><strong>Configure</strong><small>Manual deploy: pick the workflow and inputs.</small></span>
        </MenuItem>
      </Menu>
    </div>
  {:else}
    <div class="os-deploy-pop">
      <strong>Deploy {label} manually</strong>
      <p class="ws-faint small os-deploy-repo"><Icon name="github" size={11} /><code>{address ?? label}</code></p>
      {#if error && (workflows === null || workflows.length === 0)}
        <p class="os-banner err small" role="alert">{error}</p>
      {:else if workflows === null}
        <Loading what="the workflows" />
      {:else if reason}
        <p class="ws-faint small">{reason}</p>
      {:else if workflows.length === 0}
        <EmptyState line>No workflow of this repo can be dispatched by hand: add <code>on: workflow_dispatch</code> to one.</EmptyState>
      {:else}
        <label class="os-deploy-row"><span>Workflow</span>
          <Select options={workflows.map((item) => ({ value: item.path, label: item.name, hint: item.path }))} value={chosen} onchange={(next) => selectWorkflow(String(next))} ariaLabel="Workflow to run" />
        </label>
        {#each fields as field (field.name)}
          <label class="os-deploy-row">
            <span>{field.name}{#if field.required} <em aria-hidden="true">*</em>{/if}</span>
            {#if field.type === 'choice'}
              <Select options={field.options.map((option) => ({ value: option, label: option }))} value={field.value} onchange={(next) => setValue(field.name, String(next))} ariaLabel={field.name} />
            {:else if field.type === 'boolean'}
              <input type="checkbox" checked={field.value === 'true'} onchange={(event) => setValue(field.name, event.currentTarget.checked ? 'true' : 'false')} aria-label={field.name} />
            {:else}
              <Input type={field.type === 'number' ? 'number' : 'text'} value={field.value} aria-label={field.name} oninput={(event) => setValue(field.name, (event.currentTarget as HTMLInputElement).value)} />
            {/if}
            {#if field.hint}<small class="ws-faint os-deploy-hint">{field.hint}</small>{/if}
          </label>
        {/each}
        <p class="ws-faint small">Runs on branch <code>{branch}</code></p>
        {#if run}
          <p class="os-deploy-status" class:ok={run.status === 'completed' && run.conclusion === 'success'} class:err={run.status === 'completed' && run.conclusion !== 'success'}>
            {#if run.status !== 'completed'}<Spinner size={10} />{/if}{deployRunText(run)}
            {#if run.url}<Button immediate quiet size="sm" action="open-github" title="Open the run on GitHub" onclick={() => void openExternal(run!.url)}>Open the run on GitHub</Button>{/if}
          </p>
        {/if}
        {#if error}<p class="os-banner err small" role="alert">{error}</p>{/if}
      {/if}
      <!-- The other state stays reachable even when nothing can be dispatched from here. -->
      {#if workflows !== null && (reason || workflows.length === 0)}
        <div class="os-deploy-actions">
          <Button immediate quiet size="sm" disabled={disabled} title={`Switch ${label} to deploying on push instead`} onclick={() => void choose('push')}>Deploys on push instead</Button>
        </div>
      {:else if workflows !== null}
        <div class="os-deploy-actions">
          <Button immediate variant="primary" size="sm" busy={running} disabled={!workflow || running || missing.length > 0}
            title={missing.length ? `Fill the required inputs: ${missing.join(', ')}` : undefined} onclick={() => void start()}>Run workflow</Button>
          <Button immediate quiet size="sm" disabled={disabled} title={`Switch ${label} to deploying on push instead`} onclick={() => void choose('push')}>Deploys on push instead</Button>
        </div>
      {/if}
    </div>
  {/if}
</Popover>

<style>
  .os-deploy-pop { display: grid; gap: 6px; width: min(22rem, 78vw); padding: 0.25rem; color: var(--text); white-space: normal; }
  .os-deploy-pop p { margin: 0; }
  .os-deploy-modes { width: min(20rem, 78vw); }
  .os-deploy-what { display: flex; align-items: baseline; gap: 6px; min-width: 0; }
  .os-deploy-what > span { flex: none; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .os-deploy-what code { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
  .os-deploy-what code, .os-deploy-repo code { font-family: var(--mono); font-size: var(--type-micro); color: var(--muted); }
  .os-deploy-opt { display: grid; gap: 1px; min-width: 0; }
  .os-deploy-opt strong { font-weight: 600; }
  .os-deploy-opt small { font-size: var(--type-hint); line-height: 1.3; color: var(--muted); white-space: normal; }
  .os-deploy-repo { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .os-deploy-repo code { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-deploy-row { display: grid; gap: 2px; }
  .os-deploy-row > span { font-size: var(--type-hint); color: var(--muted); }
  .os-deploy-row > span em { font-style: normal; color: var(--warn); }
  .os-deploy-hint { line-height: 1.3; }
  .os-deploy-status { display: flex; align-items: center; gap: 6px; font-size: var(--type-hint); }
  .os-deploy-status.ok { color: var(--ok); }
  .os-deploy-status.err { color: var(--error); }
  .os-deploy-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
</style>
