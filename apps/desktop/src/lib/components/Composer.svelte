<script lang="ts">
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import Textarea from '../ui/Textarea.svelte';
import { tick } from 'svelte';
import type { AttachmentRef, MessageQuote, PromptRef } from '@howlness/protocol';
import { sendableQuotes } from '../quoteDraft';
import { knownAttachments, MAX_ATTACHMENTS } from '../attachments';
import { dropAttachmentRefs } from '../promptRefs';
import type { RefScope } from '../refInfo.svelte';
import type { InputDraft } from '../drafts.svelte';
import type { Snippet } from 'svelte';
import { quoteLabel } from '../fileQuote';
import { keyHint } from '../platform';
import { openQuote, quoteIcon } from '../openQuote';
import { findSecret } from '../secretDetect';
import { chatStore } from '../store.svelte';
const store = chatStore();
import AttachmentChips from './AttachmentChips.svelte';
import PromptEditor from './PromptEditor.svelte';
import Icon from './Icon.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  placeholder = 'Message the agent… type / to reference files, branches, attachments and more',
  busy = false,
  canSteer = false,
  canInterrupt = false,
  draft,
  /** The repo or folder the prompt is for, and the session when it exists: references are looked up there. */
  scopeId = null,
  sessionId = null,
  /** Settings that belong to the next prompt (agent, model, permissions…), shown by the attach buttons. */
  controls,
  /** The context meter: it sits above the action buttons, in the right-hand column ending the picker row. */
  meta,
  onSend,
  onStop,
}: {
  placeholder?: string;
  busy?: boolean;
  /** A message sent while busy joins the running turn (Enter); Ctrl+Enter keeps it for after. False: it always waits. */
  canSteer?: boolean;
  canInterrupt?: boolean;
  draft: InputDraft;
  scopeId?: string | null;
  sessionId?: string | null;
  controls?: Snippet;
  meta?: Snippet;
  onSend: (text: string, attachments: AttachmentRef[], quotes: MessageQuote[], mode?: 'queue' | 'steer' | 'interrupt') => Promise<void> | void;
  onStop?: () => Promise<void> | void;
} = $props();

let dragOver = $state(false);
let area = $state<HTMLElement | undefined>();
let editor = $state<ReturnType<typeof PromptEditor> | undefined>();
let strip = $state<HTMLElement | undefined>();

/** Opens the note of a quote in the strip and puts the cursor in it. */
async function noteOn(index: number): Promise<void> {
  const quote = draft.quotes[index];
  if (!quote) return;
  if (quote.note === undefined) quote.note = '';
  await tick();
  strip?.querySelector<HTMLTextAreaElement>(`[data-quote-note="${index}"]`)?.focus();
}

/** A note left empty goes back to the quiet "Add note…" control. */
function noteDone(index: number): void {
  const quote = draft.quotes[index];
  if (quote && !quote.note?.trim()) delete quote.note;
}

function noteKey(event: KeyboardEvent, index: number): void {
  // Enter ends the note and returns to the message; Shift+Enter is a new line in it.
  if ((event.key === 'Enter' && !event.shiftKey && !event.isComposing) || event.key === 'Escape') {
    event.preventDefault();
    noteDone(index);
    editor?.focus();
  }
}

/** The icon of where a quote came from: a file, an artifact, or a passage (the thread, My Notes, a check). */

/** Puts a reference (a quote, usually) into the prompt at the caret, and returns the caret to the box. */
export function insertRef(ref: PromptRef): void {
  editor?.insertRef(ref);
  editor?.focus();
}
let fileInput = $state<HTMLInputElement | undefined>();
let sending = $state(false);
let stopping = $state(false);
/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);

// A likely secret in the text is not sent until it is stored by name or the user
// says it is not one. The value never reaches the engine through this box.
const found = $derived(findSecret([draft.text, ...draft.quotes.map((quote) => quote.note ?? '')].join('\n')));
const leak = $derived(found && found.value !== notSecret ? found : null);

/**
 * Every attachment the prompt may point at: this draft's, the queued prompts' (they are not in the thread yet, but
 * their numbers are final, so a later prompt can already say "see image #2"), and the ones sent earlier in the session
 * (their numbers stay the same too).
 */
