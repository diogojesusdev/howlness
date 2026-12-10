<script lang="ts">
import type { ChangeLog, OpenSpecStep } from '@howlness/protocol';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import { fetchChangeLog, onOpenSpecChanged } from './openspec.svelte';

/**
 * MAI Workstation's QuestionLog: the questions the change's sessions asked
 * during one step and what was answered or later decided, one compact row
 * each, in place of the chat (the step's 💬 bubble opens it). A row opens to
 * show why and the session it was asked in.
 */
let { scopeId, change, step, onClose }: { scopeId: string; change: string; step: OpenSpecStep; onClose: () => void } = $props();

let log = $state<ChangeLog | null>(null);
let error = $state<string | null>(null);
let copied = $state(false);

$effect(() => {
  const id = scopeId;
  const name = change;
  let alive = true;
  const load = () => fetchChangeLog(id, name).then((next) => { if (alive) { log = next; error = null; } }, (failure) => {
    if (alive) error = failure instanceof Error ? failure.message : String(failure);
  });
  void load();
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(); }, 400);
  return () => { alive = false; stop(); };
});

const entry = $derived(log?.steps.find((item) => item.step === step) ?? null);
const questions = $derived(entry?.questions ?? []);

async function copy() {
  if (!entry) return;
  try {
    await navigator.clipboard.writeText(entry.markdown);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="ws-qa-pane">
  <div class="ws-setup ws-qa" role="region" aria-label={`${step} questions and answers`}>
    <div class="ws-qa-head">
      <span class="ws-block-label">{step.toUpperCase()} · {questions.length} QUESTION{questions.length === 1 ? '' : 'S'} ANSWERED</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny" disabled={!entry} onclick={() => void copy()} title="Copy the questions and answers as Markdown">{copied ? 'Copied ✓' : 'Copy as Markdown'}</button>
      <button type="button" class="ws-btn-tiny" onclick={onClose} aria-label="Close">✕</button>
    </div>
    {#if error}
      <div class="os-banner err small" role="alert">{error}</div>
    {:else if !log}
      <p class="ws-faint small">Reading the questions…</p>
    {/if}
    <ol class="ws-qa-list">
      {#each questions as question (question.id)}
        <li>
          <details>
            <summary>
              <span class="ws-qa-q">{question.question}</span>
              <span class="ws-qa-a">
                <span aria-hidden="true">↳</span>
                <span class="ws-qa-answer">{question.decision?.text ?? question.answer ?? ''}</span>
                {#if question.decision}<span class="ws-qa-tag" title={question.decision.reason ?? 'A final decision recorded after the answer'}>{question.answer === null ? 'decided' : 'updated'}</span>{/if}
              </span>
            </summary>
            <div class="ws-qa-more">
              {#if question.decision && question.answer !== null}<div class="ws-faint small">Your answer: {question.answer}</div>{/if}
              {#if question.decision?.reason}<div class="ws-faint small">Why: {question.decision.reason}</div>{/if}
              <div class="ws-faint small">
                {question.answeredAt ? `Answered ${fmtTime(question.answeredAt)}` : question.decision ? `Decided ${fmtTime(question.decision.at)}` : ''}
                {#if question.sessionId} · <button type="button" class="ws-link" onclick={() => void store.openSession(scopeId, question.sessionId)}>open session</button>{/if}
              </div>
            </div>
          </details>
        </li>
      {/each}
    </ol>
  </div>
</div>
