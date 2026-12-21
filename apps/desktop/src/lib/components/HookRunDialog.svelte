<script lang="ts">
import { hookAction, hookRunMode, hookTrigger, type HookRunRecord } from '@howlness/protocol';
import { store } from '../store.svelte';
import { fmtContext, fmtCredits } from '../format';
import { formatHookPrompt, hookOutcome, hookResponse } from '../hookRunDetails';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { runId, onClose }: { runId: string; onClose: () => void } = $props();

let run = $state<HookRunRecord | null>(null);
let error = $state<string | null>(null);
let outcomeText = $state<HTMLDivElement | undefined>();
let outcomeContent = $state<HTMLDivElement | undefined>();
let expanded = $state(false);
let overflows = $state(false);
const mode = $derived(run?.runAs && hookRunMode(run.runAs));
const needsRetry = $derived(run?.actions.includes('hold back once'));
const status = $derived(run ? hookOutcome(run.outcome, run.detail) : null);
const response = $derived(run?.prompt && run.answer ? hookResponse(run.answer) : '');
const detail = $derived(run?.detail?.endsWith('…') && run.prompt && !run.dry
  && (run.actions.includes('remind') || run.actions.includes('hold back once'))
  ? run.prompt : run?.detail);

$effect(() => {
  const id = runId;
  let active = true;
  run = null;
  error = null;
  expanded = false;
  void store.hookRun(id).then((found) => {
    if (!active) return;
    run = found;
  }).catch((cause) => {
    if (active) error = cause instanceof Error ? cause.message : String(cause);
  });
  return () => { active = false; };
});

$effect(() => {
  const node = outcomeText;
  const content = outcomeContent;
  if (!node || !content) return;
  const measure = () => {
    const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
    overflows = node.scrollHeight > lineHeight * 6 + 1;
  };
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  observer.observe(content);
  measure();
  return () => observer.disconnect();
});

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const cost = (usd: number) => (usd > 0 ? `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}` : '');
const actionLabel = (action: string) => action === 'remind' ? 'Reminded the session agent'
  : action === 'hold back once' ? 'Asked the agent to address the reminder and retry'
  : hookAction(action)?.label ?? action;

