<script lang="ts">
import { tick as nextTick, untrack } from 'svelte';
import type { AddressedStatus, AddressedVerdict, ContextTier, DiffFile, Finding, FindingSnippet, PullRequest, RepoSuggestion, RepoSuggestions, ReviewCommentDraft, ReviewConfiguration, ReviewFreshness, ReviewItemFreshness, ReviewRun, ReviewThread } from '@howlness/protocol';
import { api } from '../api';
import { fmtTime } from '../format';
import { githubNames } from '../githubNames.svelte';
import type { IconName } from '../icons';
import { readSize, writeSize } from '../layout';
import { findingComment, findingQuote, findingSuggestion, githubBlobUrl, newSideLines, threadQuote } from '../reviewLinks';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import SearchSelect from './SearchSelect.svelte';
import Spinner from './Spinner.svelte';

let selectedId = $state<string | null>(null);
let adding = $state(false);
let splitWidth = $state(readSize('reviews-rail', 240, 180, 420));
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
/** The draft being removed. */
let removingDraft = $state<string | null>(null);
/** The run whose findings are shown; null follows the latest run. */
let selectedRunId = $state<string | null>(null);
/** A run (or comment) whose action is in flight. */
let rowBusy = $state<string | null>(null);
let threads = $state<ReviewThread[] | null>(null);
let threadsError = $state<string | null>(null);
/** What the last poll of the pull request found; null until the first answer. */
let freshness = $state<ReviewFreshness | null>(null);
let polling = $state(false);
let diffError = $state<string | null>(null);
type Panel = 'findings' | 'discussion' | 'drafts' | 'history';
let panel = $state<Panel>('discussion');
// Stored as "hidden" flags: an empty store reads as 0, which keeps both panels open by default.
let listOpen = $state(readSize('reviews-list-hidden', 0, 0, 1) === 0);
let drawerOpen = $state(readSize('reviews-drawer-hidden', 0, 0, 1) === 0);
let drawerWidth = $state(readSize('reviews-drawer', 400, 280, 760));
const PANELS: Array<{ id: Panel; label: string; icon: IconName }> = [
  { id: 'discussion', label: 'GitHub', icon: 'messages' },
  { id: 'findings', label: 'Findings', icon: 'scan-search' },
  { id: 'drafts', label: 'Pending review', icon: 'square-pen' },
  { id: 'history', label: 'History', icon: 'clock' },
];

function setList(open: boolean): void {
  listOpen = open;
  writeSize('reviews-list-hidden', open ? 0 : 1);
}

function setDrawer(open: boolean): void {
  drawerOpen = open;
  writeSize('reviews-drawer-hidden', open ? 0 : 1);
}

function showPanel(id: Panel): void {
  panel = id;
  setDrawer(true);
}

function togglePanel(id: Panel): void {
  if (panel === id && drawerOpen) setDrawer(false);
  else showPanel(id);
}

type DiffRow = { kind: 'add' | 'del' | 'hunk' | 'ctx'; text: string; old: number | null; new: number | null };

