<script lang="ts">
import { hookRunMode, hookTrigger, type ChatPayload, type HookRunRecord, type TimelineItem } from '@howlness/protocol';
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

$effect(() => {
  const id = runId;
  run = null;
  error = null;
  transcript = null;
  void store.hookRun(id).then(async (found) => {
    run = found;
    if (found.childSessionId) {
      const chat = await api.get<ChatPayload>(`/api/sessions/${found.childSessionId}/chat`).catch(() => null);
      transcript = chat?.items ?? [];
    }
  }).catch((cause) => {
    error = cause instanceof Error ? cause.message : String(cause);
  });
});

const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const cost = (usd: number) => (usd > 0 ? `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(2)}` : '');
const toolLine = (item: Extract<TimelineItem, { kind: 'tool' }>) => `${item.name}: ${item.title}${item.ok === false ? ' (failed)' : ''}`;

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
        <p class="banner banner-error small" role="alert">{error}</p>
      {:else if !run}
        <div class="ws-faint small hr-loading"><Spinner size={11} /> Reading the run…</div>
      {:else}
        <div class="hr-meta">
          <Chip tone={outcomeTone(run.outcome)}>{outcomeLabel(run.outcome)}</Chip>
          <span>{hookTrigger(run.trigger)?.label ?? run.trigger}</span>
          {#if run.runAs}<Chip variant="tag" title={hookRunMode(run.runAs)?.summary}>{hookRunMode(run.runAs)?.label ?? run.runAs}</Chip>{/if}
          {#if run.waited !== undefined}<Chip variant="tag">{run.waited ? 'session waited' : 'ran in the background'}</Chip>{/if}
          {#if run.dry}<Chip variant="tag" tone="info">dry run · nothing applied</Chip>{/if}
          <span class="ws-faint">· {new Date(run.at).toLocaleString()} · {seconds(run.durationMs)}{run.model ? ` · ${run.model}` : ''}{cost(run.costUsd) ? ` · ${cost(run.costUsd)}` : ''}</span>
        </div>
        {#if run.detail}<p class="hr-detail">{run.detail}</p>{/if}
        {#if run.error}<p class="banner banner-warn small">Skipped: {run.error}. A failing hook never blocks the session.</p>{/if}
        {#if run.actions.length}
          <div class="hr-actions"><span class="ws-faint small">Did:</span>{#each run.actions as action (action)}<Chip variant="tag">{action}</Chip>{/each}</div>
        {/if}
        {#if run.decision}
          <section class="hr-section">
            <h4>Decision</h4>
            <pre class="hr-pre">{JSON.stringify(run.decision, null, 2)}</pre>
          </section>
        {/if}
        {#if run.answer}
          <section class="hr-section">
            <h4>{run.prompt ? 'Answer' : 'Command output'}</h4>
            <div class="hr-answer"><Markdown text={run.answer} /></div>
          </section>
        {/if}
        {#if run.prompt}
          <details class="hr-section">
            <summary>Prompt as sent</summary>
            <pre class="hr-pre">{run.prompt}</pre>
          </details>
        {/if}
        {#if run.childSessionId}
          <details class="hr-section" open={!run.answer}>
            <summary>What the hook's session did</summary>
            {#if transcript === null}
              <div class="ws-faint small hr-loading"><Spinner size={11} /> Reading the transcript…</div>
            {:else if transcript.length === 0}
              <p class="ws-faint small">The transcript is no longer kept.</p>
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
        <div class="hr-foot">
          <Button size="sm" icon="pencil" onclick={openHook}>Open the hook</Button>
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .hr-dialog { width: min(720px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
  .hr-body { display: grid; gap: 10px; overflow: auto; }
  .hr-dialog :global(.hl-modal-head) { display: flex; justify-content: space-between; align-items: center; align-self: stretch; gap: 8px; }
  .hr-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .hr-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
  .hr-detail { margin: 0; font-size: 12.5px; }
  .hr-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .hr-section h4, .hr-section summary { margin: 0 0 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); font-weight: 600; cursor: default; }
  .hr-section summary { cursor: pointer; }
  .hr-pre { margin: 0; padding: 8px; background: var(--bg); border: 1px solid var(--border); font: 11.5px var(--mono); white-space: pre-wrap; word-break: break-word; max-height: 260px; overflow: auto; }
  .hr-answer { padding: 6px 8px; border: 1px solid var(--border); background: var(--bg); font-size: 12.5px; }
  .hr-transcript { margin: 0; padding-left: 18px; display: grid; gap: 4px; font-size: 12px; }
  .hr-tool { font: 11.5px var(--mono); color: var(--muted); }
  .hr-error { color: var(--danger, #e06c6c); }
  .hr-loading { display: inline-flex; align-items: center; gap: 6px; }
  .hr-foot { display: flex; justify-content: flex-end; }
</style>