function openHook(): void {
  if (!run) return;
  onClose();
  store.openSettings('app', 'hooks', run.hookId);
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal hr-dialog" role="dialog" aria-modal="true" aria-label="Agentic hook run">
    <header class="hl-modal-head">
      <span class="hr-title"><Icon name="zap" size={14} /> {run?.name ?? 'Agentic hook run'}</span>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body hr-body">
      {#if error}
        <p class="banner banner-error small" role="alert">Could not load the hook run: {error}</p>
      {:else if !run}
        <div class="small hr-help hr-loading"><Spinner size={11} /> Reading the run…</div>
      {:else}
        <section class="hr-outcome hr-section">
          <h4>Outcome</h4>
          <div class="hr-status">
            <Chip class="hr-outcome-chip" tone={needsRetry ? 'info' : status?.tone}>
              <Icon name={needsRetry ? 'clock' : status?.icon ?? 'circle-help'} size={12} />
              {needsRetry ? 'Held for a reminder' : status?.label}
            </Chip>
            {#if run.dry}<Chip tone="info">dry run: no changes applied</Chip>{/if}
          </div>
          <div class:hr-collapsed={!expanded} class="hr-outcome-text" bind:this={outcomeText} id="hook-outcome-text">
            <div bind:this={outcomeContent}>
              {#if response}
                <div class="hr-answer"><Markdown text={response} /></div>
              {:else if run.decision?.reason && run.detail !== 'stopped' && !run.detail?.startsWith('redo limit reached')}
                <p class="hr-detail">{run.decision.reason}</p>
              {:else if detail && detail !== run.error}
                <p class="hr-detail">{detail}</p>
              {/if}
              {#if run.error}
                <p class="banner banner-warn small hr-detail"><strong>Hook error:</strong> {run.error}</p>
                {#if run.outcome === 'failed'}<p class="hr-detail">The session was allowed to continue.</p>{/if}
              {/if}
            </div>
          </div>
          {#if overflows}
            <div><Button size="sm" aria-expanded={expanded} aria-controls="hook-outcome-text" onclick={() => (expanded = !expanded)}>{expanded ? 'Show less' : 'Show more'}</Button></div>
          {/if}
        </section>
        {#if run.answer && !run.prompt}
          <section class="hr-section">
            <h4>Command output</h4>
            <div class="hr-answer"><Markdown text={run.answer} /></div>
          </section>
        {/if}
        <dl class="hr-meta">
          <div>
            <dt>Trigger</dt>
            <dd>{hookTrigger(run.trigger)?.label ?? run.trigger}</dd>
          </div>
          {#if run.waited !== undefined && !run.dry}
            <div>
              <dt>Session execution</dt>
              <dd>{run.waited ? 'Blocked until the hook finished' : 'Continued while the hook ran'}</dd>
            </div>
          {/if}
          {#if run.runAs}
            <div class="hr-wide">
              <dt>Run mode</dt>
              <dd>{mode ? mode.label : run.runAs}</dd>
              {#if mode}<dd class="hr-help">{mode.summary}</dd>{/if}
            </div>
          {/if}
          <div>
            <dt>Run time</dt>
            <dd><time datetime={run.at}>{new Date(run.at).toLocaleString()}</time></dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{seconds(run.durationMs)}</dd>
          </div>
          {#if run.model}
            <div class="hr-wide">
              <dt>Model</dt>
              <dd>{run.model}</dd>
              <dd class="hr-help hr-usage">
                <span>Effort: {run.effort ?? 'not recorded'}</span>
                <span>Context: {run.contextWindow ? `${fmtContext(run.contextWindow)} tokens` : run.contextTier === 'long_context' ? 'long context' : run.contextTier === 'default' ? 'default tier' : 'not recorded'}</span>
                <span>{run.credits == null ? 'Credits: not recorded' : `Spent: ${fmtCredits(run.credits)}`}</span>
              </dd>
            </div>
          {/if}
          {#if cost(run.costUsd)}
            <div>
              <dt>Cost</dt>
              <dd>{cost(run.costUsd)}</dd>
            </div>
          {/if}
        </dl>
        {#if run.actions.length}
          <section class="hr-section">
            <h4>{run.dry ? 'Previewed actions' : 'Actions recorded'}</h4>
            <ul class="hr-actions">{#each run.actions as action}<li>{actionLabel(action)}</li>{/each}</ul>
          </section>
        {/if}
        {#if run.prompt}
          <details class="hr-section">
            <summary>Recorded prompt</summary>
            <pre class="hr-pre">{formatHookPrompt(run.prompt)}</pre>
          </details>
        {/if}
      {/if}
    </div>
    {#if run}
      <footer class="hr-foot">
        <Button size="sm" icon="pencil" onclick={openHook}>Open the hook</Button>
      </footer>
    {/if}
  </div>
</div>

<style>
  .hr-dialog { width: min(720px, 100%); min-width: 0; height: var(--modal-viewer-h); max-height: none; display: flex; flex-direction: column; overflow: hidden; }
  .hr-body { flex: 1 1 0; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; min-width: 0; overflow-x: hidden; overflow-y: auto; overflow-wrap: anywhere; }
  .hr-dialog :global(.hl-modal-head) { display: flex; justify-content: space-between; align-items: center; align-self: stretch; gap: 8px; }
  .hr-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .hr-outcome { display: grid; gap: 6px; padding: 10px 12px; background: var(--surface); border: 1px solid var(--border); }
  .hr-outcome h4 { margin: 0; }
  .hr-status { display: flex; flex-wrap: wrap; gap: 6px; }
  .hr-status :global(.hr-outcome-chip) { display: inline-flex; align-items: center; gap: 4px; }
  .hr-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; margin: 0; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
  .hr-wide { grid-column: 1 / -1; }
  .hr-meta dd { margin: 0; font-size: 13px; }
  .hr-help { color: var(--muted); }
  .hr-meta .hr-help { margin-top: 2px; }
  .hr-usage { display: flex; flex-wrap: wrap; gap: 2px 14px; }
  .hr-outcome-text { min-width: 0; font-size: 13px; line-height: 1.5; }
  .hr-outcome-text.hr-collapsed { max-height: 9em; overflow: hidden; }
  .hr-detail { margin: 0; font-size: 13px; white-space: pre-wrap; }
  .hr-actions { margin: 0; padding-left: 18px; font-size: 13px; }
  .hr-section h4, .hr-section summary, .hr-meta dt { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); font-weight: 600; }
  .hr-section summary { cursor: pointer; min-height: 24px; padding-block: 4px; margin-bottom: 0; }
  .hr-section summary:hover, .hr-section summary:focus-visible { color: var(--text); }
  .hr-section[open] > summary { margin-bottom: 4px; }
  .hr-pre { margin: 0; padding: 8px; background: var(--bg); border: 1px solid var(--border); font: 11.5px var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow-y: auto; }
  .hr-answer { min-width: 0; font-size: 12.5px; }
  .hr-answer :global(pre) { max-width: 100%; white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden; }
  .hr-answer :global(code) { white-space: inherit; overflow-wrap: anywhere; }
  .hr-answer :global(table) { display: block; max-width: 100%; overflow-wrap: anywhere; }
  .hr-loading { display: inline-flex; align-items: center; gap: 6px; }
  .hr-foot { display: flex; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--border); }
  @media (max-width: 420px) {
    .hr-meta { grid-template-columns: minmax(0, 1fr); }
  }
</style>
