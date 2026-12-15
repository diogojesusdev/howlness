<script lang="ts">
import { hookAction, hookRunMode, hookTrigger, type ChatPayload, type HookRunRecord, type TimelineItem } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import { outcomeLabel, outcomeTone } from '../hooks';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let { runId, onClose }: { runId: string; onClose: () => void } = $props();

let run = $state<HookRunRecord | null>(null);
let error = $state<string | null>(null);
let transcript = $state<TimelineItem[] | null>(null);
let transcriptError = $state<string | null>(null);
const mode = $derived(run?.runAs && hookRunMode(run.runAs));
const needsRetry = $derived(run?.actions.includes('hold back once'));

$effect(() => {
  const id = runId;
  let active = true;
  run = null;
  error = null;
  transcript = null;
  transcriptError = null;
  void store.hookRun(id).then(async (found) => {
    if (!active) return;
    run = found;
    if (found.childSessionId) {
      try {
        const chat = await api.get<ChatPayload>(`/api/sessions/${found.childSessionId}/chat`);
        if (active) transcript = chat.items.filter((item) => item.kind === 'tool' || item.kind === 'assistant' || item.kind === 'error');
      } catch {
        if (active) transcriptError = 'Could not load the hook session transcript.';
      }
    }
  }).catch((cause) => {
    if (active) error = cause instanceof Error ? cause.message : String(cause);
  });
  return () => { active = false; };
});

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const cost = (usd: number) => (usd > 0 ? `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}` : '');
const toolLine = (item: Extract<TimelineItem, { kind: 'tool' }>) => `${item.name}: ${item.title}${item.ok === false ? ' (failed)' : ''}`;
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
            <Chip tone={needsRetry ? 'info' : outcomeTone(run.outcome)}>{needsRetry ? 'paused for a reminder' : run.outcome === 'failed' ? 'hook failed' : outcomeLabel(run.outcome)}</Chip>
            {#if run.dry}<Chip tone="info">dry run: no changes applied</Chip>{/if}
          </div>
          {#if run.detail && run.detail !== run.error}<p class="hr-detail">{run.detail}</p>{/if}
          {#if run.error}
            <p class="banner banner-warn small hr-detail"><strong>Hook error:</strong> {run.error}</p>
            {#if run.outcome === 'failed'}<p class="hr-detail">The session was allowed to continue.</p>{/if}
          {/if}
        </section>
        {#if run.answer}
          <section class="hr-section">
            <h4>{run.prompt ? 'Hook response' : 'Command output'}</h4>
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
              <dt>Did the session wait?</dt>
              <dd>{run.waited ? 'Yes, it waited for the hook.' : 'No, it continued without waiting.'}</dd>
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
            <div>
              <dt>Model</dt>
              <dd>{run.model}</dd>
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
            <pre class="hr-pre">{run.prompt}</pre>
          </details>
        {/if}
        {#if run.decision}
          <details class="hr-section">
            <summary>Recorded decision (JSON)</summary>
            <pre class="hr-pre">{JSON.stringify(run.decision, null, 2)}</pre>
          </details>
        {/if}
        {#if run.childSessionId}
          <details class="hr-section" open={!run.answer}>
            <summary>Hook session transcript</summary>
            {#if transcriptError}
              <p class="banner banner-warn small">{transcriptError}</p>
            {:else if transcript === null}
              <div class="small hr-help hr-loading"><Spinner size={11} /> Reading the transcript…</div>
            {:else if transcript.length === 0}
              <p class="small hr-help">No activity was recorded in the transcript.</p>
            {:else}
              <ol class="hr-transcript">
                {#each transcript as item (item.id)}
                  {#if item.kind === 'tool'}
                    <li class="hr-step hr-tool"><Icon name="terminal" size={11} /> {toolLine(item)}</li>
                  {:else if item.kind === 'assistant'}
                    <li class="hr-step"><Markdown text={item.text} /></li>
                  {:else if item.kind === 'error'}
                    <li class="hr-step hr-error">{item.text}</li>
                  {/if}
                {/each}
              </ol>
            {/if}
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
  .hr-dialog { width: min(720px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
  .hr-body { display: grid; gap: 14px; overflow: auto; overflow-wrap: anywhere; }
  .hr-dialog :global(.hl-modal-head) { display: flex; justify-content: space-between; align-items: center; align-self: stretch; gap: 8px; }
  .hr-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .hr-outcome { display: grid; gap: 6px; padding: 10px 12px; background: var(--surface); border: 1px solid var(--border); }
  .hr-outcome h4 { margin: 0; }
  .hr-status { display: flex; flex-wrap: wrap; gap: 6px; }
  .hr-status :global(.hl-chip) { color: var(--text); }
  .hr-meta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; margin: 0; padding-bottom: 12px; border-bottom: 1px solid var(--border); }
  .hr-wide { grid-column: 1 / -1; }
  .hr-meta dd { margin: 0; font-size: 13px; }
  .hr-help { color: var(--muted); }
  .hr-meta .hr-help { margin-top: 2px; }
  .hr-detail { margin: 0; font-size: 13px; }
  .hr-actions { margin: 0; padding-left: 18px; font-size: 13px; }
  .hr-section h4, .hr-section summary, .hr-meta dt { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); font-weight: 600; }
  .hr-section summary { cursor: pointer; min-height: 24px; padding-block: 4px; margin-bottom: 0; }
  .hr-section summary:hover, .hr-section summary:focus-visible { color: var(--text); }
  .hr-section[open] > summary { margin-bottom: 4px; }
  .hr-pre { margin: 0; padding: 8px; background: var(--bg); border: 1px solid var(--border); font: 11.5px var(--mono); white-space: pre-wrap; word-break: break-word; max-height: 260px; overflow: auto; }
  .hr-answer { padding: 6px 8px; border: 1px solid var(--border); background: var(--bg); font-size: 12.5px; }
  .hr-transcript { margin: 0; padding-left: 18px; display: grid; gap: 4px; font-size: 12px; }
  .hr-tool { font: 11.5px var(--mono); color: var(--muted); }
  .hr-error { color: var(--danger, #e06c6c); }
  .hr-loading { display: inline-flex; align-items: center; gap: 6px; }
  .hr-foot { display: flex; justify-content: flex-end; padding: 10px 14px; border-top: 1px solid var(--border); }
  @media (max-width: 420px) {
    .hr-meta { grid-template-columns: minmax(0, 1fr); }
  }
</style>
