<script lang="ts">
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Button from '../ui/Button.svelte';
import type { AttachmentRef, PromptRef } from '@howlness/protocol';
import { MAX_ATTACHMENTS } from '../attachments';
import { dropAttachmentRefs } from '../promptRefs';
import type { RefScope } from '../refInfo.svelte';
import type { InputDraft } from '../drafts.svelte';
import type { Snippet } from 'svelte';
import { quoteLabel } from '../fileQuote';
import { openQuote } from '../openQuote';
import { findSecret } from '../secretDetect';
import { store } from '../store.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import PromptEditor from './PromptEditor.svelte';
import Icon from './Icon.svelte';
import SecretsButton from './SecretsButton.svelte';
import SecretWarning from './SecretWarning.svelte';
import Spinner from './Spinner.svelte';

let {
  placeholder = 'Message the agent… type / to reference files, branches, attachments and more',
  busy = false,
  draft,
  /** The repo or folder the prompt is for, and the session when it exists: references are looked up there. */
  scopeId = null,
  sessionId = null,
  /** Settings that belong to the next prompt (agent, model, permissions…), shown by the attach buttons. */
  controls,
  /** The context meter and the verbose toggle: they sit above the buttons, in the same column, so text never runs behind them. */
  meta,
  onSend,
  onStop,
}: {
  placeholder?: string;
  busy?: boolean;
  draft: InputDraft;
  scopeId?: string | null;
  sessionId?: string | null;
  controls?: Snippet;
  meta?: Snippet;
  onSend: (text: string, attachments: AttachmentRef[], quotes: string[]) => Promise<void> | void;
  onStop?: () => Promise<void> | void;
} = $props();

let dragOver = $state(false);
let area = $state<HTMLElement | undefined>();
let editor = $state<ReturnType<typeof PromptEditor> | undefined>();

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
const found = $derived(findSecret(draft.text));
const leak = $derived(found && found.value !== notSecret ? found : null);

/**
 * Every attachment the prompt may point at: this draft's, and the ones sent earlier in the session (their numbers stay
 * the same, so a later prompt can still say "see image #1").
 */
