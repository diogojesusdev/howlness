<script lang="ts">
import type { AttachmentRef, Question } from '@howlness/protocol';
import { MAX_ATTACHMENTS } from '../attachments';
import { answerDraft } from '../drafts.svelte';
import { findSecret } from '../secretDetect';
import { splitQuestionBody } from '../questionBody';
import { store } from '../store.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import Pickers from './Pickers.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  question,
  sessionId,
  onAnswer,
  onDecide,
  onDismiss,
}: {
  question: Question;
  sessionId: string;
  onAnswer: (answer: string, attachments: AttachmentRef[]) => Promise<void> | void;
  onDecide: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
} = $props();

const draft = $derived(answerDraft(sessionId, question.id));
let dragOver = $state(false);
let fileInput = $state<HTMLInputElement | undefined>();
let busy = $state<'answer' | 'decide' | 'dismiss' | null>(null);
// An answer can be attachments with no text, so the timestamp is the reliable flag.
let answered = $derived(!!question.answeredAt);
const content = $derived(splitQuestionBody(question.question));

/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);
const found = $derived(findSecret(draft.text));
const leak = $derived(found && found.value !== notSecret ? found : null);

/** The secret is stored; the answer keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  draft.text = draft.text.split(secret.value).join(`$${name}`);
  notSecret = secret.value;
}

async function addFiles(list: FileList | File[] | null): Promise<void> {
  if (!list || answered || busy) return;
  const current = draft;
  try {
    await current.addFiles(list);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function submit() {
  const current = draft;
  const text = current.text.trim();
  if ((!text && current.attachments.length === 0) || leak || current.uploading || busy) return;
  busy = 'answer';
  try {
    await onAnswer(text, [...current.attachments]);
    current.clear();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function decide() {
  const current = draft;
  busy = 'decide';
  try {
    await onDecide();
    current.clear();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function dismiss() {
  const current = draft;
  busy = 'dismiss';
  try {
    await onDismiss();
    current.clear();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}
</script>

<div class="hl-ask" class:drag={dragOver}
  role="group" aria-label="Question from the agent"
  ondragover={(event) => {
    if (answered) return;
    event.preventDefault();
    dragOver = true;
  }}
  ondragleave={() => (dragOver = false)}
  ondrop={(event) => {
    if (answered) return;
    event.preventDefault();
    dragOver = false;
    void addFiles(event.dataTransfer?.files ?? null);
  }}
  onpaste={(event) => {
    if (answered) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
    }
  }}>
  <div class="hl-ask-tag">
    <Icon name={answered ? 'circle-check' : 'message-circle-question'} size={13} />
    {#if answered}Answered{:else}Question for you{/if}
    {#if question.ref}<span class="ws-faint">· {question.ref}</span>{/if}
  </div>
  {#if question.context}
    <div class="hl-ask-context"><Markdown text={question.context} /></div>
  {/if}
  {#if content.body}
    <div class="hl-ask-context"><Markdown text={content.body} /></div>
  {/if}
  <div class="hl-ask-q"><Markdown text={content.ask} /></div>

  {#if answered}
    <div class="hl-ask-context"><Icon name="check" size={13} /> <strong>Answer:</strong> {question.answer || 'Attachments only'}</div>
    {#if question.answerAttachments?.length}
      <div class="hl-chips">
        <AttachmentChips files={question.answerAttachments} />
      </div>
    {/if}
  {:else}
    {#if question.choices.length > 0}
      <div class="hl-ask-choices" role="radiogroup" aria-label="Choices">
        {#each question.choices as item, index (item.label)}
          <button type="button" role="radio" disabled={busy !== null} aria-checked={draft.choice === index} class="hl-ask-choice" class:on={draft.choice === index}
            onclick={() => { draft.choice = index; draft.text = item.label; }}>
            <span class="hl-ask-choice-head">
              <span class="hl-ask-choice-mark"><Icon name={draft.choice === index ? 'circle-check' : 'circle-dot'} size={14} /></span>
              {item.label}{index === 0 && !/recommended/i.test(item.label) ? ' · recommended' : ''}
            </span>
            {#if item.description}<small>{item.description}</small>{/if}
          </button>
        {/each}
      </div>
    {/if}

    {#if draft.attachments.length > 0 || draft.uploading}
      <div class="hl-chips">
        <AttachmentChips files={draft.attachments} onRemove={(file) => (draft.attachments = draft.attachments.filter((item) => item.id !== file.id))} />
        {#if draft.uploading}<span class="hl-chip"><Spinner size={10} />uploading…</span>{/if}
      </div>
    {/if}
    {#if draft.uploadNote}<div class="hl-ask-note">{draft.uploadNote}</div>{/if}

    <div class="hl-ask-pickers"><Pickers compact answer /></div>

    <div class="hl-ask-row">
      <textarea class="ws-setup-input" disabled={busy !== null} placeholder={question.choices.length ? 'Pick a suggestion to edit it, or type your own answer…' : 'Type an answer…'} bind:value={draft.text}
        onkeydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); } }}></textarea>
      <input bind:this={fileInput} type="file" hidden multiple
        onchange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Attach images or documents" aria-label="Attach images or documents"
        disabled={busy !== null || draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()}>
        {#if draft.uploading}<Spinner size={11} />{:else}<Icon name="paperclip" size={15} />{/if}
      </button>
      <SecretsButton disabled={busy !== null} />
    </div>
    {#if leak}
      {#key leak.value}
        <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
      {/key}
    {/if}

    <div class="hl-ask-actions">
      <button type="button" class="ws-btn-small ws-btn-amber" class:is-busy={busy === 'answer'} disabled={busy !== null || (!draft.text.trim() && draft.attachments.length === 0) || draft.uploading || !!leak} onclick={submit}>
        {#if busy === 'answer'}<Spinner size={11} />{:else}<Icon name="send" size={13} />{/if}
        {busy === 'answer' ? 'Sending…' : 'Send answer'}
      </button>
      <button type="button" class="ws-btn-small" class:is-busy={busy === 'decide'} disabled={busy !== null || draft.uploading} title="Let the agent decide this one and carry on"
        onclick={decide}>
        {#if busy === 'decide'}<Spinner size={11} />{:else}<Icon name="sparkles" size={13} />{/if}
        Let the agent decide
      </button>
      <button type="button" class="ws-btn-tiny" class:is-busy={busy === 'dismiss'} disabled={busy !== null || draft.uploading} title="Dismiss and stop this turn"
        onclick={dismiss}>
        {#if busy === 'dismiss'}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
        Dismiss and stop
      </button>
    </div>
  {/if}
</div>

<style>
  .hl-ask-choice-head { display: flex; align-items: center; gap: 5px; }
  .hl-ask-choice-mark { color: var(--faint); }
  .hl-ask-choice.on .hl-ask-choice-mark { color: var(--warn); }
  .hl-ask-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .hl-ask-pickers { display: flex; min-width: 0; }
  .hl-ask.drag { border-color: var(--primary); }
  .hl-ask-note { font: 11px var(--mono); color: var(--warn); }
</style>
