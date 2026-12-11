<script lang="ts">
import type { AttachmentRef } from '@howlness/protocol';
import { MAX_ATTACHMENTS, uploadAttachments } from '../attachments';
import { quoteLabel } from '../fileQuote';
import { findSecret } from '../secretDetect';
import { store } from '../store.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import Icon from './Icon.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  placeholder = 'Message the agent…',
  busy = false,
  disabled = false,
  initial = '',
  onSend,
  onStop,
  onDraftChange,
}: {
  placeholder?: string;
  busy?: boolean;
  /** Not usable now (an agent question waits for an answer): dimmed and inert. */
  disabled?: boolean;
  initial?: string;
  onSend: (text: string, attachments: AttachmentRef[], quotes: string[]) => Promise<void> | void;
  onStop?: () => Promise<void> | void;
  onDraftChange?: (text: string) => void;
} = $props();

let text = $state(initial);
let attachments = $state<AttachmentRef[]>([]);
let uploading = $state(false);
let dragOver = $state(false);
let area = $state<HTMLTextAreaElement | undefined>();
let fileInput = $state<HTMLInputElement | undefined>();
let sending = $state(false);
let stopping = $state(false);
let lastInitial = initial;
/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);

// A likely secret in the text is not sent until it is stored by name or the user
// says it is not one. The value never reaches the engine through this box.
const found = $derived(findSecret(text));
const leak = $derived(found && found.value !== notSecret ? found : null);

// "Edit and resend" hands the cancelled prompt back to the composer.
$effect(() => {
  if (initial !== lastInitial) {
    lastInitial = initial;
    text = initial;
    if (area) area.focus();
  }
});

/** Fit the box to its text: all of it shows, up to 70% of the window, and only then does it scroll. */
function fit() {
  if (!area) return;
  area.style.height = 'auto';
  const cap = Math.round(window.innerHeight * 0.7);
  area.style.height = `${Math.min(area.scrollHeight, cap)}px`;
  area.style.overflowY = area.scrollHeight > cap ? 'auto' : 'hidden';
}

// Reading `text` re-runs this when the text changes: typing, paste, edit-and-resend, clearing on send.
$effect(() => {
  void text;
  fit();
});

// A new width re-wraps the text, so the height has to follow the window and panel size too.
$effect(() => {
  if (!area) return;
  let width = area.clientWidth;
  const observer = new ResizeObserver(() => {
    if (area && area.clientWidth !== width) {
      width = area.clientWidth;
      fit();
    }
  });
  observer.observe(area);
  return () => observer.disconnect();
});

let uploads: Promise<void> = Promise.resolve();

function upload(list: FileList | File[] | null): Promise<void> {
  if (!list) return uploads;
  const files = [...list];
  // Queue the uploads: a second drop while the first is in flight must not
  // overwrite the attachments the first one is about to add.
  uploads = uploads.then(async () => {
    uploading = true;
    try {
      const result = await uploadAttachments(files, attachments);
      attachments = result.attachments;
      if (result.rejected.length) store.toast('error', result.rejected.join(' · '));
    } finally {
      uploading = false;
    }
  }).catch(() => undefined);
  return uploads;
}

async function submit() {
  const value = text.trim();
  const quotes = [...store.quotes];
  if (disabled || (!value && attachments.length === 0)) return;
  if (sending || leak) return;
  sending = true;
  try {
    // While the agent works the engine queues the message; the queue panel above
    // offers send-now (interrupt), edit, reorder and remove.
    await onSend(value, attachments, quotes);
    text = '';
    attachments = [];
    store.clearQuotes();
    onDraftChange?.('');
  } finally {
    sending = false;
  }
}

async function stop() {
  if (!onStop || stopping) return;
  stopping = true;
  try {
    await onStop();
  } finally {
    stopping = false;
  }
}

function keydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void submit();
  }
}

