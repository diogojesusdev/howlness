<script lang="ts">
import type { AttachmentRef, Question } from '@howlness/protocol';
import { MAX_ATTACHMENTS, uploadAttachments } from '../attachments';
import { findSecret } from '../secretDetect';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  question,
  onAnswer,
  onDecide,
  onDismiss,
}: {
  question: Question;
  onAnswer: (answer: string, attachments: AttachmentRef[]) => Promise<void> | void;
  onDecide: () => Promise<void> | void;
  onDismiss: () => Promise<void> | void;
} = $props();

let choice = $state<number | null>(null);
let free = $state('');
let attachments = $state<AttachmentRef[]>([]);
let uploading = $state(false);
let uploadNote = $state('');
let dragOver = $state(false);
let fileInput = $state<HTMLInputElement | undefined>();
let busy = $state<'answer' | 'decide' | 'dismiss' | null>(null);
// An answer can be attachments with no text, so the timestamp is the reliable flag.
let answered = $derived(!!question.answeredAt);

const chosen = $derived(choice !== null ? question.choices[choice] : null);
/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);
const found = $derived(findSecret(free));
const leak = $derived(found && found.value !== notSecret ? found : null);

/** The secret is stored; the answer keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  free = free.split(secret.value).join(`$${name}`);
  notSecret = secret.value;
}

const attachmentIcon = (kind: AttachmentRef['kind']) => (kind === 'image' ? 'image' : kind === 'document' ? 'file-text' : 'file');

let uploads: Promise<void> = Promise.resolve();

function addFiles(list: FileList | File[] | null): Promise<void> {
  if (!list || answered) return uploads;
  const files = [...list];
  // Queue the uploads: a second drop while the first is in flight must not
  // overwrite the attachments the first one is about to add.
  uploads = uploads.then(async () => {
    uploading = true;
    uploadNote = '';
    try {
      const result = await uploadAttachments(files, attachments);
      attachments = result.attachments;
      uploadNote = result.rejected.join(' · ');
    } finally {
      uploading = false;
    }
  }).catch(() => undefined);
  return uploads;
}

async function submit() {
  const text = free.trim() || chosen?.label || '';
  if ((!text && attachments.length === 0) || leak) return;
  busy = 'answer';
  try {
    await onAnswer(text, attachments);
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
  <div class="hl-ask-q">{question.question}</div>
  {#if question.context}
    <div class="hl-ask-context"><Markdown text={question.context} /></div>
  {/if}

  {#if answered}
    <div class="hl-ask-context"><Icon name="check" size={13} /> <strong>Answer:</strong> {question.answer || 'Attachments only'}</div>
    {#if question.answerAttachments?.length}
      <div class="hl-chips">
        {#each question.answerAttachments as file (file.id)}
          <span class="hl-chip" class:info={file.kind === 'image'} title={`${file.name} · ${file.mime}`}>
            <Icon name={attachmentIcon(file.kind)} size={12} />{file.name}
          </span>
        {/each}
      </div>
    {/if}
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

    {#if attachments.length > 0 || uploading}
      <div class="hl-chips">
        {#each attachments as file (file.id)}
          <span class="hl-chip" class:info={file.kind === 'image'} title={`${file.name} · ${file.mime}`}>
            <Icon name={attachmentIcon(file.kind)} size={12} />{file.name}
            <button type="button" class="hl-chip-x" aria-label={`Remove ${file.name}`} title={`Remove ${file.name}`}
              onclick={() => (attachments = attachments.filter((item) => item.id !== file.id))}>
              <Icon name="x" size={12} />
            </button>
          </span>
        {/each}
        {#if uploading}<span class="hl-chip"><Spinner size={10} />uploading…</span>{/if}
      </div>
    {/if}
    {#if uploadNote}<div class="hl-ask-note">{uploadNote}</div>{/if}

    <div class="hl-ask-row">
      {#if question.allowFreeform}
        <textarea class="ws-setup-input" placeholder="Type an answer…" bind:value={free}
          oninput={() => { if (free.trim()) choice = null; }}
          onkeydown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submit(); } }}></textarea>
      {/if}
      <input bind:this={fileInput} type="file" hidden multiple
        onchange={(event) => { void addFiles(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Attach images or documents" aria-label="Attach images or documents"
        disabled={uploading || attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()}>
        {#if uploading}<Spinner size={11} />{:else}<Icon name="paperclip" size={15} />{/if}
      </button>
      <SecretsButton disabled={busy !== null} />
    </div>
    {#if leak}
      {#key leak.value}
        <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
      {/key}
    {/if}

    <div class="hl-ask-actions">
      <button type="button" class="ws-btn-small ws-btn-amber" class:is-busy={busy === 'answer'} disabled={busy !== null || (!free.trim() && !chosen && attachments.length === 0) || !!leak} onclick={submit}>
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
  .hl-ask.drag { border-color: var(--primary); }
  .hl-ask-note { font: 11px var(--mono); color: var(--warn); }
</style>
