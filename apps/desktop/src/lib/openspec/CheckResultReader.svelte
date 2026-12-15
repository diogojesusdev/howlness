<script lang="ts">
import type { ChangeReviewDoc, ChangeReviewText, ChatPayload, CheckState } from '@howlness/protocol';
import { api } from '../api';
import { checkAnswerQuote, checkSelectionQuote, checkWholeQuote } from '../checkQuote';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import { fetchChangeReviews, fetchReviewText } from './envApi';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import Spinner from '../components/Spinner.svelte';

/**
 * What a finished check produced, read beside the change instead of opening its session: a Code review's Markdown
 * (one file per repo, when it wrote several the reader lists them and shows the picked one), or the check session's own
 * answer for a check that writes no file (Code quality, SonarQube). Either source can be quoted — a selected range or
 * the whole thing — into the composer.
 *
 * A new component rather than an existing reader: `ArtifactViewer` is bound to one artifact (its etag, editing,
 * preview URLs) and `FileSnippet`/`FileDiff` read files of the workspace, while these live outside it in the change's
 * review folder and arrive from their own endpoint. The quoting, though, is the app's: `store.quoteInto`.
 */
let {
  check,
  scopeId,
  change,
  onClose,
}: {
  check: CheckState;
  scopeId: string;
  change: string;
  onClose: () => void;
} = $props();

/** The review documents of the change, newest first; empty for a check that writes no file. */
let files = $state<ChangeReviewDoc[]>([]);
/** The file being read, and its text. */
let picked = $state<ChangeReviewDoc | null>(null);
let text = $state('');
let loading = $state(true);
let failure = $state<string | null>(null);
/** A check that wrote no file: its session's answer. */
let answer = $state('');
/**
 * Only a Code review run writes documents into the change's review folder; every other check leaves its session's
 * answer. Matched on the stage's name (the engine's stage id), so a check that writes no file still reads correctly.
 */
const usesReviewFiles = $derived(/review/i.test(check.name));
let selection = $state('');
let body = $state<HTMLElement | null>(null);

const source = $derived(picked ? picked.name : answer || files.length ? '' : 'check');
const label = $derived(picked?.repo || picked?.name || '');

async function load(): Promise<void> {
  loading = true;
  failure = null;
  if (!usesReviewFiles) {
    await readAnswer();
    loading = false;
    return;
  }
  try {
    const listing = await fetchChangeReviews(scopeId, change);
    files = listing.reviews;
    if (files[0]) await read(files[0]);
    else await readAnswer();
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    loading = false;
  }
}

async function read(file: ChangeReviewDoc): Promise<void> {
  picked = file;
  selection = '';
  text = '';
  loading = true;
  try {
    const read = await fetchReviewText(scopeId, change, file.name);
    if (picked?.name === file.name) text = read.text;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    loading = false;
  }
}

/** No file: the finished check session's own answer is what it produced. */
async function readAnswer(): Promise<void> {
  picked = null;
  text = '';
  selection = '';
  const sessionId = check.run.kind === 'never' ? null : check.run.sessionId;
  if (!sessionId) return;
  loading = true;
  try {
    const chat = await api.get<ChatPayload>(`/api/sessions/${encodeURIComponent(sessionId)}/chat`);
    const last = [...chat.items].reverse().find((item) => item.kind === 'assistant');
    answer = last && last.kind === 'assistant' ? last.text : '';
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  } finally {
    loading = false;
  }
}

$effect(() => {
  void load();
});

/** The selection inside the document, for "Quote selection". */
function readSelection(): void {
  const picked = window.getSelection();
  if (!picked || picked.rangeCount === 0 || picked.isCollapsed || !body) {
    selection = '';
    return;
  }
  const range = picked.getRangeAt(0);
  selection = body.contains(range.commonAncestorContainer) ? picked.toString().trim() : '';
}

function quote(all: string): void {
  if (!all) return;
  const sessionId = store.sessionId;
  if (!sessionId) {
    store.toast('error', 'Open a session first: a quote goes into that session\'s next message.');
    return;
  }
  const added = store.quoteInto(sessionId, store.scopeId, [all]);
  if (added) store.toast('info', 'Quoted in the next message');
  else store.toast('error', 'The next message already holds as many quotes as it can.');
  if (selection) window.getSelection()?.removeAllRanges();
  selection = '';
}

