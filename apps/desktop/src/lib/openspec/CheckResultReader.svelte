<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
import Dialog from '../ui/Dialog.svelte';
import { checkIdOf, parseCombinedReport, sectionsToFix, type ChangeReviewDoc, type ChatPayload, type CheckState, type CombinedReport, type ReviewCodeState } from '@howlness/protocol';
import { api } from '../api';
import { checkAnswerQuote, checkSelectionQuote, checkWholeQuote } from '../checkQuote';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import { tick, untrack } from 'svelte';
import { fetchChangeReviews, fetchReviewText } from './envApi';
import { CHECKS_FILE, E2E_FILE, groupReviews, orderReviews, provenance, reviewSession, shortSha, stepReview, type Provenance, type ReviewEntry, type ReviewGroup } from './reviewFiles';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import ChecksHandoffDialog from '../components/ChecksHandoffDialog.svelte';

/**
 * What a finished check produced, read beside the change instead of opening its session: a reporting check's Markdown
 * (Code review writes one file per repo and E2E Validation its `e2e.md`, in the change's review folder; when it wrote
 * several the reader lists them and shows the picked one), or the check session's own answer for a check that writes no
 * file (Code quality, SonarQube). A check that ran in a Checks session (ADR-0090) shows its own section of the combined
 * report (`checks-*.md`), the whole report a click away, and hands its findings to a persona session that fixes them. Either source can be quoted — a selected range or the whole thing — into the composer.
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
/** Where each repo of the change stands now, to set beside the commit a review was written on. */
let codeNow = $state<ReviewCodeState[]>([]);
/** The file being read, and its text. */
let picked = $state<ChangeReviewDoc | null>(null);
let text = $state('');
let loading = $state(true);
let failure = $state<string | null>(null);
/** A check that wrote no file: its session's answer. */
let answer = $state('');
/** A check that ran in a Checks session: the combined report it is part of, its file name, and the review folder. */
let combined = $state<CombinedReport | null>(null);
let combinedName = $state('');
let folder = $state('');
/** The combined report shown whole, instead of only this check's section. */
let whole = $state(false);
let handingOff = $state(false);
const section = $derived(combined?.sections.find((item) => item.id === checkIdOf(check.name) || item.name.toLowerCase() === check.name.toLowerCase()) ?? null);
/** What the body shows of a combined report: this check's section, or the whole file. */
const combinedText = $derived(combined && section && !whole ? section.body : text);
const fixable = $derived(combined ? sectionsToFix(combined) : []);
/**
 * The checks that write documents into the change's review folder: Code review (one file per repo) and E2E Validation
 * (`e2e.md`); every other check leaves its session's answer. Matched on the stage's name (the engine's stage id).
 */
const usesReviewFiles = $derived(/review|e2e/i.test(check.name));
/** E2E Validation reads its own `e2e.md`; a review reads the per-repo files and never that report. */
const isOwnFile = (file: ChangeReviewDoc): boolean => !CHECKS_FILE.test(file.name) && (/e2e/i.test(check.name) ? E2E_FILE.test(file.name) : !E2E_FILE.test(file.name));
let selection = $state('');
let body = $state<HTMLElement | null>(null);
let navEl = $state<HTMLElement | null>(null);

function copyName(): void {
  if (!picked) return;
  void navigator.clipboard?.writeText(picked.name).then(() => store.toast('info', 'File name copied'), () => store.toast('error', 'Could not copy the file name'));
}

/** The review files, newest first, with the labels the reader shows instead of file names. */
const entries = $derived(orderReviews(files));
/** One group per code repo, newest first inside it: the first review of a group is the current one, the rest were replaced. */
const groups = $derived(groupReviews(entries));
/** The order the list is drawn in, which `[` and `]` and the arrow keys follow. */
const shownOrder = $derived(groups.flatMap((group) => group.entries));
const current = $derived(entries.find((entry) => entry.doc.name === picked?.name) ?? null);
/** The code the open review was written on, per repo, against where those repos are now. */
const prov = $derived(picked ? provenance(picked, codeNow) : []);
const currentGroup = $derived(groups.find((group) => group.entries.some((entry) => entry.doc.name === picked?.name)) ?? null);
/** The sessions, to find the one that wrote the newest review of each repo (null once it is deleted). */
const sessions = $derived(store.app?.sessions ?? []);
/** Older reviews of a repo fold away after this many, unless the picked one is among them. */
const SHOWN_PER_REPO = 3;
let unfolded = $state<Record<string, boolean>>({});

