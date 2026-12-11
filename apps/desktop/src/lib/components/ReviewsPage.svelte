<script lang="ts">
import { untrack } from 'svelte';
import type { AddressedStatus, AddressedVerdict, DiffFile, Finding, FindingSnippet, PullRequest, RepoSuggestion, RepoSuggestions, ReviewFreshness, ReviewItemFreshness, ReviewRun, ReviewThread } from '@howlness/protocol';
import { api } from '../api';
import { fmtTime } from '../format';
import { readSize, writeSize } from '../layout';
import { findingComment, findingSuggestion, githubBlobUrl, newSideLines, vscodeUrl } from '../reviewLinks';
import { userLabel } from '../sourceControl';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import SearchSelect from './SearchSelect.svelte';
import Spinner from './Spinner.svelte';

let selectedId = $state<string | null>(null);
let adding = $state(false);
let splitWidth = $state(readSize('reviews', 300, 220, 520));
let passUrl = $state('');
let addMode = $state<'link' | 'browse'>('link');
let repoQuery = $state('');
let repoResults = $state<RepoSuggestion[]>([]);
let chosenRepo = $state<RepoSuggestion | null>(null);
let pullRequests = $state<PullRequest[]>([]);
let chosenPr = $state('');
let repoNote = $state<string | null>(null);
let prNote = $state<string | null>(null);
let loadingRepos = $state(false);
let loadingPrs = $state(false);
let busy = $state<string | null>(null);
let files = $state<DiffFile[]>([]);
let openFile = $state<string | null>(null);
let submitBody = $state('');
let submitEvent = $state<'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'>('COMMENT');
/** The finding whose line comment is being drafted. */
let drafting = $state<string | null>(null);
/** The draft being removed. */
let removingDraft = $state<string | null>(null);
/** The run whose findings are shown; null follows the latest completed run. */
let selectedRunId = $state<string | null>(null);
/** A run (or comment) whose action is in flight. */
let rowBusy = $state<string | null>(null);
let threads = $state<ReviewThread[] | null>(null);
let threadsError = $state<string | null>(null);
/** What the last poll of the pull request found; null until the first answer. */
let freshness = $state<ReviewFreshness | null>(null);
let polling = $state(false);
let pollError = $state<string | null>(null);
/** The page is on screen: polling pauses while the window is hidden or minimised. */
let visible = $state(typeof document === 'undefined' || document.visibilityState !== 'hidden');
let tick = $state(Date.now());
/** Findings, drafts and posted comments ticked for a targeted re-review (`finding:<run>:<id>`, `draft:<id>`, `posted:<id>`). */
let picked = $state<string[]>([]);
/** The comment being posted (a finding id, or a draft id). */
let posting = $state<string | null>(null);
const POLL_MS = 15_000;

const ACTIVE = new Set<ReviewRun['state']>(['queued', 'running']);
const STATUSES: Array<{ value: AddressedStatus; label: string }> = [
  { value: 'addressed', label: 'Addressed' },
  { value: 'partial', label: 'Partly addressed' },
  { value: 'not-addressed', label: 'Not addressed' },
  { value: 'unclear', label: 'Unclear' },
];

const reviews = $derived(store.reviews);
const selected = $derived(reviews.find((review) => review.id === selectedId) ?? reviews[0] ?? null);
const selectedKey = $derived(selected?.id ?? null);
const repoOptions = $derived((chosenRepo && !repoResults.some((item) => item.host === chosenRepo?.host && item.repo === chosenRepo?.repo)
  ? [chosenRepo, ...repoResults] : repoResults).map((item) => ({
  value: `${item.host}/${item.repo}`, label: item.repo, hint: item.host,
})));
const prOptions = $derived(pullRequests.map((item) => ({ value: String(item.number), label: `#${item.number} ${item.title}`, hint: item.draft ? 'draft' : '' })));
const activeRun = $derived(selected?.runs.find((run) => ACTIVE.has(run.state)) ?? null);
const lastDone = $derived(selected?.runs.find((run) => run.state === 'done') ?? null);
const shownRun = $derived(selected?.runs.find((run) => run.id === selectedRunId) ?? lastDone ?? selected?.runs[0] ?? null);
const findings = $derived(shownRun?.findings ?? []);
const posted = $derived([...(selected?.posted ?? [])].reverse());
const submissions = $derived(selected?.submissions ?? []);
const runningCheck = $derived(selected?.checks?.find((check) => check.state === 'running') ?? null);
/** The pull request moved on after its last completed review. */
const headMoved = $derived(!!(lastDone?.headSha && selected?.headSha && lastDone.headSha !== selected.headSha));

$effect(() => {
  void store.loadReviews();
});

// Reload the diff only when another review is selected, not on every list refresh.
$effect(() => {
  const id = selectedKey;
  if (!id) return;
  untrack(() => {
    selectedId = id;
    selectedRunId = null;
    threads = null;
    threadsError = null;
    void loadReview(id);
  });
});

$effect(() => {
  if (!adding || addMode !== 'browse') return;
  const query = repoQuery;
  let current = true;
  loadingRepos = true;
  const timer = setTimeout(async () => {
    try {
      const result = await api.get<RepoSuggestions>(`/api/repos?${new URLSearchParams({ q: query })}`);
      if (current) { repoResults = result.repos; repoNote = result.note; }
    } catch (error) {
      if (current) { repoResults = []; repoNote = errorText(error); }
    } finally {
      if (current) loadingRepos = false;
    }
  }, 250);
  return () => { current = false; clearTimeout(timer); };
});

$effect(() => {
  const repo = chosenRepo;
  if (!adding || addMode !== 'browse' || !repo) return;
  let current = true;
  loadingPrs = true;
  prNote = null;
  pullRequests = [];
  chosenPr = '';
  void api.get<PullRequest[]>(`/api/review-pull-requests?${new URLSearchParams({ host: repo.host, repo: repo.repo })}`)
    .then((result) => { if (current) pullRequests = result; })
    .catch((error) => { if (current) prNote = errorText(error); })
    .finally(() => { if (current) loadingPrs = false; });
  return () => { current = false; };
});

// Poll the pull request every 15 seconds, but only while the window is visible.
$effect(() => {
  const onVisibility = () => { visible = document.visibilityState !== 'hidden'; };
  document.addEventListener('visibilitychange', onVisibility);
  return () => document.removeEventListener('visibilitychange', onVisibility);
});