function quoteWhole(): void {
  quote(picked ? checkWholeQuote(check.name, picked.name, text) : checkAnswerQuote(check.name, answer));
}

function quoteSelection(): void {
  quote(checkSelectionQuote(check.name, picked?.name ?? '', selection));
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (selection) {
    selection = '';
    window.getSelection()?.removeAllRanges();
    return;
  }
  onClose();
}
</script>

<svelte:window onkeydown={onKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="crr-scrim" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="crr-panel" role="dialog" aria-modal="true" aria-label={`What ${check.name} produced`}>
    <header class="crr-head">
      <Icon name="file-text" size={13} />
      <h3>{check.name}</h3>
      {#if picked}
        <span class="ws-faint small">{picked.repo || picked.name} · {new Date(picked.at).toLocaleString()}</span>
        {#if picked.stale}<span class="crr-stale" title={`The code changed after this was written${picked.changedAt ? ` (${new Date(picked.changedAt).toLocaleString()})` : ''}: it may not describe the current code.`}>out of date</span>{/if}
      {:else}
        <span class="ws-faint small">its session's answer: this check wrote no file</span>
      {/if}
      <span class="grow"></span>
      <IconButton quiet icon="x" label="Close the result" onclick={onClose} />
    </header>
    {#if files.length > 1}
      <div class="ws-seg crr-files" role="group" aria-label="Files this check wrote">
        {#each files as file (file.name)}
          <button type="button" aria-pressed={picked?.name === file.name} title={file.stale ? `${file.name}: written before the code changed` : file.name}
            onclick={() => void read(file)}>{file.repo || file.name}{#if file.stale} <span aria-hidden="true">↻</span>{/if}</button>
        {/each}
      </div>
    {/if}
    <!-- Selecting text with the mouse is what offering "Quote selection" listens to; the body is read, not operated. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="crr-body" bind:this={body} onmouseup={readSelection} aria-label={`${check.name} result`}>
      {#if loading}
        <p class="ws-faint small"><Spinner size={11} />Reading…</p>
      {:else if failure}
        <p class="banner banner-error">{failure}</p>
      {:else if picked}
        <Markdown text={text} />
      {:else if answer}
        <pre class="crr-answer">{answer}</pre>
      {:else}
        <p class="ws-faint small">Nothing to show: this run wrote no file and its session left no answer.</p>
      {/if}
    </div>
    <footer class="crr-foot">
      {#if selection}
        <Button size="sm" icon="quote" title="Quote the selected lines into the next message" onclick={quoteSelection}>Quote selection</Button>
      {/if}
      <Button size="sm" icon="quote" disabled={loading || (!text && !answer)}
        title={picked ? 'Quote the whole file into the next message' : "Quote the check's answer into the next message"}
        onclick={quoteWhole}>{picked ? 'Quote the whole file' : 'Quote the answer'}</Button>
      <span class="grow"></span>
      {#if picked}<span class="ws-faint small">Quotes are readable text: the review folder is outside the workspace, so they carry the lines themselves.</span>{/if}
    </footer>
  </div>
</div>

<style>
  .crr-scrim { position: fixed; inset: 0; z-index: 60; background: rgba(12, 10, 9, .62); display: flex; align-items: center; justify-content: center; padding: 24px; }
  .crr-panel { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 8px; width: min(980px, 100%); max-height: 100%; padding: 10px 12px 12px; border: 1px solid var(--border-strong); background: var(--surface); box-shadow: var(--shadow-pop); }
  .crr-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .crr-head h3 { margin: 0; font-size: 13px; font-weight: 700; }
  .crr-stale { font: 10.5px var(--mono); color: var(--warn); border: 1px solid var(--warn); padding: 0 5px; }
  .crr-files { justify-self: start; }
  .crr-files button { display: inline-flex; align-items: center; gap: 4px; padding: 2px 9px; font: 11.5px var(--mono); color: var(--muted); border: 0; background: transparent; cursor: pointer; }
  .crr-files button[aria-pressed="true"] { color: var(--text); background: rgba(217, 164, 65, 0.2); }
  .crr-body { overflow: auto; min-height: 0; padding: 8px 10px; border: 1px solid var(--border); background: #201c19; user-select: text; }
  .crr-body:focus-visible { outline: 1px solid var(--info); outline-offset: 1px; }
  .crr-answer { margin: 0; font: 11.5px/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
  .crr-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .crr-foot .grow { flex: 1; }
</style>