/**
 * The props as values: the window coming back into view refreshes the app's state, which hands this component a new
 * `check` object (and a new `detail` behind `change`). An effect reading those would start over each time and put up
 * "Reading…" over a document that did not change. Only what the reader is about restarts it.
 */
const readKey = $derived(`${scopeId}\n${change}\n${check.name}`);
let seq = 0;

/**
 * Reads the reviews. The first read shows "Reading…". A background read (the window coming back) shows nothing: it
 * swaps in the new list, or the new text of the open review, only when it differs from what is on screen.
 */
async function load(background = false): Promise<void> {
  // A quiet read never cancels the first one (it would leave "Reading…" up); a first read or a pick cancels a quiet one.
  if (background && loading) return;
  const mine = background ? seq : ++seq;
  if (!background) {
    loading = true;
    failure = null;
  }
  try {
    const report = check.result?.report;
    if (report) {
      const [listing, result] = await Promise.all([fetchChangeReviews(scopeId, change), fetchReviewText(scopeId, change, report)]);
      if (mine !== seq) return;
      folder = listing.folder;
      combinedName = report;
      if (result.text !== text) {
        text = result.text;
        combined = parseCombinedReport(result.text);
      }
      return;
    }
    if (!usesReviewFiles) {
      const next = await fetchAnswer();
      if (mine !== seq) return;
      if (next !== answer) answer = next;
      return;
    }
    const listing = await fetchChangeReviews(scopeId, change);
    if (mine !== seq) return;
    const listed = listing.reviews.filter(isOwnFile);
    if (JSON.stringify(listed) !== JSON.stringify(files)) files = listed;
    const now = listing.code ?? [];
    if (JSON.stringify(now) !== JSON.stringify(codeNow)) codeNow = now;
    if (background) {
      const open = picked ? files.find((file) => file.name === picked!.name) : null;
      if (open) await read(open, true);
      return;
    }
    const newest = orderReviews(files)[0];
    if (newest) await read(newest.doc);
    else {
      const next = await fetchAnswer();
      if (mine === seq) answer = next;
    }
  } catch (error) {
    if (!background && mine === seq) failure = error instanceof Error ? error.message : String(error);
  } finally {
    if (!background && mine === seq) loading = false;
  }
}

async function read(file: ChangeReviewDoc, background = false): Promise<void> {
  if (!background) {
    picked = file;
    selection = '';
    text = '';
    loading = true;
  }
  try {
    const result = await fetchReviewText(scopeId, change, file.name);
    if (picked?.name !== file.name) return;
    if (result.text !== text) text = result.text;
    // The listing may say it went out of date (or no longer): keep the open file's facts in step without redrawing the text.
    if (background && JSON.stringify(picked) !== JSON.stringify(file)) picked = file;
  } catch (error) {
    if (!background) failure = error instanceof Error ? error.message : String(error);
  } finally {
    if (!background) loading = false;
  }
}

/** A check that wrote no file: its finished session's own answer is what it produced. */
async function fetchAnswer(): Promise<string> {
  const sessionId = check.run.kind === 'never' ? null : check.run.sessionId;
  if (!sessionId) return '';
  const chat = await api.get<ChatPayload>(`/api/sessions/${encodeURIComponent(sessionId)}/chat`);
  const last = [...chat.items].reverse().find((item) => item.kind === 'assistant');
  return last && last.kind === 'assistant' ? last.text : '';
}

$effect(() => {
  void readKey;
  untrack(() => void load());
});

// Coming back to the window: look again, quietly. It rarely changes while the reader is open.
function refreshInBackground(): void {
  if (!document.hidden) void load(true);
}

/** The commit a review of one repo was written on, for its row: "a1b2c3d", with a "+" when uncommitted work was on it. */
function rowSha(entry: ReviewEntry): { text: string; title: string } | null {
  const code = entry.doc.run?.code ?? [];
  if (code.length !== 1) return null;
  const state = code[0]!;
  if (!state.commit) return null;
  return {
    text: `${shortSha(state.commit)}${state.dirty ? '+' : ''}`,
    title: state.dirty ? `Written on commit ${shortSha(state.commit)} with ${state.dirty} uncommitted file${state.dirty === 1 ? '' : 's'}` : `Written on commit ${shortSha(state.commit)}`,
  };
}