const known = $derived.by(() => {
  const mine = !!sessionId && store.sessionId === sessionId;
  return knownAttachments(
    draft.attachments,
    mine ? store.queueItems.flatMap((item) => item.attachments ?? []) : [],
    mine ? store.timeline.flatMap((item) => (item.kind === 'user' ? item.attachments ?? [] : [])) : [],
  );
});
/** The prompts sent in this session, oldest first, for ArrowUp / ArrowDown in the box (a repeat is kept once). */
const history = $derived.by(() => {
  if (!sessionId || store.sessionId !== sessionId) return [];
  const out: string[] = [];
  for (const item of store.timeline) {
    if (item.kind !== 'user' || !item.text.trim()) continue;
    if (out[out.length - 1] !== item.text) out.push(item.text);
  }
  return out;
});
const refScope: RefScope = {
  get scopeId() { return scopeId; },
  get sessionId() { return sessionId; },
  get attachments() { return known; },
};

/**
 * Uploads pictures and files. Each one gets a spot in the prompt text right away, at the caret (or where it was dropped),
 * and the spot turns into the attachment's chip, `#1`, `#2`, …, when its upload is done.
 */
async function upload(list: FileList | File[] | null, point?: { x: number; y: number }): Promise<void> {
  const current = draft;
  const files = list ? [...list] : [];
  if (files.length === 0) return;
  // Reserved from the last file to the first: each one lands in front of the one before, so they read in order.
  const spots: string[] = [];
  for (let index = files.length - 1; index >= 0; index -= 1) spots[index] = editor?.reserveSpot(point) ?? '';
  try {
    await current.addFiles(files, {
      sessionId,
      api: store.api,
      onEach: (index, attachment) => {
        const spot = spots[index];
        if (!spot) return;
        editor?.fillSpot(spot, attachment?.number ? { kind: 'att', id: String(attachment.number) } : null);
      },
    });
    if (current.uploadNote) store.toast('error', current.uploadNote);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    for (const spot of spots) if (spot) editor?.fillSpot(spot, null);
  }
}

