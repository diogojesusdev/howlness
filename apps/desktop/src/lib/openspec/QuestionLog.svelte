<script lang="ts">
import Dialog from '../ui/Dialog.svelte';
import IconButton from '../ui/IconButton.svelte';
import type { ClarifyQuestion } from './clarifyQuestions';
import { store } from '../store.svelte';

/**
 * The Clarify questions and answers of a change, in a modal over the page (the same frame as
 * `PrCommentsModal`): the chat the question came from is still there behind it, so reading the
 * answers never replaces the session log. Escape, the backdrop and the ✕ close it; focus goes
 * into the dialog on open and back to the bubble that opened it.
 */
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

<Dialog viewer title={`Clarify · ${questions.length} question${questions.length === 1 ? '' : 's'} answered`} label="Clarify questions and answers" icon="message-circle-question" class="qa-modal" onclose={onClose}>
  {#snippet head()}
    <IconButton quiet icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy the questions and answers as Markdown'} onclick={() => void copy()} />
  {/snippet}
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
</Dialog>

<style>
  :global(.qa-modal) .ws-qa-list { max-height: none; overflow: visible; }
  /* Long answers get the whole width here, wrapped, not cut to one line as in the progress column. */
  :global(.qa-modal) .ws-qa-q, :global(.qa-modal) .ws-qa-answer { white-space: pre-wrap; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; }
  .ws-qa-list > li { padding: 8px 2px; font-size: var(--type-control); }
</style>
