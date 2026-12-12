<script lang="ts">
import Textarea from '../ui/Textarea.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import type { AttachmentRef } from '@howlness/protocol';
import { MAX_ATTACHMENTS } from '../attachments';
import type { InputDraft } from '../drafts.svelte';
import type { Snippet } from 'svelte';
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
  draft,
  /** Settings that belong to the next prompt (agent, model, permissions…), shown by the attach buttons. */
  controls,
  onSend,
  onStop,
}: {
  placeholder?: string;
  busy?: boolean;
  /** Not usable now (an agent question waits for an answer): dimmed and inert. */
  disabled?: boolean;
  draft: InputDraft;
  controls?: Snippet;
  onSend: (text: string, attachments: AttachmentRef[], quotes: string[]) => Promise<void> | void;
  onStop?: () => Promise<void> | void;
} = $props();

let dragOver = $state(false);
let area = $state<HTMLTextAreaElement | undefined>();
let fileInput = $state<HTMLInputElement | undefined>();
let sending = $state(false);
let stopping = $state(false);
/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);

// A likely secret in the text is not sent until it is stored by name or the user
// says it is not one. The value never reaches the engine through this box.
const found = $derived(findSecret(draft.text));
const leak = $derived(found && found.value !== notSecret ? found : null);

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
  void draft.text;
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

async function upload(list: FileList | File[] | null): Promise<void> {
  const current = draft;
  try {
    await current.addFiles(list);
    if (current.uploadNote) store.toast('error', current.uploadNote);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function submit() {
  const current = draft;
  const value = current.text.trim();
  const originalText = current.text;
  const attachments = [...current.attachments];
  const quotes = [...current.quotes];
  if (disabled || (!value && attachments.length === 0)) return;
  if (sending || leak || current.uploading) return;
  sending = true;
  try {
    // While the agent works the engine queues the message; the queue panel above
    // offers send-now (interrupt), edit, reorder and remove.
    await onSend(value, attachments, quotes);
    if (current.text === originalText) current.text = '';
    current.attachments = current.attachments.filter((item) => !attachments.some((sent) => sent.id === item.id));
    current.quotes = current.quotes.filter((item) => !quotes.includes(item));
  } catch {
    // The sender displays the failure; keep the draft intact.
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
  draft.text = draft.text.split(secret.value).join(`$${name}`);
  notSecret = secret.value;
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
  {#if draft.quotes.length > 0}
    <div class="hl-quotes" aria-label="Quoted from the conversation and files">
      {#each draft.quotes as quote, index (quote)}
        {@const shown = quoteLabel(quote)}
        <div class="hl-quote" class:is-file={shown.file || shown.artifact}>
          <span class="hl-quote-mark"><Icon name={shown.artifact ? 'artifact' : shown.file ? 'file-code' : 'quote'} size={12} /></span>
          <span class="hl-quote-text" title={quote}>{shown.label.length > 160 ? `${shown.label.slice(0, 160)}…` : shown.label}</span>
          <button type="button" class="hl-chip-x" aria-label="Remove quote" title="Remove quote" onclick={() => (draft.quotes = draft.quotes.filter((_, position) => position !== index))}>
            <Icon name="x" size={12} />
          </button>
        </div>
      {/each}
    </div>
  {/if}

  {#if draft.attachments.length > 0 || draft.uploading}
    <div class="hl-chips">
      <AttachmentChips files={draft.attachments} onRemove={(file) => (draft.attachments = draft.attachments.filter((a) => a.id !== file.id))} />
      {#if draft.uploading}<Chip><Spinner size={10} />uploading…</Chip>{/if}
    </div>
  {/if}

  <div class="hl-composer-row">
    <Textarea bind:el={area} bind:value={draft.text} placeholder={disabled ? 'Answer the agent’s question above first…' : busy ? 'Message the agent — it will be queued…' : placeholder} rows={1} spellcheck="true" aria-label="Message" onkeydown={keydown} />

    <div class="hl-composer-actions">
      <input bind:this={fileInput} type="file" hidden multiple onchange={(event) => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }} />
      <IconButton class="hl-composer-tool" icon="paperclip" label="Attach images or documents" disabled={draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()} busy={draft.uploading} />
      <SecretsButton disabled={sending} />
      {#if controls}<div class="hl-composer-pickers">{@render controls()}</div>{/if}
      <span class="hl-composer-actions-spacer"></span>
      {#if busy && onStop}
        <Button variant="danger" size="md" class={`hl-composer-main ${stopping ? 'is-busy' : ''}`} title="Stop the turn" disabled={stopping} onclick={stop}>
          {#if stopping}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
          {stopping ? 'Stopping…' : 'Stop'}
        </Button>
      {/if}
      <Button variant="send" class={`hl-composer-main ${sending ? 'is-busy' : ''}`} disabled={sending || (!draft.text.trim() && draft.attachments.length === 0) || draft.uploading || !!leak} title={busy ? 'Queue this message; send it now from the queue to interrupt' : 'Send (Enter)'} onclick={submit}>
        {#if sending}<Spinner size={13} />{:else}<Icon name="send" size={14} />{/if}
        {sending ? 'Sending…' : busy ? 'Queue' : 'Send'}
      </Button>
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
  .hl-composer-row :global(textarea),
  .hl-composer-row :global(textarea:focus) {
    width: 100%;
    resize: none;
    background: transparent;
    border: 0;
    box-shadow: none;
    outline: none;
    color: var(--text);
    font: var(--chat-prompt-size)/1.5 var(--chat);
    padding: 4px 0;
    max-height: 70vh;
    overflow-y: hidden;
  }
  .hl-composer-actions { display: flex; gap: 6px; align-items: center; }
  .hl-composer-actions-spacer { flex: 1; }
  /* Stop and Queue/Send share one footprint so the pair does not jump around */
  .hl-composer-actions :global(.hl-composer-main) { box-sizing: border-box; width: 116px; min-height: 36px; padding-inline: 10px; justify-content: center; }
  /* Attach and secrets match the two-line picker buttons next to them (see .hl-picker-btn min-height). */
  .hl-composer-actions :global(.hl-composer-tool), .hl-composer-actions :global(.ws-secrets > button) {
    box-sizing: border-box; height: 34px; min-height: 34px; min-width: 34px;
  }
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