function diffRows(patch: string): DiffRow[] {
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const rows: DiffRow[] = [];
  for (const text of patch.replace(/\n+$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
    if (hunk) {
      inHunk = true;
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      rows.push({ kind: 'hunk', text, old: null, new: null });
    } else if (!inHunk) {
      // The "diff --git", "---" and "+++" header repeats the path the file picker already shows.
      continue;
    } else if (text.startsWith('+')) rows.push({ kind: 'add', text, old: null, new: newLine++ });
    else if (text.startsWith('-')) rows.push({ kind: 'del', text, old: oldLine++, new: null });
    else if (text.startsWith('\\')) rows.push({ kind: 'ctx', text, old: null, new: null });
    else rows.push({ kind: 'ctx', text, old: oldLine++, new: newLine++ });
  }
  return rows;
}

function stepFile(delta: number): void {
  const at = files.findIndex((file) => file.path === openFile);
  const next = files[at + delta];
  if (next) openFile = next.path;
}

function commentOn(line: number): void {
  showPanel('drafts');
  composing = true;
  commentLine = line;
}

/** Opens the comment box under a diff line. */
function composeAt(line: number): void {
  inlineLine = inlineLine === line ? null : line;
  inlineBody = '';
}

/** The signed-in GitHub login, from the last thread load: marks the user's own replies. */
let viewer = $state<string | null>(null);
/** Inline cards opened or closed by hand: `f:<finding>` (open by default) and `t:<thread>` (closed by default). */
let toggled = $state<Record<string, boolean>>({});
const isOpen = (key: string, byDefault: boolean) => toggled[key] ?? byDefault;
/** Edited proposed comments per finding, until they are added to the review. */
let proposals = $state<Record<string, string>>({});
/** Reply text being written per thread. */
let replyText = $state<Record<number, string>>({});
let inlineLine = $state<number | null>(null);
let inlineBody = $state('');

type Inline = { kind: 'finding'; finding: Finding } | { kind: 'thread'; thread: ReviewThread } | { kind: 'draft'; draft: ReviewCommentDraft };
const inlineLineOf = (item: Inline) => (item.kind === 'finding' ? item.finding.line : item.kind === 'thread' ? (item.thread.outdated ? null : item.thread.line) : item.draft.line);

/** Places findings, threads and new comments under the diff row of their line; the rest are listed after the diff. */
function placeInline(path: string, rows: DiffRow[]): { at: Map<number, Inline[]>; off: Inline[] } {
  const items: Inline[] = [
    ...findings.filter((finding) => finding.file === path).map((finding) => ({ kind: 'finding' as const, finding })),
    ...(threads ?? []).filter((thread) => thread.path === path).map((thread) => ({ kind: 'thread' as const, thread })),
    ...store.drafts.filter((draft) => draft.path === path && !draft.findingId && !draft.inReplyTo).map((draft) => ({ kind: 'draft' as const, draft })),
  ];
  const rowOf = new Map<number, number>();
  rows.forEach((row, index) => { if (row.new !== null) rowOf.set(row.new, index); });
  const at = new Map<number, Inline[]>();
  const off: Inline[] = [];
  for (const item of items) {
    const line = inlineLineOf(item);
    const index = line ? rowOf.get(line) : undefined;
    if (index === undefined) off.push(item);
    else at.set(index, [...(at.get(index) ?? []), item]);
  }
  return { at, off };
}

const draftFor = (finding: Finding) => store.drafts.find((item) => item.findingId === finding.id && !item.inReplyTo) ?? null;
const proposalOf = (finding: Finding) => proposals[finding.id] ?? draftFor(finding)?.body ?? findingComment(finding);
const replyDrafts = (thread: ReviewThread) => store.drafts.filter((item) => item.inReplyTo === thread.id);
const firstLine = (text: string) => text.trim().split('\n')[0].replace(/[*_`#>]/g, '').slice(0, 140);
const isMe = (login: string | null | undefined) => !!login && !!viewer && login.toLowerCase() === viewer.toLowerCase();

/** Where a finding stands on GitHub. */
function findingStatus(finding: Finding): { label: string; cls: string } | null {
  if (alreadyPosted(finding)) return { label: 'Posted', cls: 'ok' };
  const existing = draftFor(finding);
  if (!existing) return null;
  if (existing.ghId) return existing.ghBody === existing.body ? { label: 'In pending review', cls: 'info' } : { label: 'Pending review · unsynced edit', cls: 'warn' };
  return { label: 'Local draft', cls: '' };
}

/** Saves the local drafts into the private pending GitHub review, asking first when the pull request moved on. */
async function syncPending(): Promise<boolean> {
  const id = selected!.id;
  const check = await store.reviewHead(id);
  if (check.stale && !window.confirm('The PR has new commits. These comments may point at older lines. Add them to your pending review anyway?')) return false;
  await store.saveReviewDraft(id, submitBody, check.stale > 0);
  return true;
}

/** Adds findings, with their proposed comments, to the private pending review. Nothing is published. */
async function addFindings(list: Finding[], key = 'add-findings') {
  if (!selected) return;
  const id = selected.id;
  const todo = list.filter((finding) => !alreadyPosted(finding));
  if (!todo.length) return;
  await act(key, async () => {
    for (const finding of todo) {
      const body = proposalOf(finding).trim();
      if (!body) continue;
      const existing = draftFor(finding);
      if (!existing) await store.addDraft(id, { path: finding.file, line: finding.line ?? 1, startLine: finding.startLine ?? null, body, findingId: finding.id });
      else if (existing.body !== body) await store.updateReviewDraft(id, existing.id, body);
    }
    for (const finding of todo) delete proposals[finding.id];
    if (await syncPending()) store.toast('info', `${todo.length} comment(s) in your pending review on GitHub. Only you can see them until you submit.`);
  });
}

async function addLineComment(line: number) {
  if (!selected || !openFile || !inlineBody.trim()) return;
  const id = selected.id;
  const path = openFile;
  await act('inline-comment', async () => {
    await store.addDraft(id, { path, line, body: inlineBody });
    inlineLine = null;
    inlineBody = '';
    if (await syncPending()) store.toast('info', 'Comment added to your pending review on GitHub.');
  });
}

async function replyToReview(thread: ReviewThread) {
  if (!selected || !thread.nodeId) return;
  const id = selected.id;
  const body = (replyText[thread.id] ?? '').trim();
  if (!body) return;
  await act(`reply:${thread.id}`, async () => {
    await store.addDraft(id, { path: thread.path, line: thread.line ?? 1, body, inReplyTo: thread.id, inReplyToNode: thread.nodeId });
    replyText[thread.id] = '';
    if (await syncPending()) store.toast('info', 'Reply added to your pending review on GitHub.');
  });
}

/** Publishes a reply now, outside the pending review, after one confirmation. */
async function replyNow(thread: ReviewThread, body: string, draftId?: string) {
  if (!selected || !body.trim()) return;
  const id = selected.id;
  const preview = body.length > 400 ? `${body.slice(0, 400)}…` : body;
  if (!window.confirm(`Post this reply on ${thread.path}${thread.line ? `:${thread.line}` : ''} to GitHub now, as you?\n\n${preview}`)) return;
  await act(`reply:${thread.id}`, async () => {
    await store.replyToThread(id, thread.id, body.trim());
    if (draftId) await store.removeDraft(id, draftId);
    else replyText[thread.id] = '';
    await loadThreads();
  }, 'Reply posted to GitHub');
}

/** The newest AI review session: discussing a finding continues there. */
const discussSession = $derived.by(() => {
  for (const run of selected?.runs ?? []) {
    const id = run.judgeSessionId ?? run.slots?.find((slot) => slot.slot === 'review')?.sessionId ?? run.sessionIds?.[0];
    if (id) return id;
  }
  return null;
});

/** Quotes into the review session's message box, unsent, and opens it. */
function discuss(quotes: string[]) {
  if (!selected || !discussSession || !quotes.length) return;
  const added = store.quoteInto(discussSession, selected.scopeId, quotes);
  if (added < quotes.length) store.toast('error', `Only ${added} of ${quotes.length} item(s) were quoted: a message holds at most 10 quotes.`);
  openSession(discussSession);
}

const quoteFinding = (finding: Finding) => findingQuote(finding, proposalOf(finding), shownRun?.headSha);
const quoteThread = (thread: ReviewThread) => threadQuote(thread,
  (index) => { const post = index ? thread.replies[index - 1] : thread; return person(post.author, post.authorName); }, selected?.headSha);

/** Opens a finding's file and scrolls its inline card into view. */
async function goToFinding(finding: Finding) {
  if (files.some((file) => file.path === finding.file)) openFile = finding.file;
  toggled[`f:${finding.id}`] = true;
  await nextTick();
  document.querySelector(`[data-inline-finding="${CSS.escape(finding.id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

async function goToThread(thread: ReviewThread) {
  if (files.some((file) => file.path === thread.path)) openFile = thread.path;
  toggled[`t:${thread.id}`] = true;
  await nextTick();
  document.querySelector(`[data-inline-thread="${thread.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
let threadSearch = $state('');
let selectedThread = $state<number | null>(null);
let editingDraft = $state<string | null>(null);
let editBody = $state('');
let commentLine = $state(1);
let commentBody = $state('');
let composing = $state(false);
let summaryCache = new Map<string, string>();
const pr = $derived(freshness?.pr);
let setupDialog: HTMLDialogElement;
let reviewKind = $state<'single' | 'complex'>('single');
let reviewModel = $state('');
let reviewAgent = $state('code-reviewer');
let reviewThinking = $state('high');
let reviewContext = $state<ContextTier>('default');
let reviewLimit = $state<number | undefined>(undefined);
let reviewSetupInitialized = false;
const configuredModel = $derived(store.models.find((model) => `${model.provider}/${model.id}` === reviewModel));
const effortLevels = $derived(configuredModel?.thinkingLevels?.length ? configuredModel.thinkingLevels : ['low', 'medium', 'high', 'xhigh', 'max']);
const modelOptions = $derived([
  { value: '', label: 'Use default model' },
  ...store.models.map((model) => ({ value: `${model.provider}/${model.id}`, label: model.name, hint: `${model.contextWindow ? `${Math.round(model.contextWindow / 1000)}k context` : ''}${model.copilotUsage ? ` · ${model.copilotUsage}` : ''}` })),
]);
const agents = $derived(store.presets.filter((preset) => !preset.disabled && !preset.hidden).map((preset) => ({ value: preset.id, label: preset.name, hint: preset.description ?? '' })));
const commenters = $derived([...new Set([
  ...(threads ?? []).flatMap((thread) => [thread.author, ...thread.replies.map((reply) => reply.author)]),
  ...(pr?.comments ?? []).map((comment) => comment.author),
  ...(pr?.reviewers ?? []).filter((reviewer) => reviewer.state === 'COMMENTED').map((reviewer) => reviewer.login),
].filter((person): person is string => !!person))]);
const approvers = $derived(pr?.reviewers.filter((reviewer) => reviewer.state === 'APPROVED').map((reviewer) => reviewer.login) ?? []);
const requestedChanges = $derived(pr?.reviewers.filter((reviewer) => reviewer.state === 'CHANGES_REQUESTED').map((reviewer) => reviewer.login) ?? []);
const person = (login: string | null | undefined, name?: string | null) => githubNames.label(selected?.host, login, name);
const filteredThreads = $derived((threads ?? []).filter((thread) =>
  `${thread.path} ${thread.author} ${person(thread.author, thread.authorName)} ${thread.body} ${thread.replies.map((reply) => `${reply.author} ${person(reply.author, reply.authorName)} ${reply.body}`).join(' ')}`.toLowerCase().includes(threadSearch.toLowerCase())));
const focusedThread = $derived(filteredThreads.find((thread) => thread.id === selectedThread) ?? filteredThreads[0] ?? null);
let pollError = $state<string | null>(null);
/** The page is on screen: polling pauses while the window is hidden or minimised. */
let visible = $state(typeof document === 'undefined' || document.visibilityState !== 'hidden');
let tick = $state(Date.now());
/** Findings, drafts and posted comments ticked for a targeted re-review (`finding:<run>:<id>`, `draft:<id>`, `posted:<id>`). */
let picked = $state<string[]>([]);
/** The comment being posted (a finding id, or a draft id). */
let posting = $state<string | null>(null);
const POLL_MS = 15_000;
let hiddenAt: number | null = null;

const ACTIVE = new Set<ReviewRun['state']>(['queued', 'running']);
const REVIEW_VERDICTS: Record<string, string> = { APPROVE: 'No issues found', APPROVE_WITH_CHANGES: 'Suggestions', REVISE: 'Changes needed' };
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
const shownRun = $derived(selected?.runs.find((run) => run.id === selectedRunId) ?? selected?.runs[0] ?? null);
const findings = $derived(shownRun?.findings ?? []);
const posted = $derived([...(selected?.posted ?? [])].reverse());
const submissions = $derived(selected?.submissions ?? []);
const runningCheck = $derived(selected?.checks?.find((check) => check.state === 'running') ?? null);
/** The pull request moved on after its last completed review. */
const headMoved = $derived(!!(lastDone?.headSha && selected?.headSha && lastDone.headSha !== selected.headSha));

$effect(() => {
  if (store.tab !== 'reviews') {
    hiddenAt = Date.now();
    return;
  }
  const refreshThreads = hiddenAt !== null && Date.now() - hiddenAt >= POLL_MS;
  hiddenAt = null;
  untrack(() => {
    void store.loadReviews().catch((error) => store.toast('error', errorText(error)));
    if (refreshThreads && selectedKey) void loadThreads();
  });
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
    freshness = null;
    pollError = null;
    picked = [];
    threadSearch = '';
    selectedThread = null;
    editingDraft = null;
    commentBody = '';
    composing = false;
    toggled = {};
    proposals = {};
    replyText = {};
    inlineLine = null;
    inlineBody = '';
    submitBody = summaryCache.get(id) ?? selected?.pendingReview?.summary ?? selected?.pendingReview?.body ?? '';
    void loadReview(id);
    void loadThreads();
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
  if (!id || !visible || store.tab !== 'reviews') return;
  void untrack(() => pollFreshness(id));
  const timer = setInterval(() => void pollFreshness(id), POLL_MS);
  const clock = setInterval(() => { tick = Date.now(); }, 5000);
  return () => { clearInterval(timer); clearInterval(clock); };
});

// While a review or an addressed check runs, keep its state fresh.
$effect(() => {
  if (store.tab !== 'reviews' || (!activeRun && !runningCheck)) return;
  const timer = setInterval(() => void store.loadReviews(), 2500);
  return () => clearInterval(timer);
});

async function loadReview(id: string) {
  files = [];
  openFile = null;
  busy = 'load';
  diffError = null;
  try {
    const [diff] = await Promise.all([
      api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`),
      store.loadReviewDrafts(id),
    ]);
    if (selected?.id !== id) return;
    files = diff.files;
    openFile = files.find((file) => file.path === focusedThread?.path)?.path ?? files[0]?.path ?? null;
  } catch (error) {
    if (selected?.id === id) diffError = errorText(error);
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
    if (result.pr) {
      githubNames.load(selected.host, [
        result.pr.author,
        ...result.pr.assignees,
        ...result.pr.reviewers.map((reviewer) => reviewer.login),
        ...result.pr.comments.map((comment) => comment.author),
      ]);
    }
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
  try {
    const diff = await api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`);
    if (selected?.id !== id) return;
    files = diff.files;
    diffError = null;
    if (!files.some((file) => file.path === openFile)) openFile = files[0]?.path ?? null;
  } catch (error) {
    if (selected?.id === id) diffError = errorText(error);
  }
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
    await store.startReview(selected.id, 'single', focusOf(keys), shownRun?.configuration);
    selectedRunId = null;
    picked = [];
    showPanel('findings');
    store.toast('info', `Re-reviewing ${keys.length} item(s) at the current head. Its session is read-only and appears in the Harness sidebar.`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

const selectedScope = $derived((store.app?.scopes ?? []).find((item) => item.id === selected?.scopeId));
const canOpenCode = $derived(selectedScope?.kind === 'repo' && selectedScope.host === selected?.host && selectedScope.repo === selected?.repo);
const blobLink = (sha: string | null | undefined, file: string, start?: number | null, end?: number | null) =>
  selected ? githubBlobUrl(selected, sha, file, start, end) : null;
const openReviewedCode = (file: string, line?: number | null, sha?: string | null) =>
  act('open-code', () => api.post(`/api/reviews/${selected!.id}/open`, { target: 'vscode', file, line, sha }));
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

async function start(kind: 'single' | 'complex', configuration?: ReviewConfiguration) {
  if (!selected) return;
  busy = 'start';
  try {
    await store.startReview(selected.id, kind, undefined, configuration);
    selectedRunId = null;
    showPanel('findings');
    setupDialog?.close();
    store.toast('info', `Review started (${kind}). Its sessions are read-only and appear in the Workspace sidebar under the scope.`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

function openReviewSetup() {
  if (!reviewSetupInitialized) {
    reviewThinking = store.app?.settings.defaultThinking ?? 'high';
    reviewModel = store.app?.settings.defaultModel ?? '';
    reviewSetupInitialized = true;
  }
  setupDialog.showModal();
}

function startConfiguredReview() {
  const context: Partial<ReviewConfiguration> = store.backend === 'copilot'
    ? reviewContext === 'long_context' ? { contextTier: reviewContext } : {}
    : reviewLimit ? { contextLimit: reviewLimit } : {};
  void start(reviewKind, {
    backend: store.backend,
    presetId: reviewAgent,
    ...(reviewModel ? { model: reviewModel } : {}),
    thinking: reviewThinking,
    ...context,
  });
}

/** Posts one comment to GitHub now, in the user's name, after one confirmation. */
async function postNow(key: string, input: { path: string; line: number; startLine?: number | null; body: string; findingId?: string | null; draftId?: string | null }, stale: boolean): Promise<boolean> {
  if (!selected) return false;
  const reviewId = selected.id;
  const where = `${input.path}:${input.startLine && input.startLine < input.line ? `${input.startLine}-` : ''}${input.line}`;
  const preview = input.body.length > 400 ? `${input.body.slice(0, 400)}…` : input.body;
  if (!window.confirm(`Post this comment on ${where} to GitHub now, as you?\n\n${preview}`)) return false;
  posting = key;
  try {
    let force = false;
    if (stale && !window.confirm('The pull request has new commits since this was written, so its line may have moved. Post anyway?')) return false;
    force = stale;
    const posted = await store.postReviewComment(reviewId, { ...input, force });
    store.toast('info', posted.inReviewText ? 'Posted as a general comment (the line is outside the diff)' : 'Comment posted to GitHub');
    void pollFreshness(reviewId);
    return true;
  } catch (error) {
    store.toast('error', errorText(error));
    return false;
  } finally {
    posting = null;
  }
}

const alreadyPosted = (finding: Finding) => posted.some((item) => item.findingId === finding.id && item.path === finding.file && item.line === (finding.line ?? null));

async function removeDraft(id: string) {
  if (!selected) return;
  if (store.drafts.find((draft) => draft.id === id)?.ghId && !window.confirm('Remove this comment from your pending GitHub review? It has not been published.')) return;
  removingDraft = id;
  try {
    await store.removeDraft(selected.id, id);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    removingDraft = null;
  }
  }

  function chooseThread(thread: ReviewThread) {
    selectedThread = thread.id;
    if (files.some((file) => file.path === thread.path)) openFile = thread.path;
  }

  const pickedFindings = $derived(findings.filter((finding) => picked.includes(findingKey(finding))));

  function nextThread(delta: number) {
    const index = filteredThreads.findIndex((thread) => thread.id === focusedThread?.id);
    const next = filteredThreads[index + delta];
    if (next) chooseThread(next);
  }

  async function addManualComment() {
    if (!selected || !openFile || !commentBody.trim()) return;
    await act('manual-draft', async () => {
      await store.addDraft(selected!.id, { path: openFile!, line: commentLine, body: commentBody });
      commentBody = '';
    });
  }

  async function saveToGitHub() {
    if (!selected) return;
    const id = selected.id;
    busy = 'save-draft';
    try {
      const check = await store.reviewHead(id);
      if (check.stale && !window.confirm('The PR has new commits. These comments may point at older lines. Save the pending draft anyway?')) return;
      await store.saveReviewDraft(id, submitBody, check.stale > 0);
      store.toast('info', 'Pending review saved on GitHub. Only you can see it until you submit.');
    } catch (error) {
      store.toast('error', errorText(error));
    } finally {
      busy = null;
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
    if (selected?.id === reviewId) {
      for (const thread of result.threads) {
        githubNames.remember(selected.host, thread.author, thread.authorName);
        for (const reply of thread.replies) githubNames.remember(selected.host, reply.author, reply.authorName);
      }
      threads = result.threads;
      viewer = result.viewer;
      if (selectedThread === null && result.threads[0]) chooseThread(result.threads[0]);
    }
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

{#snippet findingCard(finding: Finding)}
  {@const state = findingState(finding)}
  {@const suggestion = findingSuggestion(finding)}
  {@const current = replacedLines(finding)}
  {@const first = finding.startLine ?? finding.line}
  {@const reviewedSha = shownRun?.headSha}
  {@const status = findingStatus(finding)}
  {@const existing = draftFor(finding)}
  {@const open = isOpen(`f:${finding.id}`, true)}
  {@const proposal = proposalOf(finding)}
  {@const edited = proposals[finding.id] !== undefined && proposals[finding.id] !== (existing?.body ?? findingComment(finding))}
  <div class="hl-inline hl-inline-finding" class:hl-stale={state === 'invalidated'} data-inline-finding={finding.id} data-fresh={state}>
    <div class="hl-find-head hl-review-wrap">
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-expanded={open} aria-label={open ? 'Collapse this finding' : 'Expand this finding'}
        onclick={() => (toggled[`f:${finding.id}`] = !open)}><Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} /></button>
      <Icon name="scan-search" size={12} />
      <span class="hl-sev {finding.severity}">{finding.severity}</span>
      <span class="small">{finding.file}{finding.line ? `:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span>
      {#if status}<span class="hl-chip {status.cls}">{status.label}</span>{/if}
      {#if state !== 'current'}<span class="hl-chip warn" title={stateTitle(state)}>{stateLabel(state)}</span>{/if}
      {#if !open}<span class="ws-faint small hl-inline-peek">{firstLine(finding.problem)}</span>{/if}
    </div>
    {#if open}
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
        <div class="hl-codeblock" data-related>
          <div class="hl-codehead">
            <span title={snippet.label ?? ''}>{snippet.label ?? 'Related code'} · {snippetRange(snippet)}</span>
            <span class="grow"></span>
            {#if link}<button type="button" class="ws-btn-tiny" onclick={() => openExternal(link)}><Icon name="external-link" size={11} />GitHub</button>{/if}
            {#if canOpenCode && snippet.file}<button type="button" class="ws-btn-tiny" disabled={rowBusy === 'open-code'} onclick={() => openReviewedCode(snippet.file, snippet.startLine, reviewedSha)}><Icon name="open-vscode" size={11} />VS Code</button>{/if}
          </div>
          <pre class="hl-code">{#each lines(snippet.code) as text, index}<span class="hl-cl"><span class="hl-ln">{snippet.startLine ? snippet.startLine + index : ''}</span> {text}</span>
{/each}</pre>
        </div>
      {/each}
      {#if !alreadyPosted(finding)}
        <label class="hl-field"><span>Proposed comment{edited ? ' (edited)' : ''}</span>
          <textarea rows="4" value={proposal} disabled={!!existing?.ghId && rowBusy !== null}
            oninput={(event) => (proposals[finding.id] = event.currentTarget.value)}></textarea>
        </label>
      {/if}
      <div class="hl-row hl-review-wrap">
        {#if !alreadyPosted(finding)}
          <button type="button" class="ws-btn-tiny" class:is-busy={rowBusy === `add:${finding.id}`} disabled={rowBusy !== null || !proposal.trim() || (!!existing?.ghId && existing.ghBody === proposal && existing.body === proposal)}
            title="Add to your private pending review on GitHub. Nothing is published until you submit the review."
            onclick={() => addFindings([finding], `add:${finding.id}`)}>
            {#if rowBusy === `add:${finding.id}`}<Spinner size={11} />{:else}<Icon name="message-square-plus" size={12} />{/if}
            {existing?.ghId ? 'Update in review' : 'Add to review'}
          </button>
          <button type="button" class="ws-btn-tiny hl-post" class:is-busy={posting === finding.id} disabled={posting !== null || !finding.line || !!existing?.ghId || !proposal.trim()}
            title={existing?.ghId ? 'It is in your pending review: submit the review, or remove it first' : !finding.line ? 'This finding has no line to comment on' : 'Post this comment to GitHub now, in your name (asks once)'}
            onclick={() => postNow(finding.id, { path: finding.file, line: finding.line!, startLine: finding.startLine ?? null, body: proposal, findingId: finding.id, draftId: existing && !existing.ghId ? existing.id : null }, state !== 'current')}>
            {#if posting === finding.id}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}Post now
          </button>
          {#if edited}<button type="button" class="ws-btn-tiny" title="Go back to the saved comment" onclick={() => delete proposals[finding.id]}>Reset</button>{/if}
          {#if existing}
            <button type="button" class="ws-btn-tiny" disabled={removingDraft === existing.id} title="Remove this comment from your review" onclick={() => removeDraft(existing.id)}><Icon name="x" size={12} />Remove from review</button>
          {/if}
        {/if}
        <span class="grow"></span>
        {#if discussSession}<button type="button" class="ws-btn-tiny" title="Quote this in the AI review session, to discuss it with Copilot" onclick={() => discuss([quoteFinding(finding)])}><Icon name="messages" size={12} />Discuss</button>{/if}
        {#if blobLink(reviewedSha, finding.file, first, finding.line)}
          <button type="button" class="ws-btn-tiny" title="Open this code on GitHub at the reviewed commit" onclick={() => openExternal(blobLink(reviewedSha, finding.file, first, finding.line)!)}><Icon name="external-link" size={12} />GitHub</button>
        {/if}
        {#if canOpenCode && finding.file}
          <button type="button" class="ws-btn-tiny" disabled={rowBusy === 'open-code'} title="Open this file in VS Code at the reviewed commit" onclick={() => openReviewedCode(finding.file, first, reviewedSha)}><Icon name="open-vscode" size={12} />VS Code</button>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet threadCard(thread: ReviewThread, withHunk: boolean)}
  {@const open = isOpen(`t:${thread.id}`, false)}
  {@const pending = replyDrafts(thread)}
  {@const text = replyText[thread.id] ?? ''}
  <div class="hl-inline hl-inline-thread" class:mine={thread.mine} data-inline-thread={thread.id}>
    <button type="button" class="hl-find-head hl-review-wrap hl-inline-toggle" aria-expanded={open} onclick={() => (toggled[`t:${thread.id}`] = !open)}>
      <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
      <Icon name="messages" size={12} />
      <strong class="small">{person(thread.author, thread.authorName)}</strong>
      {#if thread.mine}<span class="hl-chip hl-you">You</span>{/if}
      {#if thread.replies.length}<span class="hl-chip">{thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</span>{/if}
      {#if pending.length}<span class="hl-chip info">{pending.length} reply draft{pending.length === 1 ? '' : 's'}</span>{/if}
      {#if thread.outdated}<span class="hl-chip warn">outdated</span>{/if}
      {#if thread.addressed}<span class="hl-chip {chipClass(thread.addressed.status)}">{verdictLabel(thread.addressed)}</span>{/if}
      {#if !open}<span class="ws-faint small hl-inline-peek">{firstLine(thread.body)}</span>{/if}
    </button>
    {#if open}
      {#if withHunk && thread.diffHunk}<pre class="hl-code hl-inline-hunk">{thread.diffHunk.split('\n').slice(-6).join('\n')}</pre>{/if}
      <div class="hl-inline-post" class:mine={thread.mine}><Markdown text={thread.body} /></div>
      {#each thread.replies as reply}
        <div class="hl-inline-post" class:mine={isMe(reply.author)}>
          <div class="ws-faint small"><strong>{person(reply.author, reply.authorName)}</strong>{#if isMe(reply.author)} <span class="hl-chip hl-you">You</span>{/if}{reply.createdAt ? ` · ${fmtTime(reply.createdAt)}` : ''}</div>
          <Markdown text={reply.body} />
        </div>
      {/each}
      {#each pending as reply (reply.id)}
        <div class="hl-inline-post mine" data-reply-draft={reply.id}>
          <div class="hl-row hl-review-wrap"><span class="hl-chip hl-you">You</span><span class="hl-chip {reply.ghId ? 'info' : ''}">{reply.ghId ? 'In pending review' : 'Local draft'}</span>
            <span class="grow"></span>
            {#if !reply.ghId}<button type="button" class="ws-btn-tiny hl-post" disabled={rowBusy !== null} onclick={() => replyNow(thread, reply.body, reply.id)}><Icon name="send" size={12} />Post now</button>{/if}
            <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Remove this reply draft" disabled={removingDraft === reply.id} onclick={() => removeDraft(reply.id)}><Icon name="x" size={12} /></button>
          </div>
          <Markdown text={reply.body} />
        </div>
      {/each}
      <label class="hl-field"><span>Reply</span>
        <textarea rows="3" value={text} placeholder="Write a reply…" oninput={(event) => (replyText[thread.id] = event.currentTarget.value)}></textarea>
      </label>
      <div class="hl-row hl-review-wrap">
        <button type="button" class="ws-btn-tiny" class:is-busy={rowBusy === `reply:${thread.id}`} disabled={rowBusy !== null || !text.trim() || !thread.nodeId}
          title={thread.nodeId ? 'Add to your private pending review. Nothing is published until you submit the review.' : 'Refresh the threads first'}
          onclick={() => replyToReview(thread)}><Icon name="message-square-plus" size={12} />Add to pending review</button>
        <button type="button" class="ws-btn-tiny hl-post" disabled={rowBusy !== null || !text.trim()} title="Post this reply now, in your name (asks once)"
          onclick={() => replyNow(thread, text)}><Icon name="send" size={12} />Post reply now</button>
        <span class="grow"></span>
        {#if discussSession}<button type="button" class="ws-btn-tiny" title="Quote this thread in the AI review session" onclick={() => discuss([quoteThread(thread)])}><Icon name="messages" size={12} />Quote to Copilot</button>{/if}
        {#if thread.url}<button type="button" class="ws-btn-tiny" onclick={() => openExternal(thread.url!)}><Icon name="external-link" size={12} />Open on GitHub</button>{/if}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet draftCard(item: ReviewCommentDraft)}
  <div class="hl-inline hl-inline-draft mine" data-inline-draft={item.id}>
    <div class="hl-find-head hl-review-wrap">
      <Icon name="square-pen" size={12} /><span class="hl-chip hl-you">You</span>
      <span class="hl-chip {item.ghId ? 'info' : ''}">{item.ghId ? 'In pending review' : 'Local draft'}</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny" onclick={() => showPanel('drafts')}>Pending review</button>
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Remove this comment" disabled={removingDraft === item.id} onclick={() => removeDraft(item.id)}><Icon name="x" size={12} /></button>
    </div>
    <Markdown text={item.body} />
  </div>
{/snippet}

{#snippet inlineItem(item: Inline, withHunk: boolean)}
  {#if item.kind === 'finding'}{@render findingCard(item.finding)}
  {:else if item.kind === 'thread'}{@render threadCard(item.thread, withHunk)}
  {:else}{@render draftCard(item.draft)}{/if}
{/snippet}

<dialog bind:this={setupDialog} class="hl-review-dialog" aria-labelledby="review-setup-title">
  <form onsubmit={(event) => { event.preventDefault(); startConfiguredReview(); }}>
    <header class="hl-row"><h2 id="review-setup-title">AI code review</h2><span class="grow"></span>
      <button type="button" class="ws-btn-small" aria-label="Close review setup" onclick={() => setupDialog.close()}><Icon name="x" size={14} /></button>
    </header>
    <p class="ws-faint small">Choose the depth. Reviewers can read code but cannot change it or publish comments.</p>
    <div class="hl-review-modes">
      <label class:on={reviewKind === 'single'}><input type="radio" name="review-depth" value="single" bind:group={reviewKind} />
        <strong>Single review</strong><span>One reviewer reads the PR, its instructions, tests and discussion. Faster and uses fewer credits.</span>
      </label>
      <label class:on={reviewKind === 'complex'}><input type="radio" name="review-depth" value="complex" bind:group={reviewKind} />
        <strong>Deep review</strong><span>Two independent reviewers, then a judge checks and merges their findings. More thorough, slower and uses more credits.</span>
      </label>
    </div>
    <div class="hl-review-options">
      <div class="hl-field"><span>Agent</span><SearchSelect options={agents} value={reviewAgent} ariaLabel="Review agent" onchange={(value) => reviewAgent = value} /></div>
      <div class="hl-field"><span>Model</span><SearchSelect options={modelOptions} value={reviewModel} ariaLabel="Review model" onchange={(value) => { reviewModel = value; const model = store.models.find((item) => `${item.provider}/${item.id}` === value); if (model?.thinkingLevels.length && !model.thinkingLevels.includes(reviewThinking)) reviewThinking = model.thinkingLevels[0]; }} /></div>
      <label class="hl-field"><span>Effort</span><select bind:value={reviewThinking} aria-label="Review effort">{#each effortLevels as level}<option value={level}>{level}</option>{/each}</select></label>
      {#if store.backend === 'copilot'}
        <label class="hl-field"><span>Context size</span><select bind:value={reviewContext} aria-label="Review context size"><option value="default">Default</option><option value="long_context">Long context (if supported)</option></select></label>
      {:else}
        <label class="hl-field"><span>Context size (tokens)</span><input type="number" min="1" max={configuredModel?.contextWindow ?? undefined} bind:value={reviewLimit} placeholder="Model maximum" /></label>
      {/if}
    </div>
    <p class="ws-faint small">Using {store.backend === 'copilot' ? 'GitHub Copilot' : 'OpenRouter'}. The selected settings apply to every reviewer and the judge. Context is how much code and conversation the model can keep in mind.</p>
    <div class="hl-row" style="justify-content:flex-end">
      <button type="button" class="ws-btn-small" onclick={() => setupDialog.close()}>Cancel</button>
      <button type="submit" class="ws-btn-send" disabled={busy === 'start' || !!activeRun || !reviewAgent}>{#if busy === 'start'}<Spinner size={13} />{/if}{busy === 'start' ? 'Starting…' : 'Start review'}</button>
    </div>
  </form>
</dialog>

<div class="hl-view" style={listOpen ? `grid-template-columns:clamp(180px, ${splitWidth}px, 30%) 1px minmax(0,1fr)` : 'grid-template-columns:minmax(0,1fr)'}>
  {#if listOpen}
  <aside class="hl-split-rail" style="overflow:auto" aria-label="Pull requests to review">
    <div class="hl-row" style="justify-content:space-between">
      <h2 style="font-size:14px">PR Reviews</h2>
      <span class="hl-row">
        <button type="button" class="ws-btn-new" class:on={adding} aria-pressed={adding}
          onclick={() => (adding = !adding)}>
          <Icon name={adding ? 'x' : 'plus'} size={13} />{adding ? 'Close' : 'Add'}
        </button>
        <button type="button" class="ws-btn-tiny" aria-label="Hide the reviews list" title="Hide the reviews list to give the diff more room"
          onclick={() => setList(false)}><Icon name="arrow-left" size={12} /></button>
      </span>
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
          {review.repo.split('/').pop()} #{review.number}
        </span>
        <span class="hl-git-path">{review.title}</span>
        <span class="hl-chips">
          {#if run}
            <span class="hl-chip {chipClass(run.state)}">
              {#if run.state === 'running' || run.state === 'queued'}<Spinner size={10} />{:else if run.state === 'done'}<Icon name="check" size={11} />{:else if run.state === 'error'}<Icon name="x" size={11} />{/if}
              {run.state === 'done' ? (REVIEW_VERDICTS[run.verdict ?? ''] ?? `${run.findings?.length ?? 0} findings`) : run.state}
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
  <ResizeHandle class="hl-split-div" value={splitWidth} min={180} max={420} label="Resize the reviews panel"
    onchange={(value) => { splitWidth = value; writeSize('reviews-rail', value); }} />
  {/if}
  <div class="hl-split-main hl-review-main" style={`grid-column:${listOpen ? 3 : 1};display:grid;grid-template-rows:auto auto minmax(0,1fr);gap:6px`}>
    {#if selected}
      <div class="hl-row hl-review-head">
        {#if !listOpen}
          <button type="button" class="ws-btn-tiny" aria-label="Show the reviews list" title="Show the reviews list"
            onclick={() => setList(true)}><Icon name="arrow-right" size={12} /></button>
        {/if}
        <div class="hl-review-title">
          <h2 style="font-size:14px">{selected.repo}#{selected.number}</h2>
          <button type="button" class="ws-faint small hl-review-link" onclick={() => openExternal(selected!.url)}>
            <Icon name="external-link" size={12} />{selected.title}
          </button>
        </div>
        <span class="grow"></span>
        <div class="hl-row hl-review-wrap">
          <button type="button" class="ws-btn-small" disabled={rowBusy === 'open-code'} title="Open an isolated copy of the PR head, not your working branch"
            onclick={() => act('open-code', () => api.post(`/api/reviews/${selected!.id}/open`, { target: 'folder' }))}><Icon name="folder" size={13} />Explorer</button>
          <button type="button" class="ws-btn-small" disabled={rowBusy === 'open-code'} title="Open an isolated copy of the PR head in VS Code"
            onclick={() => act('open-code', () => api.post(`/api/reviews/${selected!.id}/open`, { target: 'vscode' }))}><Icon name="file-code" size={13} />VS Code</button>
          {#if activeRun}
            <span class="hl-chip info"><Spinner size={10} />{activeRun.kind} review running…</span>
            <button type="button" class="ws-btn-small" class:is-busy={rowBusy === `stop:${activeRun.id}`} disabled={rowBusy === `stop:${activeRun.id}`}
              title="Stop the running review sessions" onclick={() => act(`stop:${activeRun.id}`, () => store.stopReview(selected!.id, activeRun.id), 'Review stopped')}>
              {#if rowBusy === `stop:${activeRun.id}`}<Spinner size={11} />{:else}<Icon name="square" size={12} />{/if}
              Stop
            </button>
          {:else}
            <button type="button" class="ws-btn-small" class:is-busy={busy === 'start'} disabled={busy === 'start'} onclick={openReviewSetup} title="Choose review depth, agent, model, effort and context">
              {#if busy === 'start'}<Spinner size={11} />{:else}<Icon name="scan-search" size={13} />{/if}
              AI code review
            </button>
          {/if}
          <button type="button" class="ws-btn-small" class:on={drawerOpen && panel === 'drafts'} title="Your comments and replies waiting to be submitted as one review"
            onclick={() => showPanel('drafts')}><Icon name="square-pen" size={13} />Pending review ({store.drafts.length})</button>
          {#if shownRun?.verdict}<span class="hl-chip {shownRun.verdict === 'APPROVE' ? 'ok' : 'warn'}" title="AI recommendation, not a submitted GitHub review">AI: {REVIEW_VERDICTS[shownRun.verdict] ?? shownRun.verdict}</span>{/if}
          {#if headMoved}<span class="hl-chip warn" title="The pull request has new commits since its last review">new commits since {short(lastDone?.headSha)}</span>{/if}
        </div>

        <section class="hl-review-overview" aria-label="Pull request state">
          {#if pr}
            <div class="hl-row hl-review-wrap">
              <span class="hl-chip {pr.state === 'OPEN' ? 'ok' : 'info'}">{pr.draft ? 'Draft' : pr.state.toLowerCase()}</span>
              <span class="ws-faint small">{pr.head} → {pr.base}</span>
              <span class="hl-chip">{pr.checks.filter((check) => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(check.state)).length}/{pr.checks.length} checks passing</span>
              <span class="hl-chip">{threads?.length ?? '…'} threads · {pr.comments.length} general comments</span>
              <span class="hl-review-people">
                <span title="Author">👤 {person(pr.author)}</span>
                {#if pr.assignees.length}<span title="Assignees">📌 {pr.assignees.map((login) => person(login)).join(', ')}</span>{/if}
                {#if commenters.length}<span title="Commented">💬 {commenters.map((login) => person(login)).join(', ')}</span>{/if}
                {#if approvers.length}<span class="hl-review-approved" title="Approved">✅ {approvers.map((login) => person(login)).join(', ')}</span>{/if}
                {#if requestedChanges.length}<span title="Requested changes">🔄 {requestedChanges.map((login) => person(login)).join(', ')}</span>{/if}
              </span>
            </div>
            <details><summary class="ws-faint small">Checks and PR description</summary>
              {#each pr.checks as check}
                <div class="hl-row hl-review-wrap"><span class="hl-chip">{check.state.toLowerCase()}</span>
                  <button type="button" class="ws-btn-tiny" disabled={!check.url} onclick={() => check.url && openExternal(check.url)}>{check.name}<Icon name="external-link" size={11} /></button>
                </div>
              {/each}
              <Markdown text={pr.body || 'No description.'} />
            </details>
          {:else}<span class="ws-faint small">{pollError ? `Could not read PR state: ${pollError}` : 'Loading PR state…'}</span>{/if}
        </section>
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

      <div class="hl-review-work" class:drawer={drawerOpen}
        style={drawerOpen ? `--drawer:${drawerWidth}px` : ''}>
        <div class="hl-scroll hl-review-code">
          {#if files.length > 0}
            {@const at = files.findIndex((file) => file.path === openFile)}
            <div class="hl-row hl-review-filebar">
              <button type="button" class="ws-btn-tiny" aria-label="Previous file" title="Previous file" disabled={at <= 0} onclick={() => stepFile(-1)}><Icon name="arrow-up" size={12} /></button>
              <button type="button" class="ws-btn-tiny" aria-label="Next file" title="Next file" disabled={at < 0 || at >= files.length - 1} onclick={() => stepFile(1)}><Icon name="arrow-down" size={12} /></button>
              <span class="ws-faint small" title="Changed files">{at + 1}/{files.length}</span>
              <select aria-label="Changed file" bind:value={openFile}>
                {#each files as file (file.path)}<option value={file.path}>{file.path} (+{file.added} −{file.removed})</option>{/each}
              </select>
              {#each files.filter((file) => file.path === openFile) as file (file.path)}
                <button type="button" class="ws-btn-tiny" onclick={() => commentOn(focusedThread?.path === file.path ? focusedThread.line ?? 1 : 1)}>Add line comment</button>
                <button type="button" class="ws-btn-tiny" disabled={!blobLink(selected.headSha, file.path)} onclick={() => openExternal(blobLink(selected!.headSha, file.path)!)}>GitHub<Icon name="external-link" size={11} /></button>
              {/each}
            </div>
            {#each files.filter((file) => file.path === openFile) as file (file.path)}
              {@const marked = new Set(findings.filter((finding) => finding.file === file.path && finding.line).flatMap((finding) => Array.from({ length: finding.line! - (finding.startLine ?? finding.line!) + 1 }, (_, index) => (finding.startLine ?? finding.line!) + index)))}
              {@const rows = diffRows(file.patch)}
              {@const placed = placeInline(file.path, rows)}
              <div class="hl-diff hl-review-diff" aria-label={`Diff of ${file.path}`}>
                {#each rows as row, index (index)}
                  <div class="hl-diff-line hl-diff-{row.kind}" class:hl-diff-marked={row.new !== null && marked.has(row.new)}>
                    <span class="hl-diff-num">{row.old ?? ''}</span>
                    {#if row.new !== null}
                      <button type="button" class="hl-diff-num" tabindex="-1" title={`Comment on line ${row.new}`} onclick={() => composeAt(row.new!)}>{row.new}</button>
                    {:else}<span class="hl-diff-num"></span>{/if}
                    <span class="hl-diff-text">{row.text}</span>
                  </div>
                  {#each placed.at.get(index) ?? [] as item}{@render inlineItem(item, false)}{/each}
                  {#if row.new !== null && inlineLine === row.new}
                    <form class="hl-inline hl-inline-compose" aria-label={`New comment on line ${row.new}`} onsubmit={(event) => { event.preventDefault(); void addLineComment(row.new!); }}>
                      <label class="hl-field"><span>Comment on {file.path}:{row.new}</span><textarea rows="3" bind:value={inlineBody} placeholder="Write a review comment…"></textarea></label>
                      <div class="hl-row hl-review-wrap">
                        <button type="submit" class="ws-btn-tiny" disabled={!inlineBody.trim() || rowBusy !== null} title="Add to your private pending review"><Icon name="message-square-plus" size={12} />Add to review</button>
                        <button type="button" class="ws-btn-tiny hl-post" disabled={!inlineBody.trim() || posting !== null}
                          onclick={async () => { if (await postNow(`line:${row.new}`, { path: file.path, line: row.new!, body: inlineBody }, false)) { inlineLine = null; inlineBody = ''; } }}><Icon name="send" size={12} />Post now</button>
                        <button type="button" class="ws-btn-tiny" onclick={() => (inlineLine = null)}>Cancel</button>
                      </div>
                    </form>
                  {/if}
                {/each}
              </div>
              {#if placed.off.length}
                <section class="hl-inline-off" aria-label="Not on the current diff">
                  <div class="ws-faint small"><Icon name="triangle-alert" size={11} /> Not on the current diff ({placed.off.length}): outdated threads and comments on lines outside the changed hunks.</div>
                  {#each placed.off as item}{@render inlineItem(item, true)}{/each}
                </section>
              {/if}
            {/each}
          {:else}
            <p class="ws-faint small hl-review-loading">
              {#if busy === 'load'}<Spinner size={11} />Loading the diff…{:else}{diffError ? `Could not load diff: ${diffError}` : 'This PR has no diff.'}<button type="button" class="ws-btn-tiny" onclick={() => loadReview(selected!.id)}>Retry</button>{/if}
            </p>
          {/if}
        </div>

        {#if drawerOpen}
          <ResizeHandle class="hl-split-div hl-review-drawer-div" value={drawerWidth} min={280} max={760} invert label="Resize the review panel"
            onchange={(value) => { drawerWidth = value; writeSize('reviews-drawer', value); }} />
        {/if}
        <div class="hl-scroll hl-review-drawer" hidden={!drawerOpen}>
          <div class="hl-row hl-review-drawer-head">
            <strong class="small">{PANELS.find((item) => item.id === panel)?.label}</strong>
            <span class="grow"></span>
            <button type="button" class="ws-btn-tiny" aria-label="Close the review panel" title="Close the panel to give the diff the full width" onclick={() => setDrawer(false)}><Icon name="x" size={12} /></button>
          </div>
          {#if panel === 'findings'}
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
              </div>
              <div class="hl-row hl-pick-bar hl-review-wrap">
                <button type="button" class="ws-btn-tiny" class:is-busy={rowBusy === 'add-findings'} disabled={!pickedFindings.length || rowBusy !== null}
                  title="Add the selected findings, with their proposed comments, to your private pending review. Nothing is published until you submit."
                  onclick={() => addFindings(pickedFindings)}>
                  {#if rowBusy === 'add-findings'}<Spinner size={11} />{:else}<Icon name="message-square-plus" size={12} />{/if}Add selected to review ({pickedFindings.length})
                </button>
                {#if discussSession}
                  <button type="button" class="ws-btn-tiny" disabled={!pickedFindings.length} title="Quote the selected findings in the AI review session, to discuss them with Copilot"
                    onclick={() => discuss(pickedFindings.map(quoteFinding))}><Icon name="messages" size={12} />Discuss selected ({pickedFindings.length})</button>
                {/if}
                <button type="button" class="ws-btn-tiny" disabled={!picked.length || !!activeRun || busy === 'start'} onclick={() => reReview(picked)}
                  title="One read-only reviewer looks again at only the ticked items, at the current head">
                  <Icon name="scan-search" size={12} />Re-review selected ({picked.length})
                </button>
              </div>
            {/if}
            {#each findings as finding (finding.id)}
              {@const state = findingState(finding)}
              {@const status = findingStatus(finding)}
              {@const first = finding.startLine ?? finding.line}
              <div class="hl-review-index" class:hl-stale={state === 'invalidated'} data-finding={finding.id} data-fresh={state}>
                <input type="checkbox" aria-label={`Select ${finding.id}`} checked={picked.includes(findingKey(finding))} onchange={() => togglePick(findingKey(finding))} />
                <button type="button" class="hl-review-index-link" title="Show this finding in the diff" onclick={() => goToFinding(finding)}>
                  <span class="hl-row hl-review-wrap">
                    <span class="hl-sev {finding.severity}">{finding.severity}</span>
                    <span class="small">{finding.file.split('/').pop()}{finding.line ? `:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span>
                    {#if status}<span class="hl-chip {status.cls}">{status.label}</span>{/if}
                    {#if state !== 'current'}<span class="hl-chip warn" title={stateTitle(state)}>{stateLabel(state)}</span>{/if}
                  </span>
                  <span class="ws-faint small hl-inline-peek">{firstLine(finding.problem)}</span>
                </button>
              </div>
            {/each}
            {#if shownRun?.resolved?.length}
              <div class="ws-faint small">No longer apply</div>
              {#each shownRun.resolved as item (item.id)}
                <div class="ws-faint small hl-review-reply">{item.id}: {item.reason}</div>
              {/each}
            {/if}
            {#if !findings.length}
              <p class="ws-faint small">{activeRun ? 'Review in progress. Findings appear here when the reviewer finishes.' : shownRun?.state === 'done' ? 'This review reported no findings.' : 'Start an AI code review to collect findings.'}</p>
              {#if activeRun?.sessionIds[0]}<button type="button" class="ws-btn-small" onclick={() => openSession(activeRun!.sessionIds[0])}>Open reviewer session</button>{/if}
              {#if shownRun?.error}<p class="ws-faint small">Review failed: {shownRun.error}</p>{/if}
            {/if}
          </section>
          {/if}
          {#if panel === 'drafts'}
          <section class="ws-group" style="padding:9px" aria-label="Draft comments">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="message-square" size={13} /> Draft comments</span><span class="ws-count">{store.drafts.length}</span></header>
            {#each store.drafts as draftComment (draftComment.id)}
              {@const dstate = draftState(draftComment.id)}
              <div class="hl-review-finding" class:hl-stale={dstate === 'invalidated'} data-draft={draftComment.id} data-fresh={dstate}>
                <div class="hl-find-head hl-review-wrap">
                  <input type="checkbox" aria-label="Select this draft for a re-review" checked={picked.includes(`draft:${draftComment.id}`)} onchange={() => togglePick(`draft:${draftComment.id}`)} />
                  {#if draftComment.inReplyTo}<span class="hl-chip">Reply to thread</span>{/if}
                  <span class="hl-chip info">{draftComment.path}:{draftComment.startLine && draftComment.startLine < draftComment.line ? `${draftComment.startLine}-` : ''}{draftComment.line}</span>
                  {#if dstate !== 'current'}<span class="hl-chip warn" title={stateTitle(dstate)}>{stateLabel(dstate)}</span>
                  {:else if draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha}<span class="hl-chip warn" title="Written on an older commit">{short(draftComment.sha)}</span>{/if}
                  <span class="grow"></span>
                  <button type="button" class="ws-btn-tiny hl-post" class:is-busy={posting === draftComment.id} disabled={posting !== null || !!draftComment.ghId || !!draftComment.inReplyTo}
                    title={draftComment.inReplyTo ? 'Post a reply now from its thread in the diff' : 'Post just this comment to GitHub now, in your name (asks once)'}
                    onclick={() => postNow(draftComment.id, { path: draftComment.path, line: draftComment.line, startLine: draftComment.startLine ?? null, body: draftComment.body, findingId: draftComment.findingId ?? null, draftId: draftComment.id }, dstate !== 'current' || !!(draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha))}>
                    {#if posting === draftComment.id}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}Post
                  </button>
                  <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Remove this draft" title="Remove this draft" disabled={removingDraft === draftComment.id || busy === 'save-draft'} onclick={() => removeDraft(draftComment.id)}>
                    {#if removingDraft === draftComment.id}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
                  </button>
                </div>
                {#if editingDraft === draftComment.id}
                  <label class="hl-field"><span>Comment</span><textarea bind:value={editBody} rows="6"></textarea></label>
                  <div class="hl-row">
                    <button type="button" class="ws-btn-tiny" disabled={!editBody.trim() || rowBusy === 'edit-draft'} onclick={() => act('edit-draft', async () => { await store.updateReviewDraft(selected!.id, draftComment.id, editBody); editingDraft = null; })}>Save locally</button>
                    <button type="button" class="ws-btn-tiny" onclick={() => editingDraft = null}>Cancel</button>
                  </div>
                {:else}
                  <Markdown text={draftComment.body} />
                  <div class="hl-row">
                    <button type="button" class="ws-btn-tiny" onclick={() => { editingDraft = draftComment.id; editBody = draftComment.body; }}>Edit</button>
                    <span class="ws-faint small">{draftComment.ghId ? draftComment.body === draftComment.ghBody ? 'Saved on GitHub' : 'Local changes · save to GitHub to sync' : 'Local draft'}</span>
                  </div>
                {/if}
              </div>
            {/each}
            {#if store.drafts.length === 0}<p class="ws-faint small">Add a line comment or draft a finding. Saving to GitHub stays private until you submit.</p>{/if}
            {#if openFile}
              <details class="hl-review-compose" bind:open={composing}><summary>Add a line comment</summary>
                <div class="ws-faint small">{openFile}</div>
                <label class="hl-field"><span>New-file line</span><input type="number" min="1" step="1" bind:value={commentLine} /></label>
                <label class="hl-field"><span>Comment text</span><textarea bind:value={commentBody} rows="5"></textarea></label>
                <button type="button" class="ws-btn-small" disabled={!commentBody.trim() || !Number.isInteger(commentLine) || commentLine < 1 || rowBusy === 'manual-draft'} onclick={addManualComment}>Add local draft</button>
              </details>
            {/if}
            <label class="hl-field"><span>Summary</span><textarea bind:value={submitBody} oninput={(event) => selectedKey && summaryCache.set(selectedKey, event.currentTarget.value)} rows="5" placeholder="Optional review summary…"></textarea></label>
            <div class="hl-row hl-review-wrap">
              <button type="button" class="ws-btn-small" disabled={!!busy || !!editingDraft || (!selected.pendingReview && !store.drafts.length && !submitBody.trim())} onclick={saveToGitHub}>
                {#if busy === 'save-draft'}<Spinner size={12} />{/if}Save draft to GitHub
              </button>
              {#if selected.pendingReview}<button type="button" class="ws-btn-tiny" onclick={() => openExternal(selected!.pendingReview!.url)}>Open pending review<Icon name="external-link" size={12} /></button>{/if}
            </div>
            <div class="hl-row hl-review-wrap">
              <select bind:value={submitEvent} aria-label="Review event">
                <option value="COMMENT">Comment</option>
                <option value="APPROVE">Approve</option>
                <option value="REQUEST_CHANGES">Request changes</option>
              </select>
              <button type="button" class="ws-btn-send" class:is-busy={busy === 'submit'} disabled={!!busy || !!editingDraft || (submitEvent === 'COMMENT' && store.drafts.length === 0 && !submitBody.trim())} onclick={submit}>
                {#if busy === 'submit'}<Spinner size={13} />{:else}<Icon name="send" size={14} />{/if}
                {busy === 'submit' ? 'Submitting…' : 'Submit review'}
              </button>
            </div>
          </section>
          {/if}
          {#if panel === 'history'}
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
          {/if}
          {#if panel === 'discussion'}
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
            <label class="hl-field"><span>Find a comment</span><input bind:value={threadSearch} placeholder="Search people, files, comments…" /></label>
            {#if focusedThread}
              <div class="hl-row">
                <button type="button" class="ws-btn-tiny" disabled={filteredThreads[0]?.id === focusedThread.id} onclick={() => nextThread(-1)}>Previous</button>
                <span class="ws-faint small">{filteredThreads.findIndex((thread) => thread.id === focusedThread.id) + 1} of {filteredThreads.length}</span>
                <button type="button" class="ws-btn-tiny" disabled={filteredThreads.at(-1)?.id === focusedThread.id} onclick={() => nextThread(1)}>Next</button>
              </div>
              <select aria-label="Choose comment" value={focusedThread.id} onchange={(event) => { const thread = filteredThreads.find((item) => item.id === Number(event.currentTarget.value)); if (thread) chooseThread(thread); }}>
                {#each filteredThreads as thread}<option value={thread.id}>{person(thread.author, thread.authorName)}: {thread.path}:{thread.line ?? '?'} — {thread.body.slice(0, 70)}</option>{/each}
              </select>
            {/if}
            {#each focusedThread ? [focusedThread] : [] as thread (thread.id)}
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
                <div class="ws-faint small">{person(thread.author, thread.authorName)} · {thread.createdAt ? fmtTime(thread.createdAt) : ''}</div>
                <Markdown text={thread.body} />
                <button type="button" class="ws-btn-tiny" disabled={!files.some((file) => file.path === thread.path)} onclick={() => { chooseThread(thread); void goToThread(thread); }}>Show in diff</button>
                {#if thread.diffHunk}<details open><summary class="ws-faint small">{thread.outdated ? 'Original comment context (outdated)' : 'Comment code context'}</summary><pre class="hl-review-context">{thread.diffHunk}</pre></details>{/if}
                {#each thread.replies as reply}
                  <div class="hl-review-reply"><span class="ws-faint small">{person(reply.author, reply.authorName)}</span><Markdown text={reply.body} /></div>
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
            {#if threads?.length && !filteredThreads.length}<p class="ws-faint small">No comments match your search.</p>{/if}
            {#if pr?.comments.length}
              <details><summary class="ws-faint small">General discussion ({pr.comments.length})</summary>
                {#each pr.comments as comment}
                  <div class="hl-review-finding"><div class="hl-row"><span>{person(comment.author)}</span>
                    <button type="button" class="ws-btn-tiny" onclick={() => openExternal(comment.url)}>GitHub<Icon name="external-link" size={11} /></button></div><Markdown text={comment.body} /></div>
                {/each}
              </details>
            {/if}
          </section>
          {/if}
          {#if panel === 'history'}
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
                {#if run.state === 'done'}<div class="ws-faint small">{REVIEW_VERDICTS[run.verdict ?? ''] ?? 'No recommendation'} · {run.findings?.length ?? 0} finding(s)</div>{/if}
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
          {/if}
        </div>
        <div class="hl-review-strip" role="tablist" aria-label="Review panels" aria-orientation="vertical">
          {#each PANELS as tab (tab.id)}
            {@const count = tab.id === 'drafts' ? store.drafts.length : tab.id === 'findings' ? findings.length : tab.id === 'discussion' ? threads?.length ?? 0 : 0}
            <button type="button" role="tab" aria-label={tab.label} aria-selected={drawerOpen && panel === tab.id} class:on={drawerOpen && panel === tab.id}
              title={drawerOpen && panel === tab.id ? `Close ${tab.label}` : `Show ${tab.label}`} onclick={() => togglePanel(tab.id)}>
              <Icon name={tab.icon} size={16} />
              <span>{tab.label}</span>
              {#if count}<span class="hl-review-strip-count">{count}</span>{/if}
            </button>
          {/each}
        </div>
      </div>
    {:else}
      <div class="hl-empty" style="height:auto">
        <div class="hl-empty-card">
          <h2>Review someone's pull request</h2>
          <p>Add a pull request by link or by browsing repositories, then choose a single or deep AI review. Reviewers are read-only: they cannot change the repository, push or post. Read comments, explore the code and save a private GitHub draft here. Nothing is published without your confirmation.</p>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .hl-review-dialog { width: min(620px, calc(100vw - 40px)); max-height: calc(100vh - 60px); box-sizing: border-box; overflow: auto; color: var(--text); background: var(--bg); border: 1px solid var(--border-strong); padding: 20px; }
  .hl-review-dialog::backdrop { background: rgba(0, 0, 0, 0.6); }
  .hl-review-dialog form { display: grid; gap: 14px; }
  .hl-review-dialog h2 { font-size: 17px; text-transform: none; }
  .hl-review-modes, .hl-review-options { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .hl-review-modes label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px; padding: 12px; border: 1px solid var(--border); cursor: pointer; }
  .hl-review-modes label.on { border-color: var(--accent); }
  .hl-review-modes span { grid-column: 2; color: var(--muted); font-size: 12px; line-height: 1.5; }
  .hl-review-options > * { min-width: 0; }
  .hl-review-people { display: flex; flex-wrap: wrap; gap: 5px 16px; font-size: 12px; color: var(--muted); }
  .hl-review-people span { overflow-wrap: anywhere; }
  .hl-review-approved { color: var(--ok); }
  .hl-view > :global(.hl-split-div) { display: block; }
  .hl-review-main { grid-column: 3; container-type: inline-size; min-width: 0; overflow-x: hidden; }
  .hl-review-main > .hl-row > div { min-width: 0; flex-wrap: wrap; }
  .hl-review-main h2 { overflow-wrap: anywhere; }
  .hl-review-overview { flex: 1 1 100%; display: grid; gap: 4px; padding: 5px 8px; border: 1px solid var(--border); max-height: 160px; overflow: auto; min-width: 0; }
  .hl-review-head { flex-wrap: wrap; align-items: flex-start; gap: 6px 10px; }
  .hl-review-title { min-width: 0; }
  .hl-review-people { display: inline-flex; flex-wrap: wrap; gap: 4px 12px; }
  .hl-review-work { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 56px; min-height: 0; overflow: hidden; }
  .hl-review-work.drawer { grid-template-columns: minmax(0, 1fr) 1px minmax(0, var(--drawer)) 56px; }
  .hl-review-work > :global(.hl-split-div) { display: block; }
  .hl-review-work > div { min-width: 0; }
  .hl-review-work > .hl-scroll { overflow-x: hidden; }
  .hl-review-code { display: grid; grid-auto-rows: max-content; align-content: start; gap: 6px; min-height: 0; padding-right: 8px; }
  .hl-review-code > :first-child { position: sticky; top: 0; z-index: 2; background: var(--bg); }
  .hl-review-filebar { flex-wrap: wrap; row-gap: 4px; }
  .hl-review-filebar select { flex: 1 1 220px; min-width: 0; }
  .hl-review-diff { max-height: none; min-height: 0; overflow: auto; }
  .hl-review-diff .hl-diff-line { display: flex; width: max-content; min-width: 100%; padding: 0; white-space: pre; }
  .hl-diff-num { flex: none; width: 5ch; padding: 0 6px 0 0; text-align: right; color: var(--muted); opacity: 0.7; user-select: none; background: none; border: 0; font: inherit; }
  button.hl-diff-num { cursor: pointer; }
  button.hl-diff-num:hover { color: var(--accent); opacity: 1; }
  .hl-diff-text { padding-left: 6px; }
  .hl-diff-marked { box-shadow: inset 3px 0 0 var(--warn); }
  .hl-review-drawer { display: grid; align-content: start; gap: 8px; min-height: 0; padding: 0 8px; overflow-y: auto; }
  .hl-review-drawer[hidden] { display: none; }
  .hl-review-drawer-head { position: sticky; top: 0; z-index: 2; background: var(--bg); padding: 4px 0; }
  .hl-review-strip { display: flex; flex-direction: column; gap: 2px; border-left: 1px solid var(--border); padding: 2px 0; }
  .hl-review-strip button { position: relative; display: grid; justify-items: center; gap: 3px; padding: 9px 2px; background: none; border: 0; border-left: 2px solid transparent; color: var(--muted); font-size: 10px; cursor: pointer; }
  .hl-review-strip button:hover { color: var(--text); }
  .hl-review-strip button.on { color: var(--accent); border-left-color: var(--accent); }
  .hl-review-strip-count { position: absolute; top: 3px; right: 5px; min-width: 14px; padding: 0 3px; border-radius: 7px; background: var(--border-strong, rgba(127, 127, 127, 0.4)); color: var(--text); font-size: 9px; line-height: 14px; }
  .hl-review-work :global(pre:not(.hl-code)) { white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden; }
  .hl-review-work :global(table) { display: block; max-width: 100%; overflow-x: hidden; table-layout: fixed; }
  .hl-review-work :global(td), .hl-review-work :global(th) { white-space: normal; overflow-wrap: anywhere; }
  .hl-review-drawer :global(.ws-group), .hl-review-finding { min-width: 0; overflow-wrap: anywhere; }
  .hl-review-finding :global(.hl-md), .hl-review-finding > div { min-width: 0; }
  .hl-review-finding .hl-chip { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
  .hl-review-context { white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--mono); background: rgba(127, 127, 127, 0.08); padding: 8px; }
  .hl-review-compose { display: grid; gap: 6px; border-top: 1px solid var(--border); padding-top: 8px; }
  .hl-review-work select { max-width: 100%; min-width: 0; }
  .hl-review-work textarea { width: 100%; box-sizing: border-box; resize: vertical; }
  @container (max-width: 760px) {
    /* Too narrow for side by side: the panel floats over the diff instead of squeezing it. */
    .hl-review-work.drawer { grid-template-columns: minmax(0, 1fr) 56px; }
    .hl-review-work.drawer > :global(.hl-split-div) { display: none; }
    .hl-review-drawer { position: absolute; top: 0; bottom: 0; right: 56px; width: min(var(--drawer), calc(100% - 96px)); z-index: 3; background: var(--bg); border-left: 1px solid var(--border-strong, var(--border)); box-shadow: -8px 0 16px rgba(0, 0, 0, 0.35); }
  }
  .hl-review-link { display: inline-flex; align-items: center; gap: 5px; background: none; border: 0; padding: 0; cursor: pointer; max-width: 100%; overflow-wrap: anywhere; text-align: left; }
  .hl-review-link:hover { color: var(--accent); }
  .hl-review-loading { display: inline-flex; align-items: center; gap: 7px; }
  .hl-review-run { display: grid; gap: 4px; padding: 6px 0; border-top: 1px solid var(--border)); }
  .hl-review-run:first-of-type { border-top: 0; }
  .hl-review-run-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; background: none; border: 0; padding: 0; cursor: pointer; font: 11px var(--mono); color: var(--muted); text-align: left; }
  .hl-review-run.on .hl-review-run-head { color: var(--text, inherit); }
  .hl-review-reply { padding-left: 10px; }
  .hl-review-sub { font: 11px var(--mono); color: var(--muted); }
  .hl-review-wrap { flex-wrap: wrap; row-gap: 4px; }
  .hl-fresh { flex-wrap: wrap; row-gap: 4px; }
  .hl-pick-bar { flex-wrap: wrap; row-gap: 4px; }
  .hl-stale { border-left: 2px solid var(--warn); padding-left: 7px; }
  .hl-post:not(:disabled) { color: var(--accent); }
  .hl-codeblock { border: 1px solid var(--border)); border-radius: 6px; overflow: hidden; margin: 4px 0; }
  .hl-codehead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 3px 8px; font: 11px var(--mono); color: var(--muted); background: rgba(127, 127, 127, 0.08); }
  .hl-codehead > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .hl-code { display: block; max-width: 100%; margin: 0; padding: 4px 0; overflow-x: auto; overflow-y: hidden; font: 12px/1.5 var(--mono); white-space: pre; }
  .hl-cl { display: inline; padding: 0 8px 0 0; }
  .hl-cl-add { background: rgba(138, 154, 91, 0.16); color: #cfe0a8; }
  .hl-cl-del { background: rgba(190, 80, 70, 0.16); color: #e0a8a0; }
  .hl-ln { display: inline-block; min-width: 3.2ch; padding: 0 6px; text-align: right; color: var(--muted); opacity: 0.7; user-select: none; }
  .hl-review-status { width: auto; min-width: 0; height: auto; padding: 3px 6px; font-size: 11px; }
.hl-inline { margin: 4px 8px 6px 64px; padding: 6px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-solid); font-family: var(--sans); white-space: normal; display: grid; gap: 6px; }
.hl-inline-finding { border-left: 3px solid var(--warn); }
.hl-inline-thread { border-left: 3px solid var(--muted); }
.hl-inline.mine, .hl-inline-post.mine { border-left-color: var(--accent); }
.hl-inline-compose { border-left: 3px solid var(--accent); }
.hl-inline-toggle { all: unset; cursor: pointer; display: flex; align-items: center; gap: 6px; min-width: 0; }
.hl-inline-toggle:focus-visible { outline: 1px solid var(--accent); }
.hl-inline-peek { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1 1 120px; }
.hl-inline-post { padding: 2px 0 2px 8px; border-left: 2px solid transparent; }
.hl-inline-post.mine { background: color-mix(in srgb, var(--accent) 8%, transparent); }
.hl-you { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--accent); }
.hl-inline-hunk { font-size: 11px; opacity: .8; margin: 0; overflow: auto; }
.hl-inline-off { margin: 10px 0; display: grid; gap: 4px; }
.hl-inline-off .hl-inline { margin-left: 8px; }
.hl-review-index { display: flex; gap: 6px; align-items: flex-start; padding: 4px 2px; border-bottom: 1px solid var(--border); }
.hl-review-index-link { all: unset; cursor: pointer; display: grid; gap: 2px; min-width: 0; flex: 1; }
.hl-review-index-link:hover .hl-inline-peek, .hl-review-index-link:focus-visible .hl-inline-peek { text-decoration: underline; }
</style>
