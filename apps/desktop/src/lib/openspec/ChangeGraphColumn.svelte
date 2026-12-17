<script lang="ts">
import type { ChangeNextSteps, ChangeReport, ChangeRepos, ChecksReport, LocalEnvStatus } from '@howlness/protocol';
import { api } from '../api';
import Spinner from '../components/Spinner.svelte';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import ChangeGraph from './ChangeGraph.svelte';
import { CHECK_WORD, changeGraph, focusNode, graphNext, laneHue, laneOf, nodeById, STATE_WORD, TRUNK_HUE, type GraphAction, type GraphNode } from './changeGraph';
import { fetchEnv } from './envApi';
import { lastSeen, remember } from './lastSeen';
import { ChangeWatch, fetchChecks, fetchRepos, onOpenSpecChanged, openStageDraft, startChecks } from './openspec.svelte';
import { progressView } from './progress.svelte';
import './openspec.css';

/**
 * The Change graph tab of the side panel: the change OpenSpec progress shows, drawn as a git graph (one branch per
 * code repo, the same steps on every branch), with the top-ranked next step above it and, under it, what the picked
 * step says and offers. It sits beside OpenSpec progress to be tried out; it replaces nothing there yet, and what only
 * that column can do (link controls, PR comments, repo set-up) is one click away from a step.
 *
 * It follows the change the progress column shows. The facts that cost a read of GitHub or the env (the repos report,
 * the next steps, the env) are read only while the tab is on screen; the last ones read stay drawn meanwhile.
 */
let { scopeId, visible, onShowProgress }: { scopeId: string; visible: boolean; onShowProgress: () => void } = $props();

/** GitHub and the cluster are asked this often while the tab is on screen. */
const POLL_MS = 90_000;

const change = $derived(progressView.current?.scopeId === scopeId ? progressView.current.change.id : null);

const watch = new ChangeWatch();
$effect(() => {
  const id = change;
  if (!id) return;
  return watch.attach(scopeId, id);
});
const detail = $derived(watch.detail && watch.detail.id === change ? watch.detail : null);

let repos = $state<ChangeRepos | null>(null);
let report = $state<ChangeReport | null>(null);
let next = $state<ChangeNextSteps | null>(null);
let env = $state<LocalEnvStatus | null>(null);
let checks = $state<ChecksReport | null>(null);

const cacheKey = (kind: string, id: string, name: string) => `graph-${kind}\n${id}\n${name}`;

$effect(() => {
  const id = scopeId;
  const name = change;
  if (!name) return;
  // Never blank on a change switch or a remount: the last reads of this change stay drawn until new ones land.
  repos = lastSeen<ChangeRepos>(cacheKey('repos', id, name));
  report = lastSeen<ChangeReport>(cacheKey('report', id, name));
  next = lastSeen<ChangeNextSteps>(cacheKey('next', id, name));
  env = lastSeen<LocalEnvStatus>(cacheKey('env', id, name));
  checks = lastSeen<ChecksReport>(cacheKey('checks', id, name));
  if (!visible) return;
  let alive = true;
  const base = `/api/scopes/${encodeURIComponent(id)}/openspec/changes/${encodeURIComponent(name)}`;
  const load = (withGitHub: boolean) => Promise.allSettled([
    fetchRepos(id, name).then((value) => { if (alive) repos = remember(cacheKey('repos', id, name), value); }),
    api.get<ChangeNextSteps>(`${base}/next-steps`).then((value) => { if (alive) next = remember(cacheKey('next', id, name), value); }),
    fetchEnv(id, name).then((value) => { if (alive) env = remember(cacheKey('env', id, name), value); }),
    fetchChecks(id, name).then((value) => { if (alive) checks = remember(cacheKey('checks', id, name), value); }),
    ...(withGitHub ? [api.get<ChangeReport>(`${base}/report`).then((value) => { if (alive) report = remember(cacheKey('report', id, name), value); })] : []),
  ]);
  void load(true);
  const timer = setInterval(() => { if (!document.hidden) void load(true); }, POLL_MS);
  // A file or a session of this change moved: the local facts are cheap, GitHub waits for its own tick.
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(false); }, 500);
  return () => {
    alive = false;
    clearInterval(timer);
    stop();
  };
});

const graph = $derived(detail ? changeGraph({ detail, repos, report, next, env, checks }) : null);
const nextStep = $derived(detail ? graphNext(next, detail) : null);

/** The step the user picked, per change; until they pick one, the step the next action is about. */
let picked = $state<{ change: string; id: string } | null>(null);
const selected = $derived.by(() => {
  if (!graph) return null;
  const own = picked && picked.change === change ? nodeById(graph, picked.id) : null;
  return own ?? focusNode(graph, nextStep?.stage ?? null);
});
const lane = $derived(graph && selected ? laneOf(graph, selected.id) : null);

function pick(node: GraphNode): void {
  if (change) picked = { change, id: node.id };
}

/** Which button works now: the step (or its check) and the button's label, so two "Run" buttons never share a spinner. */
let busy = $state<string | null>(null);
const keyOf = (action: GraphAction, owner = ''): string => `|`;