/** Opens the session that wrote a review and leaves the reader, which sits over the chat. */
function goToSession(sessionId: string): void {
  void store.openSession(scopeId, sessionId);
  onClose();
}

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
  if (combinedName) quote(checkWholeQuote(check.name, combinedName, combinedText));
  else quote(picked ? checkWholeQuote(check.name, picked.name, text) : checkAnswerQuote(check.name, answer));
}

function quoteSelection(): void {
  quote(checkSelectionQuote(check.name, picked?.name ?? combinedName, selection));
}

/** Where the combined report lives on disk, for the session the findings go to. */
const combinedPath = $derived(combinedName && folder ? `${folder}${folder.includes('\\') ? '\\' : '/'}${combinedName}` : combinedName);

/** Moves to a newer (-1) or older (+1) review; `focus` keeps the keyboard on the chip it lands on. */
function step(by: number, focus = false): void {
  const next = stepReview(shownOrder, picked?.name ?? null, by);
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
  // Escape drops the selection first; with none, the dialog takes the key and closes.
  if (event.key === 'Escape' && selection) {
    event.preventDefault();
    selection = '';
    window.getSelection()?.removeAllRanges();
  }
}
</script>

{#snippet commitStatus(item: Provenance)}
  {#if item.movedTo}
    <Chip tone="warn" title="The repo has new commits since this review: it may not describe the current code.">now at {shortSha(item.movedTo)}{item.dirtyNow ? ` + ${item.dirtyNow} uncommitted` : ''}</Chip>
  {:else if item.dirtyNow}
    <Chip tone="warn" title="The repo has uncommitted changes now.">{item.dirtyNow} uncommitted now</Chip>
  {:else}
    <Chip tone="ok" title="The repo is still on this commit, with nothing uncommitted.">same as the repo now</Chip>
  {/if}
{/snippet}

{#snippet reviewRow(group: ReviewGroup, entry: ReviewEntry, index: number)}
  {@const on = entry.doc.name === picked?.name}
  {@const newest = index === 0}
  {@const writer = newest ? reviewSession(sessions, entry.doc, scopeId, change) : null}
  {@const sha = rowSha(entry)}
  <div class="crr-rowline">
    <button type="button" role="tab" class="crr-row" class:on class:old={!newest} aria-selected={on} tabindex={on ? 0 : -1}
      title={`${entry.title}${entry.subtitle ? ` · ${entry.subtitle}` : ''}\n${entry.whenFull}\n${entry.doc.name}${newest ? '' : `\nReplaced by a newer review of ${group.title}`}${newest && entry.doc.stale ? '\nOut of date: the code changed after it was written' : ''}`}
      onclick={() => void read(entry.doc)}>
      <span class="crr-w">{entry.when || entry.doc.name}</span>
      {#if sha}<span class="crr-sha" title={sha.title}>{sha.text}</span>{/if}
      {#if newest && group.entries.length > 1}<span class="crr-latest">latest</span>{/if}
      {#if newest && entry.doc.stale}<span class="crr-dot" role="img" aria-label="out of date"></span>{/if}
    </button>
    {#if writer}
      <IconButton quiet size="sm" action="open-session" label={`Go to the session that wrote this ${group.title} review`} onclick={() => goToSession(writer.id)} />
    {/if}
  </div>
{/snippet}

<svelte:window onkeydowncapture={onKeydown} onfocus={refreshInBackground} />
<svelte:document onvisibilitychange={refreshInBackground} />

<Dialog viewer title={check.name} label={`What ${check.name} produced`} icon="file-text" width={980} class="crr-panel" bodyClass="crr-modal-body" closeLabel="Close the result" onclose={onClose}>
  {#snippet head()}
    <div class="crr-head">
      {#if picked && current}
        <span class="crr-meta" title={`${picked.name} · ${current.whenFull}`}>
          <strong>{current.title}</strong>{#if current.subtitle}<span class="ws-faint">&nbsp;·&nbsp;{current.subtitle}</span>{/if}{#if current.when}<span class="ws-faint">&nbsp;·&nbsp;{current.when}</span>{/if}
        </span>
        {#if currentGroup && current === currentGroup.entries[0]}
          {#if currentGroup.entries.length > 1}<Chip tone="ok" title={`The most recent review of ${currentGroup.title}`}>latest</Chip>{/if}
          {#if picked.stale}<Chip tone="warn" title={`The code changed after this was written${picked.changedAt ? ` (${new Date(picked.changedAt).toLocaleString()})` : ''}: it may not describe the current code.`}>out of date</Chip>{/if}
        {:else if currentGroup}
          <Chip title={`A newer review of ${currentGroup.title} replaced this one`}>replaced</Chip>
        {/if}
        <IconButton quiet size="sm" action="copy" label={`Copy the file name (${picked.name})`} onclick={copyName} />
      {:else if combinedName}
        <span class="crr-meta" data-tip={combinedPath}><strong>{whole || !section ? 'Combined report' : 'Its part of the combined report'}</strong><span class="ws-faint">&nbsp;·&nbsp;{combinedName}</span></span>
        <IconButton quiet size="sm" action="copy" label={`Copy the file name (${combinedName})`} onclick={() => void navigator.clipboard?.writeText(combinedName).then(() => store.toast('info', 'File name copied'))} />
      {:else if !loading && !check.result?.report}
        <span class="ws-faint small">its session's answer: this check wrote no file</span>
      {/if}
    </div>
  {/snippet}
    {#if prov.length}
      <!-- Which code this review describes: the commit (and what was uncommitted on it), against where the repo is now. -->
      <div class="crr-prov" role="note" aria-label="The code this review was written on">
        <Icon name="git-commit" size={12} />
        {#each prov as item (item.name)}
          <span class="crr-prov-item">
            {#if prov.length > 1}<strong>{item.name}</strong>{:else}<span class="ws-faint">Written on</span>{/if}
            <code title={item.commit ?? 'The repo had no commit yet'}>{item.commit ? shortSha(item.commit) : 'no commit'}</code>
            {#if item.branch}<span class="ws-faint">on {item.branch}</span>{/if}
            {#if item.dirty}
              <Chip tone="warn" title={`In no commit when it was written: ${item.dirtyFiles.join(', ')}${item.dirty > item.dirtyFiles.length ? `, and ${item.dirty - item.dirtyFiles.length} more` : ''}`}>+ {item.dirty} uncommitted</Chip>
            {/if}
            {@render commitStatus(item)}
          </span>
        {/each}
      </div>
    {/if}
    <div class="crr-main">
      {#if entries.length > 1}
        <!-- One block per code repo, its reviews newest first: only the first is current, the older ones are struck through. -->
        <nav class="crr-rail" bind:this={navEl}>
          <div role="tablist" aria-orientation="vertical" aria-label="Reviews this check wrote, by repo, newest first. [ and ] move between them." onkeydown={onNavKeydown}>
            {#each groups as group (group.key)}
              {@const folded = group.entries.length > SHOWN_PER_REPO + 1 && !unfolded[group.key] && !group.entries.slice(SHOWN_PER_REPO).some((entry) => entry.doc.name === picked?.name)}
              {@const listed = folded ? group.entries.slice(0, SHOWN_PER_REPO) : group.entries}
              <section class="crr-group" aria-label={group.title}>
                <h4 class="crr-repo" title={group.subtitle ? `${group.title} · ${group.subtitle}` : group.title}>
                  <span class="crr-repo-name">{group.title}</span>{#if group.subtitle}<span class="crr-repo-sub">{group.subtitle}</span>{/if}
                </h4>
                {#each listed as entry, index (entry.doc.name)}
                  {@render reviewRow(group, entry, index)}
                {/each}
                {#if folded}
                  <button type="button" class="crr-more" onclick={() => (unfolded = { ...unfolded, [group.key]: true })}>{group.entries.length - SHOWN_PER_REPO} older</button>
                {/if}
              </section>
            {/each}
          </div>
        </nav>
      {/if}
      <!-- Selecting text with the mouse is what offering "Quote selection" listens to; the body is read, not operated. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="crr-body" bind:this={body} onmouseup={readSelection} aria-label={`${check.name} result`}>
        {#if loading}
          <Loading what="the result" />
        {:else if failure}
          <p class="banner banner-error">{failure}</p>
        {:else if combinedName}
          <!-- github: the report's marker comments and its <details> block render as HTML, not as source. -->
          <Markdown github text={combinedText} />
        {:else if picked}
          <Markdown text={text} />
        {:else if answer}
          <pre class="crr-answer">{answer}</pre>
        {:else}
          <EmptyState line>Nothing to show: this run wrote no file and its session left no answer.</EmptyState>
        {/if}
      </div>
    </div>
  {#snippet footer()}
      {#if combined && section}
        <Button quiet title={whole ? `Show only what ${check.name} found` : 'Show what every check of this run found'} onclick={() => (whole = !whole)}>{whole ? `Show only ${check.name}` : 'Show the whole report'}</Button>
      {/if}
      <span class="grow ws-faint small">{#if picked || combinedName}Quotes are readable text: the review folder is outside the workspace, so they carry the lines themselves.{/if}</span>
      {#if selection}
        <Button action="quote" title="Quote the selected lines into the next message" onclick={quoteSelection}>Quote selection</Button>
      {/if}
      <Button icon="quote" disabled={loading || (!text && !answer)}
        title={picked ? 'Quote the whole file into the next message' : "Quote the check's answer into the next message"}
        onclick={quoteWhole}>{combinedName ? (whole || !section ? 'Quote the whole report' : `Quote ${check.name}`) : picked ? 'Quote the whole file' : 'Quote the answer'}</Button>
      {#if combined && fixable.length}
        <Button action="handoff" variant="primary" title="Start a session that judges each finding against the code and fixes only the real, relevant ones" onclick={() => (handingOff = true)}>Hand off to fix</Button>
      {/if}
  {/snippet}
</Dialog>

{#if handingOff && combined}
  <ChecksHandoffDialog report={combined} where={combinedPath} label={change} picked={[section?.id ?? checkIdOf(check.name)]} onClose={() => (handingOff = false)} />
{/if}

<style>
  :global(.crr-panel .hl-modal-head h2) { flex: none; }
  :global(.crr-panel .crr-modal-body) { display: flex; flex-direction: column; gap: 8px; overflow: hidden; }
  .crr-head { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; }
  .crr-meta { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); color: var(--text); padding-left: 10px; border-left: 1px solid var(--border-strong); }
  .crr-prov { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; flex: none; padding: 4px 8px; border-left: 2px solid var(--border-strong); font-size: .95em; color: var(--text); }
  .crr-prov-item { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
  .crr-prov code { font-family: var(--mono); font-size: .95em; color: var(--text-bright); }
  .crr-sha { flex: none; margin-left: auto; font-family: var(--mono); font-size: .8em; color: var(--faint); }
  .crr-row.on .crr-sha { color: var(--muted); }
  .crr-main { display: flex; gap: 8px; flex: 1 1 auto; min-height: 0; }
  .crr-main .crr-body { flex: 1 1 0; min-width: 0; }
  /* The list of reviews: a block per repo, so which review belongs to which repo is never a guess. */
  .crr-rail { flex: none; width: 210px; overflow-y: auto; padding-right: 2px; }
  .crr-group { display: grid; gap: 1px; padding: 0 0 8px; }
  .crr-repo { display: flex; align-items: baseline; gap: 6px; min-width: 0; margin: 0; padding: 4px 6px; border-bottom: 1px solid var(--border-strong); font-size: 1em; font-weight: 700; color: var(--text); }
  .crr-repo-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crr-repo-sub { flex: none; font-size: .8em; font-weight: 400; color: var(--faint); }
  .crr-rowline { display: flex; align-items: center; gap: 2px; min-width: 0; }
  .crr-row { flex: 1 1 auto; display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 6px; border: 0; border-left: 2px solid transparent; background: transparent; color: var(--text); font: inherit; font-size: .95em; text-align: left; cursor: pointer; }
  .crr-row:hover { background: color-mix(in srgb, var(--text-bright) 5%, transparent); }
  .crr-row:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .crr-row.on { border-left-color: var(--primary); background: var(--surface-highlight); }
  /* A newer review of the same repo replaced it: struck through and quieter, still readable. */
  .crr-row.old .crr-w { text-decoration: line-through; color: var(--faint); }
  .crr-row.old.on .crr-w { color: var(--muted); }
  .crr-w { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: .9em; }
  .crr-latest { flex: none; font-size: .8em; color: var(--ok); }
  .crr-dot { flex: none; width: 6px; height: 6px; margin-left: auto; background: var(--warn); }
  .crr-more { justify-self: start; margin-left: 8px; padding: 2px 6px; border: 0; background: transparent; color: var(--faint); font: inherit; font-size: .9em; cursor: pointer; }
  .crr-more:hover { color: var(--text); }
  .crr-body { overflow: auto; flex: 1 1 auto; min-height: 0; padding: 8px 10px; border: 1px solid var(--border); background: var(--surface-panel); user-select: text; }
  .crr-body:focus-visible { outline: 1px solid var(--info); outline-offset: 1px; }
  .crr-answer { margin: 0; font: var(--type-code)/1.5 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }
</style>