async function submit(later = false, interrupt = false) {
  const current = draft;
  const value = current.text.trim();
  const sent = { text: current.text, attachments: [...current.attachments], quotes: $state.snapshot(current.quotes) as MessageQuote[] };
  // Quotes with notes are a message on their own: no other text is needed.
  if (!value && sent.attachments.length === 0 && sent.quotes.length === 0) return;
  if (sending || leak || current.uploading) return;
  sending = true;
  // The prompt is on screen with the send, not when the engine answers: it goes into the thread, or into the panel above
  // while a turn runs (see `store.sendMessage`), so the box empties now. There it can be edited, reordered or removed
  // until the agent reads it.
  current.clear();
  try {
    await onSend(value, sent.attachments, sendableQuotes(sent.quotes), interrupt ? 'interrupt' : canSteer && !later ? 'steer' : 'queue');
  } catch {
    // The sender displays the failure; give the prompt back whole, unless the reader already typed the next one.
    if (!current.text.trim() && current.attachments.length === 0 && current.quotes.length === 0) {
      current.text = sent.text;
      current.attachments = sent.attachments;
      current.quotes = sent.quotes;
    }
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

/** The secret is stored; the text keeps a reference to it instead of the value. */
function stored(name: string) {
  const secret = leak;
  if (!secret) return;
  draft.text = draft.text.split(secret.value).join(`$${name}`);
  draft.quotes = draft.quotes.map((quote) => (quote.note ? { ...quote, note: quote.note.split(secret.value).join(`$${name}`) } : quote));
  notSecret = secret.value;
  editor?.focus();
}
</script>

<div class="ws-composer" class:drag={dragOver}
  role="group" aria-label="Message composer"
  ondragover={(event) => { event.preventDefault(); dragOver = true; }}
  ondragleave={() => (dragOver = false)}
  ondrop={(event) => { event.preventDefault(); dragOver = false; void upload(event.dataTransfer?.files ?? null, { x: event.clientX, y: event.clientY }); }}
  onpaste={(event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (files.length) { event.preventDefault(); void upload(files); }
  }}>
  {#if draft.quotes.length > 0}
    <!-- Every quote of the next message, in the order it was added, each with the user's note on it. -->
    <ol class="hl-quotes" aria-label="Quotes in the next message" bind:this={strip}>
      {#each draft.quotes as quote, index (quote.text)}
        {@const shown = quoteLabel(quote.text)}
        <li class="hl-quote" class:is-file={shown.file || shown.artifact}>
          <div class="hl-quote-head">
            <span class="hl-quote-mark"><Icon name={quoteIcon(quote)} size={12} /></span>
            <Button quiet size="sm" class={`hl-quote-go${shown.file ? ' is-path' : ''}`} title={`${quote.text.length > 600 ? `${quote.text.slice(0, 600)}…` : quote.text}\n\nClick to go to it`} onclick={() => openQuote(quote)}><span class="hl-quote-label">{shown.label.length > 160 ? `${shown.label.slice(0, 160)}…` : shown.label}</span></Button>
            {#if quote.note === undefined}
              <Button quiet size="sm" class="hl-quote-add" icon="message-square-plus" title="Write what you want the agent to know about this quote" onclick={() => void noteOn(index)}>Add note…</Button>
            {/if}
            <IconButton bare size="sm" icon="x" label="Remove quote" class="hl-quote-x" onclick={() => (draft.quotes = draft.quotes.filter((_, position) => position !== index))} />
          </div>
          {#if quote.note !== undefined}
            <Textarea class="hl-quote-note" rows={1} autosize minRows={1} maxRows={6} bind:value={quote.note} data-quote-note={index}
              placeholder="Your note on this quote" aria-label={`Your note on quote ${index + 1}`}
              onblur={() => noteDone(index)} onkeydown={(event: KeyboardEvent) => noteKey(event, index)} />
          {/if}
        </li>
      {/each}
    </ol>
  {/if}

  {#if draft.attachments.length > 0 || draft.uploading}
    <div class="hl-chips">
      <AttachmentChips files={draft.attachments} onRemove={(file) => {
        draft.attachments = draft.attachments.filter((a) => a.id !== file.id);
        // A reference to an attachment that is gone would only point at nothing.
        if (file.number) draft.text = dropAttachmentRefs(draft.text, file.number);
      }} />
      {#if draft.uploading}<Chip><Spinner size={10} />uploading…</Chip>{/if}
    </div>
  {/if}

  <!-- Two rows: the writing area with the meta (context and compaction readout) at its right, then the
       pickers with the attach/key tools and Stop/Queue ending the same line. -->
  <div class="hl-composer-row">
    <div class="hl-composer-editor">
      <PromptEditor bind:this={editor} bind:el={area} bind:value={draft.text} scope={refScope} {history} placeholder={!busy ? placeholder : canSteer ? keyHint('Message the agent while it works… Ctrl+Enter sends it after this turn') : 'Message the agent — it will be queued… type / to reference something'} label="Message" onsubmit={(later) => void submit(later)} />
    </div>

    {#if meta}<div class="hl-composer-meta">{@render meta()}</div>{/if}

    <!-- The buttons end the picker row, aligned with the prompt settings on the left; the tools stay beside them. -->
    <div class="hl-composer-end">
      <div class="hl-composer-tools">
        <input bind:this={fileInput} type="file" hidden multiple onchange={(event) => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }} />
        <IconButton quiet class="hl-composer-tool" action="attach" label="Attach images or documents" disabled={draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()} busy={draft.uploading} />
        <SecretsButton disabled={sending} />
      </div>
      <div class="hl-composer-actions">
        {#if busy && canInterrupt && (draft.text.trim() || draft.quotes.length || draft.attachments.length)}
          <Button size="sm" disabled={sending || stopping || draft.uploading || !!leak}
            title="Stop this Copilot turn and continue with your new instructions" onclick={() => void submit(false, true)}>
            Interrupt and continue
          </Button>
        {/if}
        {#if busy && onStop}
          <Button variant="danger" size="md" class={`hl-composer-main ${stopping ? 'is-busy' : ''}`} title="Stop the turn" disabled={stopping} onclick={stop}>
            {#if stopping}<Spinner size={11} />{:else}<Icon name="square" size={11} />{/if}
            {stopping ? 'Stopping…' : 'Stop'}
          </Button>
        {/if}
        <Button variant="primary" class={`hl-composer-main ${sending ? 'is-busy' : ''}`} disabled={sending || (!draft.text.trim() && draft.attachments.length === 0 && draft.quotes.length === 0) || draft.uploading || !!leak} title={!busy ? 'Send (Enter)' : canSteer ? keyHint('Send without stopping the agent (Enter). To send it after this turn instead: Ctrl+Enter') : 'Queue this message; send it now from the queue to interrupt'} onclick={() => void submit()}>
          {#if sending}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}
          {sending ? 'Sending…' : busy && !canSteer ? 'Queue' : 'Send'}
        </Button>
      </div>
    </div>
    {#if controls}<div class="hl-composer-pickers">{@render controls()}</div>{/if}
  </div>
  {#if leak}
    {#key leak.value}
      <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
    {/key}
  {/if}
</div>

<style>
  .ws-composer { padding: 10px 8px 2px 4px; gap: 4px; }

  /* Two rows: the writing area with the meta (context readout) at its right, then the pickers on the left
     with the attach/key tools and Stop/Queue ending the line. The meta starts at the top border, not after the
     editor, so no empty band sits above it. */
  .hl-composer-row {
    display: grid; grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'editor meta' 'pickers end';
    gap: 4px 8px; align-items: end;
  }
  .hl-composer-editor { grid-area: editor; min-width: 0; align-self: stretch; --prompt-editor-padding: 1px; }
  .hl-composer-pickers { grid-area: pickers; min-width: 0; display: flex; }
  .hl-composer-meta { grid-area: meta; justify-self: end; align-self: start; min-width: 0; max-width: 100%; }
  .hl-composer-end { grid-area: end; justify-self: end; display: flex; align-items: flex-end; gap: 6px; flex: none; min-width: 0; }
  .hl-composer-tools { display: flex; align-items: center; gap: 6px; flex: none; }
  .hl-composer-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px; }
  /* Too narrow for a meta column beside the editor: move the meta back above the buttons and let the pickers span
     both rows, so the editor gets the full width again and its placeholder never runs under the controls. */
  @container (max-width: 560px) {
    .hl-composer-row { grid-template-areas: 'editor editor' 'pickers meta' 'pickers end'; }
  }
  /* A container so a picker's own width cap can read the composer's width (.hl-pickers.compact caps at 100cqw). */
  .ws-composer { container-type: inline-size; position: relative; }
  /* Stop and Queue/Send share one footprint so the pair does not jump around: the minimum is what the widest
     normal label (Queue) needs, and only a busy label (Stopping…, Sending…) may grow it. They stay small: the width
     they leave is what lets the pickers show their chosen values. */
  .hl-composer-end :global(.hl-composer-main) { box-sizing: border-box; flex: none; width: max-content; min-width: 68px; min-height: 30px; padding: 4px 9px; gap: 5px; font-size: var(--type-hint); justify-content: center; }
  /* Attach and secrets match the two-line picker buttons next to them (see .hl-picker-btn min-height). */
  .hl-composer-end :global(.hl-composer-tool), .hl-composer-end :global(.ws-secrets .ws-secrets-btn) {
    box-sizing: border-box; height: 34px; min-height: 34px; min-width: 28px; padding-inline: 6px;
  }
  /* One row per quote, stacked: the passage on one cut line, the note (when there is one) under it. A long list
     scrolls inside the strip so the message box stays in view. */
  .hl-quotes { list-style: none; margin: 0; padding: 0 0 2px; display: flex; flex-direction: column; gap: 4px; max-height: 38vh; overflow-y: auto; }
  .hl-quote {
    display: flex; flex-direction: column; gap: 2px; min-width: 0;
    border: 1px solid var(--border-strong); border-left: 2px solid var(--primary);
    background: var(--surface-field); padding: 2px 4px 2px 7px; color: var(--muted);
  }
  .hl-quote-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-quote-mark { color: var(--primary); display: inline-flex; flex: none; }
  .hl-quote.is-file { border-left-color: var(--info); }
  .hl-quote.is-file .hl-quote-mark { color: var(--info); }
  /* The passage is a link back to its source, not a box: muted text that takes the accent on hover. */
  .hl-quote-head :global(.hl-quote-go) {
    flex: 0 1 auto; min-width: 0; min-height: 0; height: auto; padding: 1px 0; border-color: transparent; background: transparent;
    color: var(--muted); font-size: var(--type-hint); justify-content: flex-start; text-align: left;
  }
  .hl-quote-head :global(.hl-quote-go) { overflow: hidden; white-space: nowrap; }
  .hl-quote-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-quote-head :global(.hl-quote-go.is-path) { font-family: var(--mono); font-size: var(--type-code); }
  .hl-quote-head :global(.hl-quote-go:hover) { color: var(--accent); background: transparent; border-color: transparent; }
  .hl-quote-head :global(.hl-quote-add) { flex: none; margin-left: auto; color: var(--muted); }
  .hl-quote-head :global(.hl-quote-x) { flex: none; margin-left: auto; }
  .hl-quote-head :global(.hl-quote-add + .hl-quote-x) { margin-left: 0; }
  .hl-quote :global(.hl-quote-note) {
    display: block; box-sizing: border-box; width: calc(100% - 12px); margin: 0 0 2px 12px; padding: 2px 6px;
    font: inherit; font-size: var(--type-control); color: var(--text); background: transparent; border: 1px solid transparent;
  }
  .hl-quote :global(.hl-quote-note:hover) { border-color: var(--border); }
  .hl-quote :global(.hl-quote-note:focus) { border-color: var(--primary); background: var(--surface); }
</style>