$effect(() => {
  const id = selectedKey;
  if (!id || !visible) return;
  void untrack(() => pollFreshness(id));
  const timer = setInterval(() => void pollFreshness(id), POLL_MS);
  const clock = setInterval(() => { tick = Date.now(); }, 5000);
  return () => { clearInterval(timer); clearInterval(clock); };
});

// While a review or an addressed check runs, keep its state fresh.
$effect(() => {
  if (!activeRun && !runningCheck) return;
  const timer = setInterval(() => void store.loadReviews(), 2500);
  return () => clearInterval(timer);
});

async function loadReview(id: string) {
  files = [];
  openFile = null;
  busy = 'load';
  try {
    const [diff] = await Promise.all([
      api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`).catch(() => ({ files: [] })),
      store.loadReviewDrafts(id),
    ]);
    files = diff.files;
    if (files[0]) openFile = files[0].path;
  } finally {
    busy = null;
  }
}

const short = (sha: string | null | undefined) => (sha ? sha.slice(0, 7) : '?');

async function pollFreshness(id: string) {
  if (polling) return;
  polling = true;
  try {
    const result = await store.reviewFreshness(id);
    if (selected?.id !== id) return;
    const moved = freshness?.headSha !== undefined && freshness.headSha !== result.headSha;
    freshness = result;
    pollError = result.error ?? null;
    if (moved) {
      // The pull request got new commits: refresh what is shown from it.
      await store.loadReviews();
      void refreshDiff(id);
    }
  } catch (error) {
    pollError = errorText(error);
  } finally {
    polling = false;
  }
}

/** Re-reads the diff after a push without losing the file being read. */
async function refreshDiff(id: string) {
  const diff = await api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`).catch(() => null);
  if (!diff || selected?.id !== id) return;
  files = diff.files;
  if (!files.some((file) => file.path === openFile)) openFile = files[0]?.path ?? null;
}

const ago = (iso: string | null | undefined) => {
  if (!iso) return '';
  const seconds = Math.max(0, Math.round((tick - new Date(iso).getTime()) / 1000));
  return seconds < 8 ? 'just now' : seconds < 90 ? `${seconds}s ago` : `${Math.round(seconds / 60)} min ago`;
};

const findingKey = (finding: Finding) => `finding:${shownRun?.id ?? ''}:${finding.id}`;
const findingState = (finding: Finding): ReviewItemFreshness => freshness?.findings[`${shownRun?.id ?? ''}:${finding.id}`] ?? 'current';
const draftState = (id: string): ReviewItemFreshness => freshness?.drafts[id] ?? 'current';
const postedState = (id: string): ReviewItemFreshness => freshness?.posted[id] ?? 'current';
const stateLabel = (state: ReviewItemFreshness) => (state === 'invalidated' ? 'code changed' : 'may have moved');
const stateTitle = (state: ReviewItemFreshness) => (state === 'invalidated'
  ? 'Later commits edited the lines this points at: it may no longer apply.'
  : 'Later commits changed this file elsewhere: the line may have moved.');

/** Everything shown that a push touched: what a targeted re-review of "the affected" looks at. */
const affected = $derived.by(() => {
  const keys: string[] = [];
  for (const finding of findings) if (findingState(finding) !== 'current') keys.push(findingKey(finding));
  for (const draft of store.drafts) if (draftState(draft.id) !== 'current') keys.push(`draft:${draft.id}`);
  for (const item of posted) if (postedState(item.id) !== 'current') keys.push(`posted:${item.id}`);
  return keys;
});
const invalidatedCount = $derived(affected.filter((key) => {
  if (key.startsWith('draft:')) return draftState(key.slice(6)) === 'invalidated';
  if (key.startsWith('posted:')) return postedState(key.slice(7)) === 'invalidated';
  const finding = findings.find((item) => findingKey(item) === key);
  return !!finding && findingState(finding) === 'invalidated';
}).length);

function togglePick(key: string) {
  picked = picked.includes(key) ? picked.filter((item) => item !== key) : [...picked, key];
}

/** The ids of ticked items, as the engine takes them. */
function focusOf(keys: string[]) {
  const focus = { findings: [] as Array<{ id: string; runId?: string }>, drafts: [] as string[], posted: [] as string[] };
  for (const key of keys) {
    if (key.startsWith('finding:')) {
      const [, runId, ...rest] = key.split(':');
      focus.findings.push({ id: rest.join(':'), runId: runId || undefined });
    } else if (key.startsWith('draft:')) focus.drafts.push(key.slice(6));
    else if (key.startsWith('posted:')) focus.posted.push(key.slice(7));
  }
  return focus;
}

async function reReview(keys: string[]) {
  if (!selected || !keys.length) return;
  busy = 'start';
  try {
    await store.startReview(selected.id, 'single', focusOf(keys));
    selectedRunId = null;
    picked = [];
    store.toast('info', `Re-reviewing ${keys.length} item(s) at the current head. Its session is read-only and appears in the Harness sidebar.`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

const scopePath = $derived((store.app?.scopes ?? []).find((item) => item.id === selected?.scopeId)?.path ?? null);
const blobLink = (sha: string | null | undefined, file: string, start?: number | null, end?: number | null) =>
  selected ? githubBlobUrl(selected, sha, file, start, end) : null;
const codeLink = (file: string, line?: number | null) => vscodeUrl(scopePath, file, line);
const patchOf = (file: string) => files.find((item) => item.path === file)?.patch ?? '';

/** The code a suggestion replaces, when the pull request's diff shows it. */
function replacedLines(finding: Finding): string[] | null {
  if (!finding.line) return null;
  return newSideLines(patchOf(finding.file), finding.startLine ?? finding.line, finding.line);
}
const snippetRange = (snippet: FindingSnippet) => (snippet.startLine
  ? `${snippet.file}:${snippet.startLine}${snippet.endLine && snippet.endLine !== snippet.startLine ? `-${snippet.endLine}` : ''}`
  : snippet.file);
const lines = (code: string) => code.replace(/\s+$/, '').split('\n');
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function act(key: string, work: () => Promise<unknown>, done?: string) {
  rowBusy = key;
  try {
    await work();
    if (done) store.toast('info', done);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    rowBusy = null;
  }
}

async function addReview() {
  if (addMode === 'link' ? !passUrl.trim() : !chosenRepo || !chosenPr) return;
  busy = 'add';
  try {
    const review = await store.addReview(addMode === 'link'
      ? { url: passUrl.trim() }
      : { host: chosenRepo!.host, repo: chosenRepo!.repo, number: Number(chosenPr) });
    passUrl = '';
    chosenRepo = null;
    chosenPr = '';
    adding = false;
    selectedId = review.id;
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

async function start(kind: 'single' | 'complex') {
  if (!selected) return;
  busy = 'start';
  try {
    await store.startReview(selected.id, kind);
    selectedRunId = null;
    store.toast('info', `Review started (${kind}). Its sessions are read-only and appear in the Workspace sidebar under the scope.`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

async function draft(finding: Finding) {
  if (!selected) return;
  const body = findingComment(finding);
  drafting = finding.id;
  try {
    await store.addDraft(selected.id, { path: finding.file, line: finding.line ?? 1, startLine: finding.startLine ?? null, body, findingId: finding.id });
    store.toast('info', 'Comment drafted');
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    drafting = null;
  }
}

/** Posts one comment to GitHub now, in the user's name, after one confirmation. */
async function postNow(key: string, input: { path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; draftId?: string | null }, stale: boolean) {
  if (!selected) return;
  const reviewId = selected.id;
  const where = `${input.path}:${input.startLine && input.startLine < input.line ? `${input.startLine}-` : ''}${input.line}`;
  const preview = input.body.length > 400 ? `${input.body.slice(0, 400)}…` : input.body;
  if (!window.confirm(`Post this comment on ${where} to GitHub now, as you?\n\n${preview}`)) return;
  posting = key;
  try {
    let force = false;
    if (stale && !window.confirm('The pull request has new commits since this was written, so its line may have moved. Post anyway?')) return;
    force = stale;
    const posted = await store.postReviewComment(reviewId, { ...input, force });
    store.toast('info', posted.inReviewText ? 'Posted as a general comment (the line is outside the diff)' : 'Comment posted to GitHub');
    void pollFreshness(reviewId);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    posting = null;
  }
}

const alreadyPosted = (finding: Finding) => posted.some((item) => item.findingId === finding.id && item.path === finding.file && item.line === (finding.line ?? null));

async function removeDraft(id: string) {
  if (!selected) return;
  removingDraft = id;
  try {
    await store.removeDraft(selected.id, id);
  } finally {
    removingDraft = null;
  }
}

async function submit() {
  if (!selected) return;
  const reviewId = selected.id;
  busy = 'submit';
  try {
    // The pull request may have moved on since the drafts were written: their lines may be elsewhere now.
    const head = await store.reviewHead(reviewId);
    let force = false;
    if (head.stale > 0) {
      const what = head.stale === 1 ? 'a draft was' : `${head.stale} drafts were`;
      if (!window.confirm(`The pull request has new commits since ${what} written (${short(head.from)} → ${short(head.headSha)}), so their lines may have moved. Submit anyway?`)) return;
      force = true;
    }
    if (!window.confirm(`Submit ${store.drafts.length} line comment(s) as one ${submitEvent} review?`)) return;
    const result = await store.submitReview(reviewId, submitEvent, submitBody, force);
    submitBody = '';
    store.toast('info', `Review posted to GitHub (${result.inline} inline${result.inReviewText ? `, ${result.inReviewText} in the review text` : ''})`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

async function loadThreads() {
  if (!selected) return;
  const reviewId = selected.id;
  busy = 'threads';
  threadsError = null;
  try {
    const result = await store.loadReviewThreads(reviewId);
    if (selected?.id === reviewId) threads = result.threads;
  } catch (error) {
    threadsError = errorText(error);
  } finally {
    busy = null;
  }
}

async function mark(input: { postedId?: string; threadId?: number }, value: string) {
  if (!selected) return;
  const reviewId = selected.id;
  const status = value ? (value as AddressedStatus) : null;
  await act(`mark:${input.postedId ?? input.threadId}`, async () => {
    await store.markAddressed(reviewId, { ...input, status });
    if (threads && input.threadId !== undefined) await loadThreads();
  });
}

async function check(input: { postedIds?: string[]; threadIds?: number[] } = {}) {
  if (!selected) return;
  const reviewId = selected.id;
  await act('check', () => store.checkAddressed(reviewId, input), 'Addressed check started: a read-only session reads the current code.');
}

function openSession(sessionId: string) {
  if (!selected) return;
  store.tab = 'workspace';
  store.scopeId = selected.scopeId;
  void store.selectSession(sessionId);
}

function chipClass(state: string): string {
  if (state === 'done' || state === 'addressed') return 'ok';
  if (state === 'error' || state === 'not-addressed') return 'err';
  if (state === 'interrupted' || state === 'stopped' || state === 'partial') return 'warn';
  return 'info';
}

function verdictLabel(verdict: AddressedVerdict | null | undefined): string {
  if (!verdict) return 'not checked';
  const label = STATUSES.find((item) => item.value === verdict.status)?.label ?? verdict.status;
  return verdict.manual ? `${label} (by you)` : label;
}
</script>

<div class="hl-view" style={`grid-template-columns:clamp(220px, ${splitWidth}px, 45%) 1px minmax(0,1fr)`}>
  <aside class="hl-split-rail" style="overflow:auto">
    <div class="hl-row" style="justify-content:space-between">
      <h2 style="font-size:14px">PR Reviews</h2>
      <button type="button" class="ws-btn-new" class:on={adding} aria-pressed={adding}
        onclick={() => (adding = !adding)}>
        <Icon name={adding ? 'x' : 'plus'} size={13} />{adding ? 'Close' : 'Add'}
      </button>
    </div>

    {#if adding}
      <form class="ws-group" onsubmit={(event) => { event.preventDefault(); void addReview(); }} style="padding:9px">
        <div class="hl-row ws-seg">
          <button type="button" aria-pressed={addMode === 'link'} onclick={() => (addMode = 'link')}>PR link</button>
          <button type="button" aria-pressed={addMode === 'browse'} onclick={() => (addMode = 'browse')}>Browse repositories</button>
        </div>
        {#if addMode === 'link'}
          <label class="hl-field"><span>Pull request link</span>
            <input bind:value={passUrl} placeholder="https://host/owner/name/pull/12" spellcheck="false" />
          </label>
        {:else}
          <div class="hl-field"><span>Repository</span>
            <SearchSelect options={repoOptions} value={chosenRepo ? `${chosenRepo.host}/${chosenRepo.repo}` : ''}
              placeholder="Search repositories" searchPlaceholder="Search repositories…" ariaLabel="Repository"
              emptyLabel={loadingRepos ? 'Searching…' : 'No repositories found'} onsearch={(value) => (repoQuery = value)}
              onchange={(value) => { chosenRepo = repoResults.find((item) => `${item.host}/${item.repo}` === value) ?? null; }} />
          </div>
          {#if repoNote}<p class="ws-faint small" role="status">{repoNote}</p>{/if}
          <div class="hl-field"><span>Pull request</span>
            <SearchSelect options={prOptions} value={chosenPr} placeholder={loadingPrs ? 'Loading pull requests…' : 'Choose a pull request'}
              ariaLabel="Pull request" disabled={!chosenRepo || loadingPrs} emptyLabel="No open pull requests"
              onchange={(value) => (chosenPr = value)} />
          </div>
          {#if prNote}<p class="ws-faint small" role="alert">{prNote}</p>{/if}
        {/if}
        <div class="hl-row">
          <button type="submit" class="ws-btn-send" class:is-busy={busy === 'add'} disabled={busy === 'add' || (addMode === 'link' ? !passUrl.trim() : !chosenRepo || !chosenPr)}>
            {#if busy === 'add'}<Spinner size={13} />{:else}<Icon name="plus" size={14} />{/if}
            {busy === 'add' ? 'Adding…' : 'Add'}
          </button>
          <button type="button" class="ws-btn-small" onclick={() => (adding = false)}>
            <Icon name="x" size={13} />Cancel
          </button>
        </div>
      </form>
    {/if}

    {#each reviews as review (review.id)}
      {@const run = review.runs[0]}
      {@const done = review.runs.find((item) => item.state === 'done')}
      {@const loadingThis = busy === 'load' && review.id === selected?.id}
      <button type="button" class="hl-git-card" class:on={review.id === selected?.id} onclick={() => (selectedId = review.id)}>
        <span class="hl-git-name">
          {#if loadingThis}<Spinner size={11} />{:else}<Icon name="git-pull-request" size={12} />{/if}
          {review.repo}#{review.number}
        </span>
        <span class="hl-git-path">{review.title}</span>
        <span class="hl-chips">
          {#if run}
            <span class="hl-chip {chipClass(run.state)}">
              {#if run.state === 'running' || run.state === 'queued'}<Spinner size={10} />{:else if run.state === 'done'}<Icon name="check" size={11} />{:else if run.state === 'error'}<Icon name="x" size={11} />{/if}
              {run.state === 'done' ? (run.verdict ?? `${run.findings?.length ?? 0} findings`) : run.state}
            </span>
            <span class="hl-chip">{run.kind}</span>
            {#if done?.headSha && review.headSha && done.headSha !== review.headSha}<span class="hl-chip warn">new commits</span>{/if}
          {:else}
            <span class="hl-chip">not reviewed</span>
          {/if}
          {#if review.posted?.length}<span class="hl-chip">{review.posted.length} posted</span>{/if}
        </span>
      </button>
    {/each}
    {#if reviews.length === 0 && !adding}<p class="ws-faint small">No reviews yet. Add a remote pull request to review it.</p>{/if}
  </aside>
  <ResizeHandle class="hl-split-div" value={splitWidth} min={220} max={520} label="Resize the reviews panel"
    onchange={(value) => { splitWidth = value; writeSize('reviews', value); }} />
  <div class="hl-split-main" style="display:grid;grid-template-rows:auto auto minmax(0,1fr);gap:8px">
    {#if selected}
      <div class="hl-row" style="justify-content:space-between;flex-wrap:wrap">
        <div>
          <h2 style="font-size:14px">{selected.repo}#{selected.number}</h2>
          <button type="button" class="ws-faint small hl-review-link" onclick={() => openExternal(selected!.url)}>
            <Icon name="external-link" size={12} />{selected.title}
          </button>
        </div>
        <div class="hl-row">
          {#if activeRun}
            <span class="hl-chip info"><Spinner size={10} />{activeRun.kind} review running…</span>
            <button type="button" class="ws-btn-small" class:is-busy={rowBusy === `stop:${activeRun.id}`} disabled={rowBusy === `stop:${activeRun.id}`}
              title="Stop the running review sessions" onclick={() => act(`stop:${activeRun.id}`, () => store.stopReview(selected!.id, activeRun.id), 'Review stopped')}>
              {#if rowBusy === `stop:${activeRun.id}`}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
              Stop
            </button>
          {:else}
            <button type="button" class="ws-btn-small" class:is-busy={busy === 'start'} disabled={busy === 'start'} onclick={() => start('single')} title="One reviewer reads the diff and reports findings">
              {#if busy === 'start'}<Spinner size={11} />{:else}<Icon name="scan-search" size={13} />{/if}
              Review
            </button>
            <button type="button" class="ws-btn-small" class:is-busy={busy === 'start'} disabled={busy === 'start'} onclick={() => start('complex')} title="Two reviewers and a judge: slower, for risky changes">
              {#if busy === 'start'}<Spinner size={11} />{:else}<Icon name="users" size={13} />{/if}
              Complex review
            </button>
          {/if}
          {#if shownRun?.verdict}<span class="hl-chip {shownRun.verdict === 'APPROVE' ? 'ok' : 'warn'}">{shownRun.verdict}</span>{/if}
          {#if headMoved}<span class="hl-chip warn" title="The pull request has new commits since its last review">new commits since {short(lastDone?.headSha)}</span>{/if}
        </div>
      </div>

      <div class="hl-row hl-fresh" role="status" aria-live="polite" data-fresh={freshness ? (freshness.moved || affected.length ? 'moved' : 'current') : 'unknown'}>
        {#if !freshness}
          <span class="hl-chip">{#if pollError}<Icon name="triangle-alert" size={11} />Could not check the pull request{:else}<Spinner size={10} />Checking the pull request…{/if}</span>
        {:else if freshness.moved}
          <span class="hl-chip warn"><Icon name="git-commit" size={11} />Pull request updated {short(freshness.reviewedSha)} → {short(freshness.headSha)}</span>
        {:else}
          <span class="hl-chip ok"><Icon name="check" size={11} />Up to date at {short(freshness.headSha)}</span>
        {/if}
        {#if affected.length}
          <span class="hl-chip warn" title="Findings, drafts and posted comments whose file changed after the commit they were written on">
            {affected.length} affected{invalidatedCount ? ` · ${invalidatedCount} code changed` : ''}
          </span>
          <button type="button" class="ws-btn-tiny" disabled={!!activeRun || busy === 'start'} onclick={() => reReview(affected)}
            title="One read-only reviewer looks again at only the affected findings and comments, at the current head">
            <Icon name="scan-search" size={12} />Re-review affected ({affected.length})
          </button>
        {/if}
        <span class="grow"></span>
        <span class="ws-faint small" title={pollError ?? 'The pull request is checked every 15 seconds while this window is visible.'}>
          {#if polling}<Spinner size={10} />{/if}{pollError ? `check failed: ${pollError.slice(0, 80)}` : freshness ? `checked ${ago(freshness.checkedAt)}` : ''}{visible ? '' : ' · paused (window hidden)'}
        </span>
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(280px,360px);gap:10px;min-height:0;overflow:hidden">
        <div class="hl-scroll" style="display:grid;grid-template-rows:auto minmax(0,1fr);gap:6px;min-height:0">
          {#if files.length > 0}
            <div class="hl-chips" style="flex-wrap:wrap">
              {#each files as file (file.path)}
                <button type="button" class="hl-chip {file.path === openFile ? 'info' : ''}" onclick={() => (openFile = file.path)} title={file.path}>
                  <Icon name="file-code" size={11} />{file.path.split('/').pop()} +{file.added} −{file.removed}
                </button>
              {/each}
            </div>
            <div class="hl-scroll" style="min-height:0">
              {#each files.filter((file) => file.path === openFile) as file (file.path)}
                <div class="hl-diff">
                  {#each file.patch.split('\n') as line}
                    <div class="hl-diff-line {line.startsWith('+') && !line.startsWith('+++') ? 'hl-diff-add' : line.startsWith('-') && !line.startsWith('---') ? 'hl-diff-del' : line.startsWith('@@') ? 'hl-diff-hunk' : ''}">{line}</div>
                  {/each}
                </div>
              {/each}
            </div>
          {:else}
            <p class="ws-faint small hl-review-loading">
              {#if busy === 'load'}<Spinner size={11} />Loading the diff…{:else}No diff loaded (gh may not be signed in to this host).{/if}
            </p>
          {/if}
        </div>

        <div class="hl-scroll" style="display:grid;align-content:start;gap:8px;min-height:0">
          <section class="ws-group" style="padding:9px" aria-label="Findings">
            <header class="ws-group-head">
              <span class="ws-group-name"><Icon name="scan-search" size={13} /> Findings</span>
              {#if shownRun}<span class="ws-faint small">{fmtTime(shownRun.createdAt)} · {short(shownRun.headSha)}</span>{/if}
              <span class="ws-count">{findings.length}</span>
            </header>
            {#if shownRun?.focus?.length}
              <p class="ws-faint small">Targeted re-review of {shownRun.focus.length} item(s): only what still applies is listed.</p>
            {/if}
            {#if findings.length}
              <div class="hl-row hl-pick-bar">
                <button type="button" class="ws-btn-tiny" onclick={() => (picked = findings.map(findingKey))}>Select all</button>
                {#if affected.some((key) => key.startsWith('finding:'))}
                  <button type="button" class="ws-btn-tiny" onclick={() => (picked = affected.filter((key) => key.startsWith('finding:')))}>Select affected</button>
                {/if}
                {#if picked.length}<button type="button" class="ws-btn-tiny" onclick={() => (picked = [])}>Clear</button>{/if}
                <span class="grow"></span>
                <button type="button" class="ws-btn-tiny" disabled={!picked.length || !!activeRun || busy === 'start'} onclick={() => reReview(picked)}
                  title="One read-only reviewer looks again at only the ticked items, at the current head">
                  <Icon name="scan-search" size={12} />Re-review selected ({picked.length})
                </button>
              </div>
            {/if}
            {#each findings as finding (finding.id)}
              {@const state = findingState(finding)}
              {@const suggestion = findingSuggestion(finding)}
              {@const current = replacedLines(finding)}
              {@const first = finding.startLine ?? finding.line}
              {@const reviewedSha = shownRun?.headSha}
              <div class="hl-review-finding" class:hl-stale={state === 'invalidated'} data-finding={finding.id} data-fresh={state}>
                <div class="hl-find-head hl-review-wrap">
                  <input type="checkbox" aria-label={`Select ${finding.id} for a re-review`} checked={picked.includes(findingKey(finding))} onchange={() => togglePick(findingKey(finding))} />
                  <span class="hl-sev {finding.severity}">{finding.severity}</span>
                  <span>{finding.file}{finding.line ? `:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span>
                  {#if state !== 'current'}<span class="hl-chip warn" title={stateTitle(state)}>{stateLabel(state)}</span>{/if}
                  <span class="grow"></span>
                  {#if blobLink(reviewedSha, finding.file, first, finding.line)}
                    <button type="button" class="ws-btn-tiny" title="Open this code on GitHub at the reviewed commit" onclick={() => openExternal(blobLink(reviewedSha, finding.file, first, finding.line)!)}>
                      <Icon name="external-link" size={12} />GitHub
                    </button>
                  {/if}
                  {#if codeLink(finding.file, first)}
                    <button type="button" class="ws-btn-tiny" title="Open this file in VS Code (your working copy, which may be on another branch)" onclick={() => openExternal(codeLink(finding.file, first)!)}>
                      <Icon name="open-vscode" size={12} />VS Code
                    </button>
                  {/if}
                </div>
                <Markdown text={finding.problem} />
                {#if finding.fix}<div class="ws-faint small">Fix: {finding.fix}</div>{/if}

                {#if suggestion}
                  <div class="hl-codeblock hl-suggest" data-suggestion>
                    <div class="hl-codehead"><span>Suggested change{finding.line ? ` · ${finding.file}:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span></div>
                    <pre class="hl-code">{#if current}{#each current as text, index}<span class="hl-cl hl-cl-del"><span class="hl-ln">{(first ?? 0) + index}</span>-{text}</span>
{/each}{/if}{#each lines(suggestion) as text, index}<span class="hl-cl hl-cl-add"><span class="hl-ln">{current ? '' : (first ?? 0) + index}</span>+{text}</span>
{/each}</pre>
                  </div>
                {/if}
                {#each finding.related ?? [] as snippet}
                  {@const link = blobLink(reviewedSha, snippet.file, snippet.startLine, snippet.endLine ?? snippet.startLine)}
                  {@const open = codeLink(snippet.file, snippet.startLine)}
                  <div class="hl-codeblock" data-related>
                    <div class="hl-codehead">
                      <span title={snippet.label ?? ''}>{snippet.label ?? 'Related code'} · {snippetRange(snippet)}</span>
                      <span class="grow"></span>
                      {#if link}<button type="button" class="ws-btn-tiny" onclick={() => openExternal(link)}><Icon name="external-link" size={11} />GitHub</button>{/if}
                      {#if open}<button type="button" class="ws-btn-tiny" onclick={() => openExternal(open)}><Icon name="open-vscode" size={11} />VS Code</button>{/if}
                    </div>
                    <pre class="hl-code">{#each lines(snippet.code) as text, index}<span class="hl-cl"><span class="hl-ln">{snippet.startLine ? snippet.startLine + index : ''}</span> {text}</span>
{/each}</pre>
                  </div>
                {/each}

                <div class="hl-row">
                  <span class="grow"></span>
                  <button type="button" class="ws-btn-tiny" class:is-busy={drafting === finding.id} disabled={drafting !== null}
                    title="Add this finding to the draft comments; nothing reaches GitHub until you submit" onclick={() => draft(finding)}>
                    {#if drafting === finding.id}<Spinner size={11} />{:else}<Icon name="message-square-plus" size={12} />{/if}
                    Draft
                  </button>
                  <button type="button" class="ws-btn-tiny hl-post" class:is-busy={posting === finding.id} disabled={posting !== null || alreadyPosted(finding) || !finding.line}
                    title={alreadyPosted(finding) ? 'Already posted from here' : !finding.line ? 'This finding has no line to comment on' : 'Post this comment to GitHub now, in your name (asks once)'}
                    onclick={() => postNow(finding.id, { path: finding.file, line: finding.line!, startLine: finding.startLine ?? null, body: findingComment(finding), findingId: finding.id }, state !== 'current')}>
                    {#if posting === finding.id}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}
                    {alreadyPosted(finding) ? 'Posted' : 'Post'}
                  </button>
                </div>
              </div>
            {/each}
            {#if shownRun?.resolved?.length}
              <div class="ws-faint small">No longer apply</div>
              {#each shownRun.resolved as item (item.id)}
                <div class="ws-faint small hl-review-reply">{item.id}: {item.reason}</div>
              {/each}
            {/if}
            {#if findings.length === 0}<p class="ws-faint small">No findings yet. Start a review to fill this in.</p>{/if}
          </section>

          <section class="ws-group" style="padding:9px" aria-label="Draft comments">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="message-square" size={13} /> Draft comments</span><span class="ws-count">{store.drafts.length}</span></header>
            {#each store.drafts as draftComment (draftComment.id)}
              {@const dstate = draftState(draftComment.id)}
              <div class="hl-review-finding" class:hl-stale={dstate === 'invalidated'} data-draft={draftComment.id} data-fresh={dstate}>
                <div class="hl-find-head hl-review-wrap">
                  <input type="checkbox" aria-label="Select this draft for a re-review" checked={picked.includes(`draft:${draftComment.id}`)} onchange={() => togglePick(`draft:${draftComment.id}`)} />
                  <span class="hl-chip info">{draftComment.path}:{draftComment.startLine && draftComment.startLine < draftComment.line ? `${draftComment.startLine}-` : ''}{draftComment.line}</span>
                  {#if dstate !== 'current'}<span class="hl-chip warn" title={stateTitle(dstate)}>{stateLabel(dstate)}</span>
                  {:else if draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha}<span class="hl-chip warn" title="Written on an older commit">{short(draftComment.sha)}</span>{/if}
                  <span class="grow"></span>
                  <button type="button" class="ws-btn-tiny hl-post" class:is-busy={posting === draftComment.id} disabled={posting !== null}
                    title="Post just this comment to GitHub now, in your name (asks once)"
                    onclick={() => postNow(draftComment.id, { path: draftComment.path, line: draftComment.line, startLine: draftComment.startLine ?? null, body: draftComment.body, findingId: draftComment.findingId ?? null, draftId: draftComment.id }, dstate !== 'current' || !!(draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha))}>
                    {#if posting === draftComment.id}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}Post
                  </button>
                  <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Remove this draft" title="Remove this draft" disabled={removingDraft === draftComment.id} onclick={() => removeDraft(draftComment.id)}>
                    {#if removingDraft === draftComment.id}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
                  </button>
                </div>
                <div class="ws-faint small">{draftComment.body.slice(0, 220)}</div>
              </div>
            {/each}
            {#if store.drafts.length === 0}<p class="ws-faint small">Draft a comment from a finding. Nothing reaches GitHub until you submit.</p>{/if}
            <label class="hl-field"><span>Summary</span><textarea bind:value={submitBody} placeholder="Optional review summary…"></textarea></label>
            <div class="hl-row">
              <select bind:value={submitEvent} aria-label="Review event">
                <option value="COMMENT">Comment</option>
                <option value="APPROVE">Approve</option>
                <option value="REQUEST_CHANGES">Request changes</option>
              </select>
              <button type="button" class="ws-btn-send" class:is-busy={busy === 'submit'} disabled={busy === 'submit' || (store.drafts.length === 0 && !submitBody.trim())} onclick={submit}>
                {#if busy === 'submit'}<Spinner size={13} />{:else}<Icon name="send" size={14} />{/if}
                {busy === 'submit' ? 'Submitting…' : 'Submit review'}
              </button>
            </div>
          </section>

          <section class="ws-group" style="padding:9px" aria-label="Posted comments">
            <header class="ws-group-head">
              <span class="ws-group-name"><Icon name="send" size={13} /> Posted</span>
              <span class="ws-count">{posted.length}</span>
              <span class="grow"></span>
              {#if runningCheck}
                <button type="button" class="ws-btn-tiny" onclick={() => runningCheck.sessionId && openSession(runningCheck.sessionId)} title="Open the session of the running check">
                  <Spinner size={11} />Checking…
                </button>
              {:else if posted.length}
                <button type="button" class="ws-btn-tiny" class:is-busy={rowBusy === 'check'} disabled={rowBusy === 'check'}
                  title="A read-only session reads the current code and marks each posted comment" onclick={() => check()}>
                  {#if rowBusy === 'check'}<Spinner size={11} />{:else}<Icon name="list-checks" size={12} />{/if}
                  Check if addressed
                </button>
              {/if}
            </header>
            {#each posted as comment (comment.id)}
              {@const pstate = postedState(comment.id)}
              <div class="hl-review-finding" class:hl-stale={pstate === 'invalidated'} data-posted={comment.id} data-fresh={pstate}>
                <div class="hl-find-head hl-review-wrap">
                  {#if comment.path}<input type="checkbox" aria-label="Select this comment for a re-review" checked={picked.includes(`posted:${comment.id}`)} onchange={() => togglePick(`posted:${comment.id}`)} />{/if}
                  <span class="hl-chip">{comment.path || 'general'}{comment.line ? `:${comment.startLine && comment.startLine < comment.line ? `${comment.startLine}-` : ''}${comment.line}` : ''}</span>
                  {#if pstate !== 'current'}<span class="hl-chip warn" title={stateTitle(pstate)}>{stateLabel(pstate)}</span>{/if}
                  {#if comment.inReviewText}<span class="hl-chip" title="The line was outside the diff, so it went into the review text or a general comment">in review text</span>{/if}
                  <span class="hl-chip {comment.addressed ? chipClass(comment.addressed.status) : ''}" title={comment.addressed?.evidence ?? ''}>{verdictLabel(comment.addressed)}</span>
                  <span class="grow"></span>
                  {#if comment.url}
                    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Open on GitHub" title="Open on GitHub" onclick={() => openExternal(comment.url!)}>
                      <Icon name="external-link" size={12} />
                    </button>
                  {/if}
                </div>
                <div class="ws-faint small">{comment.body.slice(0, 220)}</div>
                {#if comment.addressed?.evidence && !comment.addressed.manual}<div class="ws-faint small">Evidence: {comment.addressed.evidence}</div>{/if}
                <div class="hl-row">
                  <span class="ws-faint small">{fmtTime(comment.postedAt)} · {short(comment.sha)}</span>
                  <span class="grow"></span>
                  <select class="hl-review-status" aria-label="Addressed status" value={comment.addressed?.status ?? ''} disabled={rowBusy === `mark:${comment.id}`}
                    onchange={(event) => mark({ postedId: comment.id }, (event.currentTarget as HTMLSelectElement).value)}>
                    <option value="">Not checked</option>
                    {#each STATUSES as status (status.value)}<option value={status.value}>{status.label}</option>{/each}
                  </select>
                </div>
              </div>
            {/each}
            {#if posted.length === 0}<p class="ws-faint small">Nothing posted from here yet.</p>{/if}
            {#if submissions.length}
              <div class="ws-faint small" style="margin-top:6px">Submitted reviews</div>
              {#each submissions as submission (submission.id)}
                <div class="hl-row hl-review-sub">
                  <span>{fmtTime(submission.at)} · {submission.event.toLowerCase().replace('_', ' ')} · {submission.count} comment(s)</span>
                  <span class="grow"></span>
                  {#if submission.url}
                    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Open the review on GitHub" title="Open the review on GitHub" onclick={() => openExternal(submission.url!)}>
                      <Icon name="external-link" size={12} />
                    </button>
                  {/if}
                </div>
              {/each}
            {/if}
          </section>

          <section class="ws-group" style="padding:9px" aria-label="Threads on GitHub">
            <header class="ws-group-head">
              <span class="ws-group-name"><Icon name="messages" size={13} /> On GitHub</span>
              {#if threads}<span class="ws-count">{threads.length}</span>{/if}
              <span class="grow"></span>
              <button type="button" class="ws-btn-tiny" class:is-busy={busy === 'threads'} disabled={busy === 'threads'} onclick={loadThreads}
                title="Read the review threads of the pull request: replies, and whether later commits moved the code (outdated)">
                {#if busy === 'threads'}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}
                {threads ? 'Refresh' : 'Load threads'}
              </button>
            </header>
            {#if threadsError}<p class="ws-faint small">Could not read the threads: {threadsError}</p>{/if}
            {#each threads ?? [] as thread (thread.id)}
              <div class="hl-review-finding" data-thread={thread.id}>
                <div class="hl-find-head hl-review-wrap">
                  <span class="hl-chip">{thread.path}{thread.line ? `:${thread.line}` : ''}</span>
                  {#if thread.outdated}<span class="hl-chip warn" title="Later commits changed the code under this comment">outdated</span>{/if}
                  {#if thread.mine}<span class="hl-chip info">yours</span>{/if}
                  <span class="hl-chip {thread.addressed ? chipClass(thread.addressed.status) : ''}" title={thread.addressed?.evidence ?? ''}>{verdictLabel(thread.addressed)}</span>
                  <span class="grow"></span>
                  {#if thread.url}
                    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Open the thread on GitHub" title="Open the thread on GitHub" onclick={() => openExternal(thread.url!)}>
                      <Icon name="external-link" size={12} />
                    </button>
                  {/if}
                </div>
                <div class="ws-faint small">{userLabel(thread.author, thread.authorName)}: {thread.body.slice(0, 200)}</div>
                {#each thread.replies as reply}
                  <div class="ws-faint small hl-review-reply">↳ {userLabel(reply.author, reply.authorName)}: {reply.body.slice(0, 160)}</div>
                {/each}
                <div class="hl-row">
                  <span class="grow"></span>
                  <button type="button" class="ws-btn-tiny" disabled={!!runningCheck || rowBusy === 'check'} title="Ask a read-only session whether this thread is addressed"
                    onclick={() => check({ threadIds: [thread.id] })}>
                    <Icon name="list-checks" size={12} />Check
                  </button>
                  <select class="hl-review-status" aria-label="Thread status" value={thread.addressed?.status ?? ''} disabled={rowBusy === `mark:${thread.id}`}
                    onchange={(event) => mark({ threadId: thread.id }, (event.currentTarget as HTMLSelectElement).value)}>
                    <option value="">Not checked</option>
                    {#each STATUSES as status (status.value)}<option value={status.value}>{status.label}</option>{/each}
                  </select>
                </div>
              </div>
            {/each}
            {#if threads && threads.length === 0}<p class="ws-faint small">No review threads on this pull request.</p>{/if}
          </section>

          <section class="ws-group" style="padding:9px" aria-label="Run history">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="activity" size={13} /> History</span><span class="ws-count">{selected.runs.length}</span></header>
            {#each selected.runs as run (run.id)}
              <div class="hl-review-run" class:on={run.id === shownRun?.id} data-run={run.id} data-state={run.state}>
                <button type="button" class="hl-review-run-head" onclick={() => (selectedRunId = run.id)} title="Show the findings of this run">
                  <span>{fmtTime(run.createdAt)} · {run.kind} · {short(run.headSha)}</span>
                  <span class="hl-chip {chipClass(run.state)}">
                    {#if ACTIVE.has(run.state)}<Spinner size={10} />{/if}{run.state}
                  </span>
                </button>
                {#if run.state === 'done'}<div class="ws-faint small">{run.verdict ?? 'no verdict'} · {run.findings?.length ?? 0} finding(s)</div>{/if}
                {#if run.state === 'interrupted'}<div class="ws-faint small">The engine stopped while this run was going. Resume it, or discard it.</div>{/if}
                {#if run.error}<div class="ws-faint small">{run.error}</div>{/if}
                <div class="hl-row" style="flex-wrap:wrap">
                  {#each run.slots ?? [] as slot (slot.slot)}
                    {#if slot.sessionId}
                      <button type="button" class="ws-btn-tiny" onclick={() => openSession(slot.sessionId!)} title={`Open the ${slot.label} session (${slot.state})`}>
                        <Icon name="arrow-up-right" size={12} />{slot.label}
                      </button>
                    {/if}
                  {:else}
                    {#each run.sessionIds as sessionId (sessionId)}
                      <button type="button" class="ws-btn-tiny" onclick={() => openSession(sessionId)}>
                        <Icon name="arrow-up-right" size={12} />Open session
                      </button>
                    {/each}
                  {/each}
                  <span class="grow"></span>
                  {#if ACTIVE.has(run.state)}
                    <button type="button" class="ws-btn-tiny" disabled={rowBusy === `stop:${run.id}`} onclick={() => act(`stop:${run.id}`, () => store.stopReview(selected!.id, run.id), 'Review stopped')}>
                      <Icon name="square" size={12} />Stop
                    </button>
                  {:else}
                    {#if run.state === 'interrupted'}
                      <button type="button" class="ws-btn-tiny" disabled={!!activeRun || rowBusy === `resume:${run.id}`} onclick={() => act(`resume:${run.id}`, () => store.resumeReview(selected!.id, run.id), 'Review resumed')}>
                        <Icon name="play" size={12} />Resume
                      </button>
                    {/if}
                    <button type="button" class="ws-btn-tiny" disabled={rowBusy === `discard:${run.id}`} aria-label="Discard this run"
                      onclick={() => { if (window.confirm('Discard this run and its review files?')) void act(`discard:${run.id}`, () => store.discardReviewRun(selected!.id, run.id)); }}>
                      <Icon name="trash" size={12} />Discard
                    </button>
                  {/if}
                </div>
              </div>
            {/each}
            {#if selected.runs.length === 0}<p class="ws-faint small">No run yet.</p>{/if}
          </section>
        </div>
      </div>
    {:else}
      <div class="hl-empty" style="height:auto">
        <div class="hl-empty-card">
          <h2>Review someone's pull request</h2>
          <p>Add a remote pull request by link or by browsing repositories, then start a single review or a complex one (two reviewers and a judge). Review sessions are read-only: they cannot change the repository, push or post. Findings, the diff and your drafted comments live here; nothing is posted until you submit.</p>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .hl-review-link { display: inline-flex; align-items: center; gap: 5px; background: none; border: 0; padding: 0; cursor: pointer; }
  .hl-review-link:hover { color: var(--accent); }
  .hl-review-loading { display: inline-flex; align-items: center; gap: 7px; }
  .hl-review-run { display: grid; gap: 4px; padding: 6px 0; border-top: 1px solid var(--line, rgba(127, 127, 127, 0.15)); }
  .hl-review-run:first-of-type { border-top: 0; }
  .hl-review-run-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; background: none; border: 0; padding: 0; cursor: pointer; font: 11px var(--mono); color: var(--muted); text-align: left; }
  .hl-review-run.on .hl-review-run-head { color: var(--text, inherit); }
  .hl-review-reply { padding-left: 10px; }
  .hl-review-sub { font: 11px var(--mono); color: var(--muted); }
  .hl-review-wrap { flex-wrap: wrap; row-gap: 4px; }
  .hl-fresh { flex-wrap: wrap; row-gap: 4px; }
  .hl-pick-bar { flex-wrap: wrap; row-gap: 4px; }
  .hl-stale { border-left: 2px solid var(--warn, #c9a227); padding-left: 7px; }
  .hl-post:not(:disabled) { color: var(--accent); }
  .hl-codeblock { border: 1px solid var(--line, rgba(127, 127, 127, 0.2)); border-radius: 6px; overflow: hidden; margin: 4px 0; }
  .hl-codehead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 3px 8px; font: 11px var(--mono); color: var(--muted); background: rgba(127, 127, 127, 0.08); }
  .hl-codehead > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .hl-code { margin: 0; padding: 4px 0; overflow-x: auto; font: 12px/1.5 var(--mono); white-space: pre; }
  .hl-cl { display: inline; padding: 0 8px 0 0; }
  .hl-cl-add { background: rgba(138, 154, 91, 0.16); color: #cfe0a8; }
  .hl-cl-del { background: rgba(190, 80, 70, 0.16); color: #e0a8a0; }
  .hl-ln { display: inline-block; min-width: 3.2ch; padding: 0 6px; text-align: right; color: var(--muted); opacity: 0.7; user-select: none; }
  .hl-review-status { width: auto; min-width: 0; height: auto; padding: 3px 6px; font-size: 11px; }
</style>
