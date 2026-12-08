<script lang="ts">
import type { Question } from '@howlness/protocol';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Spinner from './Spinner.svelte';

let {
  question,
  onAnswer,
  onDecide,
  onDismiss,
}: {
  question: Question;
  onAnswer: (answer: string) => Promise<void> | void;
  onDecide: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
} = $props();

let choice = $state<number | null>(null);
let free = $state('');
let busy = $state<'answer' | 'decide' | 'dismiss' | null>(null);
let answered = $derived(!!question.answer);

const chosen = $derived(choice !== null ? question.choices[choice] : null);

async function submit() {
  const text = free.trim() || chosen?.label || '';
  if (!text) return;
  busy = 'answer';
  try {
    await onAnswer(text);
  } finally {
    busy = null;
  }
}

async function decide() {
  busy = 'decide';
  try {
    await onDecide();
  } finally {
    busy = null;
  }
}

async function dismiss() {
  busy = 'dismiss';
  try {
    await onDismiss();
  } finally {
    busy = null;
  }
}
</script>

<div class="hl-ask" role="group" aria-label="Question from the agent">
  <div class="hl-ask-tag">
    <Icon name={answered ? 'circle-check' : 'message-circle-question'} size={13} />
    {#if answered}Answered{:else}Question for you{/if}
    {#if question.ref}<span class="ws-faint">· {question.ref}</span>{/if}
  </div>
  <div class="hl-ask-q">{question.question}</div>
  {#if question.context}
    <div class="hl-ask-context"><Markdown text={question.context} /></div>
  {/if}

  {#if answered}
    <div class="hl-ask-context"><Icon name="check" size={13} /> <strong>Answer:</strong> {question.answer}</div>
  {:else}
    {#if question.choices.length > 0}
      <div class="hl-ask-choices" role="radiogroup" aria-label="Choices">
        {#each question.choices as item, index (item.label)}
          <button type="button" role="radio" aria-checked={choice === index} class="hl-ask-choice" class:on={choice === index}
            onclick={() => { choice = index; free = ''; }}>
            <span class="hl-ask-choice-head">
              <span class="hl-ask-choice-mark"><Icon name={choice === index ? 'circle-check' : 'circle-dot'} size={14} /></span>
              {item.label}{index === 0 && !/recommended/i.test(item.label) ? ' · recommended' : ''}
            </span>
            {#if item.description}<small>{item.description}</small>{/if}
          </button>
        {/each}
      </div>
    {/if}
    {#if question.allowFreeform}
      <div class="hl-ask-row">
        <textarea class="ws-setup-input" placeholder="Type an answer…" bind:value={free}
          oninput={() => { if (free.trim()) choice = null; }}
          onkeydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); } }}></textarea>
      </div>
    {/if}
    <div class="hl-ask-actions">
      <button type="button" class="ws-btn-small ws-btn-amber" class:is-busy={busy === 'answer'} disabled={busy !== null || (!free.trim() && !chosen)} onclick={submit}>
        {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
        {busy === 'answer' ? 'Sending…' : 'Send answer'}
      </button>
      <button type="button" class="ws-btn-small" class:is-busy={busy === 'decide'} disabled={busy !== null} title="Let the agent decide this one and carry on"
        onclick={decide}>
        {#if busy === 'decide'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
        Let the agent decide
      </button>
      <button type="button" class="ws-btn-tiny" class:is-busy={busy === 'dismiss'} disabled={busy !== null} title="Dismiss and stop this turn"
        onclick={dismiss}>
        {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
        Dismiss and stop
      </button>
    </div>
  {/if}
</div>

<style>
  .hl-ask-choice-head { display: flex; align-items: center; gap: 7px; }
  .hl-ask-choice-mark { color: var(--faint); }
  .hl-ask-choice.on .hl-ask-choice-mark { color: var(--warn); }
  .hl-ask-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
</style>
