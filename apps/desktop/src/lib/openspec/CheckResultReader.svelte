<script lang="ts">
import type { ChangeReviewDoc, ChangeReviewText, ChatPayload, CheckState } from '@howlness/protocol';
import { api } from '../api';
import { checkAnswerQuote, checkSelectionQuote, checkWholeQuote } from '../checkQuote';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Select from '../ui/Select.svelte';
import Tab from '../ui/Tab.svelte';
import { tick } from 'svelte';
import { fetchChangeReviews, fetchReviewText } from './envApi';
import { orderReviews, splitReviews, stepReview, type ReviewEntry } from './reviewFiles';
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
let navEl = $state<HTMLElement | null>(null);

function copyName(): void {
  if (!picked) return;
  void navigator.clipboard?.writeText(picked.name).then(() => store.toast('info', 'File name copied'), () => store.toast('error', 'Could not copy the file name'));
}

const source = $derived(picked ? picked.name : answer || files.length ? '' : 'check');
const label = $derived(picked?.repo || picked?.name || '');
/** The review files, newest first, with the labels the reader shows instead of file names. */
const entries = $derived(orderReviews(files));
const split = $derived(splitReviews(entries));
const current = $derived(entries.find((entry) => entry.doc.name === picked?.name) ?? null);
const olderValue = $derived(split.older.some((entry) => entry.doc.name === picked?.name) ? picked!.name : '');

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
    const newest = orderReviews(files)[0];
    if (newest) await read(newest.doc);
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

/** Moves to a newer (-1) or older (+1) review; `focus` keeps the keyboard on the chip it lands on. */
function step(by: number, focus = false): void {
  const next = stepReview(entries, picked?.name ?? null, by);
  if (!next || next.doc.name === picked?.name) return;
  void read(next.doc);
  if (focus) void tick().then(() => navEl?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
}

function onNavKeydown(event: KeyboardEvent): void {
  const by = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (by === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  step(by, true);
}

function onKeydown(event: KeyboardEvent): void {
  const target = event.target as HTMLElement | null;
  const typing = !!target?.closest('input, textarea, [contenteditable="true"]');
  if (!typing && !event.altKey && !event.ctrlKey && !event.metaKey && (event.key === '[' || event.key === ']')) {
    event.preventDefault();
    step(event.key === '[' ? -1 : 1);
    return;
  }
  if (event.key !== 'Escape') return;
  if (selection) {
    selection = '';
    window.getSelection()?.removeAllRanges();
    return;
  }
  onClose();
}
</script>

{#snippet fileTab(entry: ReviewEntry)}
  {@const on = entry.doc.name === picked?.name}
  <Tab variant="sub" role="tab" selected={on} aria-selected={on} tabindex={on ? 0 : -1} class="crr-tab"
    title={`${entry.title}${entry.subtitle ? ` · ${entry.subtitle}` : ''}\n${entry.whenFull}\n${entry.doc.name}${entry.doc.stale ? '\nOut of date: the code changed after it was written' : ''}`}
    onclick={() => void read(entry.doc)}>
    <span class="crr-t">{entry.title}</span>
    {#if entry.when}<span class="crr-w">{entry.when}</span>{/if}
    {#if entry.doc.stale}<span class="crr-dot" role="img" aria-label="out of date"></span>{/if}
  </Tab>
{/snippet}

<svelte:window onkeydown={onKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="crr-scrim" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="crr-panel" role="dialog" aria-modal="true" aria-label={`What ${check.name} produced`}>
    <header class="crr-head">
      <Icon name="file-text" size={13} />
      <h3>{check.name}</h3>
      {#if picked && current}
        <span class="crr-meta" title={`${picked.name} · ${current.whenFull}`}>
          <strong>{current.title}</strong>{#if current.subtitle}<span class="ws-faint">&nbsp;·&nbsp;{current.subtitle}</span>{/if}{#if current.when}<span class="ws-faint">&nbsp;·&nbsp;{current.when}</span>{/if}
        </span>
        {#if entries.length > 1 && current === entries[0]}<Chip tone="ok" title="The most recent review">latest</Chip>{/if}
        {#if picked.stale}<Chip tone="warn" title={`The code changed after this was written${picked.changedAt ? ` (${new Date(picked.changedAt).toLocaleString()})` : ''}: it may not describe the current code.`}>out of date</Chip>{/if}
        <IconButton quiet size="sm" icon="copy" label={`Copy the file name (${picked.name})`} onclick={copyName} />
      {:else}
        <span class="ws-faint small">its session's answer: this check wrote no file</span>
      {/if}
      <span class="grow"></span>
      <IconButton quiet icon="x" label="Close the result" onclick={onClose} />
    </header>
    {#if entries.length > 1}
      <div class="crr-nav" bind:this={navEl}>
        <div class="crr-files" role="tablist" aria-label="Reviews this check wrote, newest first. [ and ] move between them." onkeydown={onNavKeydown}>
          {#each split.recent as entry (entry.doc.name)}
            {@render fileTab(entry)}
          {/each}
        </div>
        {#if split.older.length}
          <div class="crr-older">
            <Select ariaLabel={`Older reviews (${split.older.length})`} placeholder={`Older (${split.older.length})`} searchPlaceholder="Filter older reviews…"
              value={olderValue} options={split.older.map((entry) => ({
                value: entry.doc.name,
                label: `${entry.title}${entry.subtitle ? ` · ${entry.subtitle}` : ''}${entry.doc.stale ? ' · out of date' : ''}`,
                hint: entry.when,
                keywords: entry.doc.name,
              }))} onchange={(name) => { const next = entries.find((entry) => entry.doc.name === name); if (next) void read(next.doc); }} />
          </div>
        {/if}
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
  .crr-panel { display: flex; flex-direction: column; gap: 8px; width: min(980px, 100%); max-height: 100%; padding: 10px 12px 12px; border: 1px solid var(--border-strong); background: var(--surface); box-shadow: var(--shadow-pop); }
  .crr-head { display: flex; align-items: center; gap: 8px; min-width: 0; flex: none; }
  .crr-head h3 { margin: 0; font-size: 13px; font-weight: 700; flex: none; }
  .crr-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text); padding-left: 10px; border-left: 1px solid var(--border-strong); }
  .crr-nav { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 6px 10px; flex: none; border-bottom: 1px solid var(--border-strong); }
  .crr-files { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; flex: 1 1 420px; }
  .crr-files :global(.crr-tab) { min-width: 0; max-width: 240px; gap: 6px; padding: 5px 10px; font-size: 12px; }
  .crr-t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crr-w { flex: none; font: 11px var(--mono); color: var(--faint); }
  .crr-files :global(.crr-tab.active .crr-w) { color: var(--muted); }
  .crr-dot { flex: none; width: 6px; height: 6px; background: var(--warn); }
  .crr-older { flex: 0 1 220px; min-width: 150px; padding-bottom: 4px; }
  .crr-body { overflow: auto; flex: 1 1 auto; min-height: 0; padding: 8px 10px; border: 1px solid var(--border); background: var(--surface-panel); user-select: text; }
  .crr-body:focus-visible { outline: 1px solid var(--info); outline-offset: 1px; }
  .crr-answer { margin: 0; font: 11.5px/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
  .crr-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; flex: none; }
  .crr-foot .grow { flex: 1; }
  .crr-head .grow { flex: 1; }
</style>
