<script lang="ts">
import Button from '../ui/Button.svelte';
import type { ChangeDetail, ChangeLog } from '@howlness/protocol';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import { fetchChangeLog, onOpenSpecChanged } from './openspec.svelte';
import './extras.css';

/**
 * The questions the change's sessions asked and what was answered or later
 * decided (`record_decision`), by step, and the corrections made after the
 * first implementation (`record_correction`), each with Copy as Markdown to
 * paste in a PR, an issue or a retro. Ported from the legacy tool's
 * QuestionLog and RetroLog.
 */
/** `empty` is shown once the log is read and holds nothing; without it the view renders nothing then. */
let { scopeId, detail, empty }: { scopeId: string; detail: ChangeDetail; empty?: string } = $props();

let log = $state<ChangeLog | null>(null);
let error = $state<string | null>(null);
let copied = $state<string | null>(null);
let shown: string | null = null;

async function load(change: string) {
  try {
    const next = await fetchChangeLog(scopeId, change);
    if (change !== shown) return;
    log = next;
    error = null;
  } catch (failure) {
    if (change === shown) error = failure instanceof Error ? failure.message : String(failure);
  }
}

/** Only the id: a reloaded `detail` of the same change must not blank the log. */
const changeId = $derived(detail.id);
/** The prop as a value: a parent that rebuilds the object it reads it from must not re-run the reset below. */
const scopeKey = $derived(scopeId);

$effect(() => {
  const change = changeId;
  shown = change;
  log = null;
  void load(change);
  // A session that answers or records something re-publishes the change.
  const stop = onOpenSpecChanged(scopeKey, (changed) => { if (!changed || changed === change || changed === detail.name) void load(change); }, 300);
  return () => {
    if (shown === change) shown = null;
    stop();
  };
});

const steps = $derived(log?.steps.filter((step) => step.questions.length) ?? []);
const count = $derived(steps.reduce((sum, step) => sum + step.questions.length, 0));

async function copy(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copied = key;
    setTimeout(() => { if (copied === key) copied = null; }, 1500);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}

const open = (sessionId: string) => { if (sessionId) void store.openSession(scopeId, sessionId); };
</script>

{#if error}
  <div class="os-banner err small" role="alert">Questions: {error}</div>
{:else if log && (count > 0 || log.corrections.length > 0)}
  <section class="os-log" aria-label="Questions and decisions">
    {#if count > 0}
      <div class="os-panel-section">Questions &amp; decisions · {count}</div>
      {#each steps as step (step.step)}
        <div class="os-log-step" role="group" aria-label={`${step.step} questions`}>
          <div class="os-log-step-head">
            <span>{step.step} · {step.questions.length} answered</span>
            <span class="grow"></span>
            <Button size="sm" title="Copy the questions and answers as Markdown" onclick={() => void copy(step.step, step.markdown)}>
              <Icon name={copied === step.step ? 'check' : 'copy'} size={11} />{copied === step.step ? 'Copied' : 'Markdown'}
            </Button>
          </div>
          <ol class="os-log-list">
            {#each step.questions as question (question.id)}
              <li class="os-log-q">
                <details>
                  <summary>
                    <span class="os-log-question">{question.question}</span>
                    <span class="os-log-answer">{question.decision?.text ?? question.answer ?? ''}{#if question.decision}<span class="os-log-tag" title={question.decision.reason ?? 'A decision recorded after the answer'}>{question.answer === null ? 'decision' : 'updated'}</span>{/if}</span>
                  </summary>
                  <div class="os-log-more ws-faint small">
                    {#if question.decision && question.answer !== null}<span>Your answer: {question.answer}</span>{/if}
                    {#if question.decision?.reason}<span>Why: {question.decision.reason}</span>{/if}
                    <span>
                      {question.stage ?? 'No stage'}{question.answeredAt ? ` · answered ${fmtTime(question.answeredAt)}` : question.decision ? ` · decided ${fmtTime(question.decision.at)}` : ''}
                      {#if question.sessionId} · <button type="button" class="os-link small" onclick={() => open(question.sessionId)}>open {question.sessionTitle || 'session'}</button>{/if}
                    </span>
                  </div>
                </details>
              </li>
            {/each}
          </ol>
        </div>
      {/each}
    {/if}
    {#if log.corrections.length > 0}
      <div class="os-log-step" role="group" aria-label="Retro">
        <div class="os-log-step-head">
          <span>Retro · {log.corrections.length} correction{log.corrections.length === 1 ? '' : 's'}</span>
          <span class="grow"></span>
          {#if log.correctionsMarkdown}
            <Button size="sm" title="Copy the corrections as Markdown" onclick={() => void copy('retro', log!.correctionsMarkdown!)}>
              <Icon name={copied === 'retro' ? 'check' : 'copy'} size={11} />{copied === 'retro' ? 'Copied' : 'Markdown'}
            </Button>
          {/if}
        </div>
        <ol class="os-log-list">
          {#each log.corrections as item (item.id)}
            <li class="os-log-correction">
              <strong>{item.summary}</strong>
              <div class="os-log-meta">{item.categoryLabel}{item.stage ? ` · found in ${item.stage}` : ''} · noticed by {item.noticedBy === 'agent' ? 'the agent' : 'you'}</div>
              {#if item.cause}<div class="ws-faint small">Cause: {item.cause}</div>{/if}
              <div class="small">Fix: {item.fix}</div>
              {#if item.files.length}<div class="ws-faint small">{item.files.join(', ')}</div>{/if}
            </li>
          {/each}
        </ol>
      </div>
    {/if}
  </section>
{:else if log && empty}
  <p class="ws-faint small">{empty}</p>
{/if}