/** The secret is stored; the text keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  text = text.split(secret.value).join(`$${name}`);
  notSecret = secret.value;
  onDraftChange?.(text);
  if (area) area.focus();
}
</script>

<div class="ws-composer" class:drag={dragOver} class:is-disabled={disabled} inert={disabled}
  role="group" aria-label="Message composer"
  ondragover={(event) => { event.preventDefault(); dragOver = true; }}
  ondragleave={() => (dragOver = false)}
  ondrop={(event) => { event.preventDefault(); dragOver = false; void upload(event.dataTransfer?.files ?? null); }}
  onpaste={(event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) { event.preventDefault(); void upload(files); }
  }}>
  {#if store.quotes.length > 0}
    <div class="hl-quotes" aria-label="Quoted from the conversation and files">
      {#each store.quotes as quote, index (quote)}
        {@const shown = quoteLabel(quote)}
        <div class="hl-quote" class:is-file={shown.file || shown.artifact}>
          <span class="hl-quote-mark"><Icon name={shown.artifact ? 'artifact' : shown.file ? 'file-code' : 'quote'} size={12} /></span>
          <span class="hl-quote-text" title={quote}>{shown.label.length > 160 ? `${shown.label.slice(0, 160)}…` : shown.label}</span>
          <button type="button" class="hl-chip-x" aria-label="Remove quote" title="Remove quote" onclick={() => store.removeQuote(index)}>
            <Icon name="x" size={12} />
          </button>
        </div>
      {/each}
    </div>
  {/if}

  {#if attachments.length > 0 || uploading}
    <div class="hl-chips">
      <AttachmentChips files={attachments} onRemove={(file) => (attachments = attachments.filter((a) => a.id !== file.id))} />
      {#if uploading}<span class="hl-chip"><Spinner size={10} />uploading…</span>{/if}
    </div>
  {/if}

  <div class="hl-composer-row">
    <textarea bind:this={area} bind:value={text} placeholder={disabled ? 'Answer the agent’s question above first…' : busy ? 'Message the agent — it will be queued…' : placeholder}
      rows="1" spellcheck="true" aria-label="Message"
      oninput={(event) => { text = event.currentTarget.value; onDraftChange?.(text); }}
      onkeydown={keydown}></textarea>

    <div class="hl-composer-actions">
      <input bind:this={fileInput} type="file" hidden multiple onchange={(event) => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Attach images or documents" aria-label="Attach images or documents"
        disabled={uploading || attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()}>
        {#if uploading}<Spinner size={11} />{:else}<Icon name="paperclip" size={15} />{/if}
      </button>
      <SecretsButton disabled={sending} />
      <span class="hl-composer-actions-spacer"></span>
      {#if busy && onStop}
        <button type="button" class="ws-btn-small ws-btn-danger" class:is-busy={stopping} title="Stop the turn" disabled={stopping} onclick={stop}>
          {#if stopping}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
          {stopping ? 'Stopping…' : 'Stop'}
        </button>
      {/if}
      <button type="button" class="ws-btn-send" class:is-busy={sending} disabled={sending || (!text.trim() && attachments.length === 0) || uploading || !!leak}
        title={busy ? 'Queue this message; send it now from the queue to interrupt' : 'Send (Enter)'} onclick={submit}>
        {#if sending}<Spinner size={13} />{:else}<Icon name="send" size={14} />{/if}
        {sending ? 'Sending…' : busy ? 'Queue' : 'Send'}
      </button>
    </div>
  </div>
  {#if leak}
    {#key leak.value}
      <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
    {/key}
  {/if}
</div>

<style>
  .ws-composer { padding: 14px 12px 10px; gap: 6px; transition: border-color .15s, box-shadow .15s; }
  .ws-composer:focus-within { border-color: var(--primary); box-shadow: 0 0 0 1px color-mix(in srgb, var(--primary) 45%, transparent); }
  .hl-composer-row { display: grid; gap: 10px; }
  .hl-composer-row textarea,
  .hl-composer-row textarea:focus {
    width: 100%;
    resize: none;
    background: transparent;
    border: 0;
    box-shadow: none;
    outline: none;
    color: var(--text);
    font: 13.5px/1.5 var(--chat);
    padding: 4px 0;
    max-height: 70vh;
    overflow-y: hidden;
  }
  .hl-composer-actions { display: flex; gap: 6px; align-items: center; }
  .hl-composer-actions-spacer { flex: 1; }
  .hl-composer-actions :global(.ws-secrets-pop) { left: 0; right: auto; }
  .ws-composer.drag { border-color: var(--primary); }
  .ws-composer.is-disabled { opacity: .4; filter: grayscale(.4); cursor: not-allowed; }
  .hl-quotes { display: flex; gap: 5px; flex-wrap: wrap; padding-bottom: 2px; }
  .hl-quote {
    display: flex; align-items: center; gap: 6px; max-width: 100%;
    border: 1px solid var(--border-strong); border-left: 2px solid var(--primary);
    background: #241f1b; padding: 3px 7px; font: 11.5px var(--mono); color: var(--muted);
  }
  .hl-quote-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 56ch; }
  .hl-quote-mark { color: var(--primary); }
  .hl-quote.is-file { border-left-color: var(--info); }
  .hl-quote.is-file .hl-quote-mark { color: var(--info); }
</style>