async function run(action: GraphAction, owner = ''): Promise<void> {
  if (!change || !detail || busy) return;
  busy = keyOf(action, owner);
  try {
    if (action.kind === 'stage') await openStageDraft(scopeId, change, action.stage);
    else if (action.kind === 'session') await store.openSession(scopeId, action.sessionId);
    else if (action.kind === 'url') await openExternal(action.url);
    else if (action.kind === 'check') await startChecks(scopeId, detail, [action.name]);
    else onShowProgress();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function runNext(): Promise<void> {
  if (!nextStep?.stage) return;
  await run({ kind: 'stage', stage: nextStep.stage, label: nextStep.label });
}
</script>

<div class="os-progress-col cg-col">
  {#if !change}
    <p class="ws-faint small cg-pad">Pick a change in OpenSpec progress to see it as branches.</p>
  {:else if !detail || !graph}
    {#if watch.error}
      <div class="os-banner err" role="alert">{watch.error}</div>
    {:else}
      <p class="ws-faint small cg-pad"><Spinner size={11} /> Reading the change…</p>
    {/if}
  {:else}
    <div class="os-change-title cg-pad">{detail.title}</div>
    {#if nextStep}
      <div class="ws-next-row cg-pad cg-next" role="group" aria-label="What to do next">
        {#if nextStep.stage}
          <button type="button" class="ws-next-btn os-next-btn" disabled={!!busy} data-tip={nextStep.reason} onclick={() => void runNext()}>
            <span aria-hidden="true">▶</span> Next: {nextStep.label}
          </button>
        {:else}
          <span class="cg-next-text">Next: {nextStep.label}</span>
        {/if}
        <span class="cg-reason" data-tip={nextStep.reason}>{nextStep.reason}</span>
      </div>
    {/if}

    <ChangeGraph {graph} selected={selected?.id ?? null} onPick={pick} />
    {#if graph.empty}<p class="ws-faint small cg-pad">{graph.empty}</p>{/if}

    {#if selected}
      <section class="cg-detail" aria-label={`${lane?.name ?? 'Change'}: ${selected.label}`} aria-live="polite">
        <div class="cg-detail-head">
          <span class="cg-where" style:color={lane ? laneHue(lane.index) : TRUNK_HUE}>{lane?.name ?? 'Change'}</span>
          <strong class="cg-step-name">{selected.label}</strong>
          <span class="cg-state">{STATE_WORD[selected.state]}</span>
        </div>
        <p class="cg-text">{selected.detail}</p>
        {#if selected.actions.length}
          <div class="cg-actions">
            {#each selected.actions as action (action.label)}
              <Button size="sm" variant={action.primary ? 'primary' : 'default'} busy={busy === keyOf(action)} onclick={() => void run(action)}>{action.label}</Button>
            {/each}
          </div>
        {/if}
        {#if selected.checks.length}
          <!-- The code checks nested in Apply: one row each, the Checks strip's order. -->
          <div class="cg-checks" role="list" aria-label="Code checks">
            <span class="cg-checks-title">Code checks</span>
            {#each selected.checks as check (check.name)}
              <div class="cg-check" role="listitem">
                <span class={`cg-mark ${check.state}`} class:running={check.running} aria-hidden="true"></span>
                <span class="cg-check-name" data-tip={check.detail}>{check.name}</span>
                <span class="cg-check-state">{CHECK_WORD[check.state]}</span>
                {#each check.actions as action (action.label)}
                  <Button size="sm" busy={busy === keyOf(action, check.name)} onclick={() => void run(action, check.name)}>{action.label}</Button>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </section>
    {/if}
  {/if}
</div>

<style>
  /* The progress column's sizes: 12px here, 11px for what is said about a step, 10px for state words and headings. */
  .cg-col { display: grid; gap: 8px; padding-top: 4px; font-size: 0.75rem; }
  .cg-pad { padding: 0 8px; }
  .cg-next { flex-wrap: nowrap; min-width: 0; }
  .cg-next-text { flex: none; font-weight: 600; color: var(--text); }
  .cg-reason { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.6875rem; color: var(--faint); }
  /* The picked step: a stage card's shape (amber edge), one line of facts, then what it offers. */
  .cg-detail { display: grid; gap: 6px; margin: 0 8px; padding: 8px 10px; border: 1px solid var(--border); border-left: 3px solid var(--primary); background: var(--surface-panel); }
  .cg-detail-head { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
  .cg-where { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .cg-step-name { flex: none; font-weight: 600; }
  .cg-state { margin-left: auto; flex: none; font-size: 0.625rem; color: var(--faint); text-transform: uppercase; letter-spacing: .06em; }
  .cg-text { margin: 0; font-size: 0.6875rem; line-height: 1.45; color: var(--muted); overflow-wrap: anywhere; }
  .cg-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  /* The code checks of Apply: a row each, quiet; what a check says is in its name's tooltip. */
  .cg-checks { display: grid; gap: 4px; padding-top: 6px; border-top: 1px solid var(--border); }
  .cg-checks-title { font-size: 0.625rem; color: var(--faint); text-transform: uppercase; letter-spacing: .06em; }
  .cg-check { display: flex; align-items: center; font-size: 0.6875rem; flex-wrap: wrap; gap: 4px 8px; min-width: 0; }
  .cg-check-name { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .cg-check-state { flex: 1; min-width: 0; color: var(--faint); }
  .cg-mark { flex: none; width: 8px; height: 8px; box-sizing: border-box; border-radius: 50%; border: 1.5px solid var(--border-strong); }
  .cg-mark.done { background: var(--ok); border-color: var(--ok); }
  .cg-mark.stale { border: 1.5px dashed var(--warn); }
  .cg-mark.current { border-color: var(--accent); }
  .cg-mark.needs { border-color: var(--warn); background: color-mix(in srgb, var(--warn) 25%, transparent); }
  @media (prefers-reduced-motion: no-preference) {
    .cg-mark.running { animation: cg-blink 1.6s ease-in-out infinite; }
  }
  @keyframes cg-blink { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
</style>