const known = $derived.by(() => {
  const seen = new Map<string, AttachmentRef>();
  for (const file of draft.attachments) seen.set(file.id, file);
  if (sessionId) {
    for (const item of store.timeline) {
      if (item.kind !== 'user') continue;
      for (const file of item.attachments ?? []) if (file.number && !seen.has(file.id)) seen.set(file.id, file);
    }
  }
  return [...seen.values()];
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

async function submit() {
  const current = draft;
  const value = current.text.trim();
  const sent = { text: current.text, attachments: [...current.attachments], quotes: [...current.quotes] };
  if (!value && sent.attachments.length === 0) return;
  if (sending || leak || current.uploading) return;
  sending = true;
  // The prompt is on screen with the send, not when the engine answers: it goes into the thread, or into the queue
  // while a turn runs (see `store.sendMessage`), so the box empties now. While the agent works the queue panel above
  // offers send-now (interrupt), edit, reorder and remove.
  current.clear();
  try {
    await onSend(value, sent.attachments, sent.quotes);
  } catch {
    // The sender displays the failure; give the prompt back whole, unless the reader already typed the next one.
    if (!current.text.trim() && current.attachments.length === 0) {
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
    <div class="hl-quotes" aria-label="Quoted from the conversation and files">
      {#each draft.quotes as quote, index (quote)}
        {@const shown = quoteLabel(quote)}
        <div class="hl-quote" class:is-file={shown.file || shown.artifact}>
          <span class="hl-quote-mark"><Icon name={shown.artifact ? 'artifact' : shown.file ? 'file-code' : 'quote'} size={12} /></span>
          <button type="button" class="hl-quote-text hl-quote-go" title={`${quote}\n\nClick to go to it`} onclick={() => openQuote(quote)}>{shown.label.length > 160 ? `${shown.label.slice(0, 160)}…` : shown.label}</button>
          <button type="button" class="hl-chip-x" aria-label="Remove quote" title="Remove quote" onclick={() => (draft.quotes = draft.quotes.filter((_, position) => position !== index))}>
            <Icon name="x" size={12} />
          </button>
        </div>
      {/each}
    </div>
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

  <!-- The writing area and the column of things that go with it share one grid, so a typed line wraps where that
       column starts instead of running over and under its buttons; the pickers keep a row of their own under the
       writing area, and the column ends with the meta line above the buttons. -->
  <div class="hl-composer-row">
    <div class="hl-composer-editor">
      <PromptEditor bind:this={editor} bind:el={area} bind:value={draft.text} scope={refScope} {history} placeholder={busy ? 'Message the agent — it will be queued… type / to reference something' : placeholder} label="Message" onsubmit={() => void submit()} />
    </div>

    {#if controls}<div class="hl-composer-pickers">{@render controls()}</div>{/if}

    <!-- The meta line (verbose, the context and compaction readout) closes the column above the buttons: it is read
         before the message goes, and under them it sat past the edge of what the eye takes in. -->
    <div class="hl-composer-end">
      {#if meta}<div class="hl-composer-meta">{@render meta()}</div>{/if}
      <div class="hl-composer-tools-row">
        <div class="hl-composer-tools">
          <input bind:this={fileInput} type="file" hidden multiple onchange={(event) => { void upload(event.currentTarget.files); event.currentTarget.value = ''; }} />
          <IconButton quiet class="hl-composer-tool" icon="paperclip" label="Attach images or documents" disabled={draft.uploading || draft.attachments.length >= MAX_ATTACHMENTS} onclick={() => fileInput?.click()} busy={draft.uploading} />
          <SecretsButton disabled={sending} />
        </div>
        {#if busy && onStop}
          <Button variant="danger" size="md" class={`hl-composer-main ${stopping ? 'is-busy' : ''}`} title="Stop the turn" disabled={stopping} onclick={stop}>
            {#if stopping}<Spinner size={11} />{:else}<Icon name="square" size={11} />{/if}
            {stopping ? 'Stopping…' : 'Stop'}
          </Button>
        {/if}
        <Button variant="send" class={`hl-composer-main ${sending ? 'is-busy' : ''}`} disabled={sending || (!draft.text.trim() && draft.attachments.length === 0) || draft.uploading || !!leak} title={busy ? 'Queue this message; send it now from the queue to interrupt' : 'Send (Enter)'} onclick={submit}>
          {#if sending}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}
          {sending ? 'Sending…' : busy ? 'Queue' : 'Send'}
        </Button>
      </div>
    </div>
  </div>
  {#if leak}
    {#key leak.value}
      <SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />
    {/key}
  {/if}
</div>

<style>
  /* The left edge is only text, so it needs less room than the right, where Send and the pickers end: 4px in,
     8px out, and 2px of bottom gutter. */
  .ws-composer { padding: 8px 8px 2px 4px; gap: 4px; }

  /* The writing area takes the row and the column of buttons ends it, so a typed line never runs over or under
     them. The pickers keep their own row (as wide as the box). The column, top to bottom: the meta line, then the
     paperclip/keys/Send row — the meta is read before the send, so it sits above it. */
  .hl-composer-row {
    display: grid; grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'editor end' 'pickers pickers';
    gap: 6px 8px; align-items: end;
  }
  .hl-composer-editor { grid-area: editor; min-width: 0; }
  .hl-composer-pickers { grid-area: pickers; min-width: 0; display: flex; }
  .hl-composer-end { grid-area: end; justify-self: end; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
  .hl-composer-tools-row { display: flex; align-items: center; gap: 6px; }
  /* `min-width: 0` so a long readout truncates in the column instead of widthening it; `.hl-meta` itself sizes by its
     content (ChatView), which is what keeps the column at the buttons' width. */
  .hl-composer-meta { min-width: 0; max-width: 100%; }
  .hl-composer-tools { display: flex; align-items: center; gap: 6px; flex: none; }
  /* A composer too narrow for a column beside the text: the column (meta, then buttons) drops to its own right-aligned
     line and the pickers take the full width (what the old one-band wrap did). */
  @container (max-width: 560px) {
    .hl-composer-row { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'editor' 'end' 'pickers'; }
  }
  /* A container so a picker's own width cap can read the composer's width (.hl-pickers.compact caps at 100cqw), and the
     box the hairline below is placed in. */
  .ws-composer { container-type: inline-size; position: relative; }
  /* The box has no outline, and its own fill is close to the chat's: a hairline along the top edge, fading out at both
     ends, marks where the composer starts without drawing a box. It is the same in every state — focus is the caret,
     and a dragged file changes nothing about the edge. */
  .ws-composer::before {
    content: ''; position: absolute; top: 0; left: 10%; right: 10%; height: 1px; pointer-events: none;
    background: linear-gradient(to right, transparent, var(--border-strong), transparent);
  }
  /* Stop and Queue/Send share one footprint so the pair does not jump around: the minimum is what the widest
     normal label (Queue) needs, and only a busy label (Stopping…, Sending…) may grow it. They stay small: the width
     they leave is what lets the pickers show their chosen values. */
  .hl-composer-end :global(.hl-composer-main) { box-sizing: border-box; flex: none; width: max-content; min-width: 68px; min-height: 30px; padding: 4px 9px; gap: 5px; font-size: 12px; justify-content: center; }
  /* Attach and secrets match the two-line picker buttons next to them (see .hl-picker-btn min-height). */
  .hl-composer-end :global(.hl-composer-tool), .hl-composer-end :global(.ws-secrets > button) {
    box-sizing: border-box; height: 34px; min-height: 34px; min-width: 28px; padding-inline: 6px;
  }
  .hl-quotes { display: flex; gap: 5px; flex-wrap: wrap; padding-bottom: 2px; }
  .hl-quote {
    display: flex; align-items: center; gap: 6px; max-width: 100%;
    border: 1px solid var(--border-strong); border-left: 2px solid var(--primary);
    background: #241f1b; padding: 3px 7px; font: 11.5px var(--mono); color: var(--muted);
  }
  .hl-quote-go { padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  .hl-quote-go:hover { color: var(--accent); }
  .hl-quote-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 56ch; }
  .hl-quote-mark { color: var(--primary); }
  .hl-quote.is-file { border-left-color: var(--info); }
  .hl-quote.is-file .hl-quote-mark { color: var(--info); }
</style>
