<script lang="ts">
import { onMount } from 'svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Icon from '../components/Icon.svelte';
import type { ClarifyQuestion } from './clarifyQuestions';
import { store } from '../store.svelte';
import { modalFocus } from '../ui/modalFocus';

/**
 * The Clarify questions and answers of a change, in a modal over the page (the same frame as
 * `PrCommentsModal`): the chat the question came from is still there behind it, so reading the
 * answers never replaces the session log. Escape, the backdrop and the ✕ close it; focus goes
 * into the dialog on open and back to the bubble that opened it.
 */
let { questions, onClose }: { questions: ClarifyQuestion[]; onClose: () => void } = $props();
let copied = $state(false);
let dialog = $state<HTMLElement | null>(null);
onMount(() => modalFocus(() => dialog));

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

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal qa-modal" role="dialog" aria-modal="true" aria-label="Clarify questions and answers" tabindex="-1" bind:this={dialog}>
    <header class="hl-modal-head">
      <span><Icon name="messages" size={14} /> Clarify · {questions.length} question{questions.length === 1 ? '' : 's'} answered</span>
      <span class="grow"></span>
      <Button size="sm" onclick={() => void copy()} title="Copy the questions and answers as Markdown">{copied ? 'Copied' : 'Copy as Markdown'}</Button>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body">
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
</div>

<style>
  .qa-modal { height: var(--modal-viewer-h); max-height: none; display: flex; flex-direction: column; min-height: 0; overflow: hidden; }
  .qa-modal .hl-modal-body { flex: 1 1 0; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
  .qa-modal .ws-qa-list { max-height: none; overflow: visible; }
  /* Long answers get the whole width here, wrapped, not cut to one line as in the progress column. */
  .qa-modal .ws-qa-q, .qa-modal .ws-qa-answer { white-space: pre-wrap; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; }
  .ws-qa-list > li { padding: 8px 2px; font-size: 14px; }
</style>
