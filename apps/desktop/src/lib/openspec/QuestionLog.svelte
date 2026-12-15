<script lang="ts">
import Button from '../ui/Button.svelte';
import type { ClarifyQuestion } from './clarifyQuestions';
import { store } from '../store.svelte';

let { questions, onClose }: { questions: ClarifyQuestion[]; onClose: () => void } = $props();
let copied = $state(false);

async function copy() {
  try {
    const markdown = questions.map(({ question, answer }) => `**Q:** ${question}\n\n**A:** ${answer}`).join('\n\n');
    await navigator.clipboard.writeText(markdown);
    copied = true;
    setTimeout(() => (copied = false), 1500);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="ws-qa-pane">
  <div class="ws-setup ws-qa" role="region" aria-label="Clarify questions and answers">
    <div class="ws-qa-head">
      <span class="ws-block-label">CLARIFY · {questions.length} QUESTION{questions.length === 1 ? '' : 'S'} ANSWERED</span>
      <span class="grow"></span>
      <Button size="sm" onclick={() => void copy()} title="Copy the questions and answers as Markdown">{copied ? 'Copied' : 'Copy as Markdown'}</Button>
      <Button size="sm" onclick={onClose} aria-label="Close">✕</Button>
    </div>
    <ol class="ws-qa-list">
      {#each questions as { question, answer }}
        <li>
          <div class="ws-qa-q">{question}</div>
          <div class="ws-qa-a">
            <span aria-hidden="true">↳</span>
            <span class="ws-qa-answer">{answer}</span>
          </div>
        </li>
      {/each}
    </ol>
  </div>
</div>

<style>
  .ws-qa-list > li { padding: 8px 2px; font-size: 14px; }
  .ws-qa-q, .ws-qa-answer { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
