<script lang="ts">
import { resolveContext, resolveModel, resolveThinking } from '../lastUsed';
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import Field from '../ui/Field.svelte';
import Chip from '../ui/Chip.svelte';
import Card from '../ui/Card.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import { tick as nextTick, untrack } from 'svelte';
import type { AddressedStatus, AddressedVerdict, ContextTier, DiffFile, Finding, FindingSnippet, PullRequest, RepoSuggestion, RepoSuggestions, Review, ReviewCommentDraft, ReviewConfiguration, ReviewFreshness, ReviewJiraImport, ReviewItemFreshness, ReviewRun, ReviewThread } from '@howlness/protocol';
import { api } from '../api';
import { fmtContext, fmtTime } from '../format';
import { githubNames } from '../githubNames.svelte';
import type { IconName } from '../icons';
import { readSize, writeSize } from '../layout';
import { markdownPreview } from '../markdownText';
import { highlightDiff, parsePatch, type DiffRow } from '../fileDiff';
import { highlightLines } from '../fileSnippet';
import { findingComment, findingQuote, findingSuggestion, githubBlobUrl, newSideLines, threadQuote } from '../reviewLinks';
import { jiraUrl } from '../chips';
import { groupReviewsByJira, reviewJiraLinks } from '../reviewJira';
import { affectedStrategyDescription, affectedStrategyLabel, effectiveReviewStrategy, initialReviewStrategy, reviewButtonState, reviewSubmitLabel, type ReviewStrategy } from '../reviewSetup';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import CollapseToggle from '../ui/CollapseToggle.svelte';
import IconButton from '../ui/IconButton.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import SearchSelect from './SearchSelect.svelte';
import Spinner from './Spinner.svelte';

let adding = $state(false);
let splitWidth = $state(readSize('reviews-rail', 240, 180, 420));
let passUrl = $state('');
let addMode = $state<'link' | 'browse' | 'jira'>('link');
let jiraInput = $state('');
/** What the last Jira search found/added, and the per-host notes under it. */
let jiraResult = $state<{ text: string; notes: string[] } | null>(null);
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
/** Findings whose proposed comment is shown rendered under the box. */
let previewing = $state<Record<string, boolean>>({});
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
/** The PR's checks, people and description, folded under its one-line summary. */
let detailsOpen = $state(false);
/** The side panels, in the order of the review's steps: read what was said, the AI review, then submit yours. */
const PANELS: Array<{ id: Panel; label: string; icon: IconName }> = [
  { id: 'discussion', label: 'Comments', icon: 'messages' },
  { id: 'findings', label: 'AI review', icon: 'scan-search' },
  { id: 'drafts', label: 'Submit', icon: 'square-pen' },
  { id: 'history', label: 'History', icon: 'clock' },
];
const drawerTab = $derived(PANELS.find((item) => item.id === panel) ?? PANELS[0]);
const panelCount = (id: Panel): number => (id === 'drafts' ? store.drafts.length : id === 'findings' ? findings.length : id === 'discussion' ? threads?.length ?? 0 : 0);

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

/** The rows of one file's patch: the parser the Files tab uses, so both diffs number and colour lines alike. */
const diffRows = (patch: string): DiffRow[] => parsePatch(patch);

function stepFile(delta: number): void {
  const at = files.findIndex((file) => file.path === openFile);
  const next = files[at + delta];
  if (next) openFile = next.path;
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
  rows.forEach((row, index) => { if (row.newLine !== undefined) rowOf.set(row.newLine, index); });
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
const firstLine = (text: string) => markdownPreview(text);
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
let reviewKind = $state<ReviewStrategy>('single');
let reviewModel = $state('');
let reviewAgent = $state('code-reviewer');
let reviewThinking = $state('high');
let reviewContext = $state<ContextTier>('default');
let reviewSetupTouched = false;
const configuredModel = $derived(store.models.find((model) => `${model.provider}/${model.id}` === reviewModel));
const effortLevels = $derived(configuredModel?.thinkingLevels?.length ? configuredModel.thinkingLevels : ['low', 'medium', 'high', 'xhigh', 'max']);
const modelOptions = $derived([
  { value: '', label: 'Last used model' },
  ...store.models.map((model) => ({ value: `${model.provider}/${model.id}`, label: model.name, hint: `${model.contextWindow ? `${fmtContext(model.contextWindow)} context` : ''}${model.copilotUsage ? ` · ${model.copilotUsage}` : ''}` })),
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
/** The thread opened in the Comments panel; `selectedThread` -1 is every thread folded. */
const focusedThread = $derived(selectedThread === -1 ? null : filteredThreads.find((thread) => thread.id === selectedThread) ?? filteredThreads[0] ?? null);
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
const CHECK_OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const CHECK_WAITING = new Set(['PENDING', 'IN_PROGRESS', 'QUEUED', 'EXPECTED', 'WAITING', 'REQUESTED']);
const REVIEW_VERDICTS: Record<string, string> = { APPROVE: 'No issues found', APPROVE_WITH_CHANGES: 'Suggestions', REVISE: 'Changes needed' };
const STATUSES: Array<{ value: AddressedStatus; label: string }> = [
  { value: 'addressed', label: 'Addressed' },
  { value: 'partial', label: 'Partly addressed' },
  { value: 'not-addressed', label: 'Not addressed' },
  { value: 'unclear', label: 'Unclear' },
];

const reviews = $derived(store.reviews);
const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);
const reviewGroups = $derived(groupReviewsByJira(reviews));
const selected = $derived(reviews.find((review) => review.id === store.reviewId) ?? reviews[0] ?? null);
const selectedJira = $derived(selected
  ? reviewJiraLinks({ review: { title: selected.title, headRef: selected.headRef ?? pr?.head ?? null }, jiraBase })
  : []);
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
    store.reviewId = id;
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
/** The AI code review button carries the warning when the pull request moved on or items are affected. */
const reviewButton = $derived(reviewButtonState({
  affected: affected.length,
  invalidated: invalidatedCount,
  moved: !!freshness?.moved,
  reviewedSha: freshness?.reviewedSha ?? lastDone?.headSha ?? null,
  headSha: freshness?.headSha ?? selected?.headSha ?? null,
}));
/** The strategy the review setup dialog would submit. */
const reviewStrategy = $derived(effectiveReviewStrategy(reviewKind, affected.length));
// The affected choice disappears when nothing is affected any more: fall back to a full single review.
$effect(() => {
  if (reviewKind === 'affected' && affected.length === 0) reviewKind = 'single';
});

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
    store.toast('info', `Re-reviewing ${keys.length} item(s) at the current head. Open its session from the AI review step to follow it or talk to it.`);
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

/** One line for the outcome of a Jira search: found, added, already listed, nothing found. */
function jiraSummary(result: ReviewJiraImport): { text: string; notes: string[] } {
  const added = result.added.length;
  const there = result.alreadyPresent.length;
  const found = added + there;
  const pullRequests = (count: number) => `${count} pull request${count === 1 ? '' : 's'}`;
  let text: string;
  if (found === 0) text = `No open pull requests found for ${result.key}.`;
  else if (added === 0) text = found === 1
    ? `The pull request for ${result.key} is already in the list.`
    : `All ${found} pull requests for ${result.key} are already in the list.`;
  else if (there === 0) text = `Found and added ${pullRequests(added)} for ${result.key}.`;
  else text = `Found ${pullRequests(found)} for ${result.key}: added ${added}, ${there} already in the list.`;
  return { text, notes: result.notes };
}

function openJira(key: string): void {
  const url = jiraUrl(key, { jiraBase });
  if (url) void openExternal(url);
}

async function addReview() {
  if (addMode === 'link' && !passUrl.trim()) return;
  if (addMode === 'browse' && (!chosenRepo || !chosenPr)) return;
  if (addMode === 'jira' && !jiraInput.trim()) return;
  busy = 'add';
  try {
    if (addMode === 'jira') {
      const result = await store.addReviewsFromJira(jiraInput.trim());
      jiraResult = jiraSummary(result);
      if (result.added[0]) store.reviewId = result.added[0].id;
      return;
    }
    const review = await store.addReview(addMode === 'link'
      ? { url: passUrl.trim() }
      : { host: chosenRepo!.host, repo: chosenRepo!.repo, number: Number(chosenPr) });
    passUrl = '';
    chosenRepo = null;
    chosenPr = '';
    adding = false;
    store.reviewId = review.id;
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

async function start(strategy: ReviewStrategy, configuration?: ReviewConfiguration) {
  if (!selected) return;
  const kind: 'single' | 'complex' = strategy === 'complex' ? 'complex' : 'single';
  const focus = strategy === 'affected' && affected.length ? focusOf(affected) : undefined;
  if (strategy === 'affected' && !focus) return;
  busy = 'start';
  try {
    await store.startReview(selected.id, kind, focus, configuration);
    selectedRunId = null;
    picked = [];
    showPanel('findings');
    setupDialog?.close();
    store.toast('info', strategy === 'affected'
      ? `Re-reviewing ${affected.length} item(s) at the current head. Open its session from the AI review step to follow it or talk to it.`
      : `${kind === 'complex' ? 'Deep review' : 'Review'} started. Its session is listed under ${selected.repo} in the Workspace tab: open it to follow the reviewer or talk to it.`);
  } catch (error) {
    store.toast('error', errorText(error));
  } finally {
    busy = null;
  }
}

function openReviewSetup() {
  // Start on what the user last used, unless they already chose something in this dialog.
  if (!reviewSetupTouched) {
    const settings = store.app?.settings;
    reviewThinking = resolveThinking({ settings, backend: store.backend });
    reviewModel = resolveModel({ settings, backend: store.backend, catalog: store.models }) ?? '';
    reviewContext = resolveContext({ settings, backend: store.backend }).contextTier ?? 'default';
  }
  reviewKind = initialReviewStrategy(affected.length, reviewKind);
  setupDialog.showModal();
}

function startConfiguredReview() {
  // Sent explicitly so a remembered "Long" cannot turn a chosen "Default" back on inside the engine.
  const context: Partial<ReviewConfiguration> = store.backend === 'copilot' && reviewContext
    ? { contextTier: reviewContext }
    : {};
  void start(effectiveReviewStrategy(reviewKind, affected.length), {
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
  await act('check', () => store.checkAddressed(reviewId, input), 'Addressed check started: a session reads the current code.');
}

/** Opens a review session in the Workspace tab, where it is an ordinary session: its header links back here. */
function openSession(sessionId: string) {
  if (selected) store.openReviewSession(selected.scopeId, sessionId);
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
    <button type="button" class="hl-find-head hl-review-wrap hl-inline-toggle" aria-expanded={open} title={open ? 'Fold this finding' : 'Unfold this finding'} onclick={() => (toggled[`f:${finding.id}`] = !open)}>
      <Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} />
      <Icon name="scan-search" size={12} />
      <span class="hl-sev {finding.severity}">{finding.severity}</span>
      <span class="small">AI finding · {finding.file.split('/').pop()}{finding.line ? `:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span>
      {#if status}<Chip tone={status.cls}>{status.label}</Chip>{/if}
      {#if state !== 'current'}<Chip tone="warn" title={stateTitle(state)}>{stateLabel(state)}</Chip>{/if}
      {#if !open}<span class="ws-faint small hl-inline-peek">{firstLine(finding.problem)}</span>{/if}
    </button>
    {#if open}
      <div class="hl-find-md" data-finding-problem><Markdown text={finding.problem} /></div>
      {#if finding.fix}<div class="hl-find-md hl-find-fix" data-finding-fix><span class="hl-fix-label">Fix</span><Markdown text={finding.fix} /></div>{/if}
      {#if suggestion}
        {@const was = current ? highlightLines(current, finding.file) : []}
        {@const now = highlightLines(lines(suggestion), finding.file)}
        <div class="hl-codeblock hl-suggest" data-suggestion>
          <div class="hl-codehead"><span>Suggested change{finding.line ? ` · ${finding.file}:${first !== finding.line ? `${first}-` : ''}${finding.line}` : ''}</span></div>
          <pre class="hl-code hl-syntax">{#each was as html, index}<span class="hl-cl hl-cl-del"><span class="hl-ln">{(first ?? 0) + index}</span>-{@html html}</span>
{/each}{#each now as html, index}<span class="hl-cl hl-cl-add"><span class="hl-ln">{current ? '' : (first ?? 0) + index}</span>+{@html html}</span>
{/each}</pre>
        </div>
      {/if}
      {#each finding.related ?? [] as snippet}
        {@const link = blobLink(reviewedSha, snippet.file, snippet.startLine, snippet.endLine ?? snippet.startLine)}
        <div class="hl-codeblock" data-related>
          <div class="hl-codehead">
            <span title={snippet.label ?? ''}>{snippet.label ?? 'Related code'} · {snippetRange(snippet)}</span>
            <span class="grow"></span>
            {#if link}<IconButton icon="external-link" size="sm" bare label="Open this code on GitHub at the reviewed commit" onclick={() => openExternal(link)} />{/if}
            {#if canOpenCode && snippet.file}<IconButton icon="open-vscode" size="sm" bare label="Open this file in VS Code at the reviewed commit" disabled={rowBusy === 'open-code'} onclick={() => openReviewedCode(snippet.file, snippet.startLine, reviewedSha)} />{/if}
          </div>
          <pre class="hl-code hl-syntax">{#each highlightLines(lines(snippet.code), snippet.file) as html, index}<span class="hl-cl"><span class="hl-ln">{snippet.startLine ? snippet.startLine + index : ''}</span> {@html html}</span>
{/each}</pre>
        </div>
      {/each}
      {#if !alreadyPosted(finding)}
        <Field label={`Proposed comment${edited ? ' (edited)' : ''}`}>
          <Textarea autosize value={proposal} disabled={!!existing?.ghId && rowBusy !== null} oninput={(event) => (proposals[finding.id] = event.currentTarget.value)} />
        </Field>
        <div class="hl-row hl-review-wrap">
          <Button size="sm" pressed={!!previewing[finding.id]} title="Show the comment as GitHub will render it" onclick={() => (previewing[finding.id] = !previewing[finding.id])}>Preview</Button>
        </div>
        {#if previewing[finding.id]}<div class="hl-find-md hl-find-preview" data-comment-preview><Markdown text={proposal} /></div>{/if}
      {/if}
      <div class="hl-row hl-review-wrap">
        {#if !alreadyPosted(finding)}
          <Button size="sm" class={` ${rowBusy === `add:${finding.id}` ? 'is-busy' : ''}`} disabled={rowBusy !== null || !proposal.trim() || (!!existing?.ghId && existing.ghBody === proposal && existing.body === proposal)} title="Add to your private pending review on GitHub. Nothing is published until you submit the review." onclick={() => addFindings([finding], `add:${finding.id}`)}>
            {#if rowBusy === `add:${finding.id}`}<Spinner size={11} />{:else}<Icon name="message-square-plus" size={12} />{/if}
            {existing?.ghId ? 'Update in review' : 'Add to review'}
          </Button>
          <Button size="sm" class={`hl-post ${posting === finding.id ? 'is-busy' : ''}`} disabled={posting !== null || !finding.line || !!existing?.ghId || !proposal.trim()} title={existing?.ghId ? 'It is in your pending review: submit the review, or remove it first' : !finding.line ? 'This finding has no line to comment on' : 'Post this comment to GitHub now, in your name (asks once)'} onclick={() => postNow(finding.id, { path: finding.file, line: finding.line!, startLine: finding.startLine ?? null, body: proposal, findingId: finding.id, draftId: existing && !existing.ghId ? existing.id : null }, state !== 'current')}>
            {#if posting === finding.id}<Spinner size={11} />{:else}<Icon name="send" size={12} />{/if}Post now
          </Button>
          {#if edited}<Button size="sm" title="Go back to the saved comment" onclick={() => delete proposals[finding.id]}>Reset</Button>{/if}
          {#if existing}
            <Button size="sm" disabled={removingDraft === existing.id} title="Remove this comment from your review" onclick={() => removeDraft(existing.id)}><Icon name="x" size={12} />Remove from review</Button>
          {/if}
        {/if}
        <span class="grow"></span>
        {#if discussSession}<IconButton icon="messages" size="sm" label="Discuss this in the AI review session" onclick={() => discuss([quoteFinding(finding)])} />{/if}
        {#if blobLink(reviewedSha, finding.file, first, finding.line)}
          <IconButton icon="external-link" size="sm" label="Open this code on GitHub at the reviewed commit" onclick={() => openExternal(blobLink(reviewedSha, finding.file, first, finding.line)!)} />
        {/if}
        {#if canOpenCode && finding.file}
          <IconButton icon="open-vscode" size="sm" label="Open this file in VS Code at the reviewed commit" disabled={rowBusy === 'open-code'} onclick={() => openReviewedCode(finding.file, first, reviewedSha)} />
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
      {#if thread.mine}<Chip class="hl-you">You</Chip>{/if}
      {#if thread.replies.length}<Chip>{thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</Chip>{/if}
      {#if pending.length}<Chip tone="info">{pending.length} reply draft{pending.length === 1 ? '' : 's'}</Chip>{/if}
      {#if thread.outdated}<Chip tone="warn">outdated</Chip>{/if}
      {#if thread.addressed}<Chip tone={chipClass(thread.addressed.status)}>{verdictLabel(thread.addressed)}</Chip>{/if}
      {#if !open}<span class="ws-faint small hl-inline-peek">{firstLine(thread.body)}</span>{/if}
    </button>
    {#if open}
      {#if withHunk && thread.diffHunk}{@render hunk(thread.diffHunk, thread.path, 6)}{/if}
      <div class="hl-inline-post" class:mine={thread.mine}><Markdown text={thread.body} github /></div>
      {#each thread.replies as reply}
        <div class="hl-inline-post" class:mine={isMe(reply.author)}>
          <div class="ws-faint small"><strong>{person(reply.author, reply.authorName)}</strong>{#if isMe(reply.author)} <Chip class="hl-you">You</Chip>{/if}{reply.createdAt ? ` · ${fmtTime(reply.createdAt)}` : ''}</div>
          <Markdown text={reply.body} github />
        </div>
      {/each}
      {#each pending as reply (reply.id)}
        <div class="hl-inline-post mine" data-reply-draft={reply.id}>
          <div class="hl-row hl-review-wrap"><Chip class="hl-you">You</Chip><Chip tone={reply.ghId ? 'info' : ''}>{reply.ghId ? 'In pending review' : 'Local draft'}</Chip>
            <span class="grow"></span>
            {#if !reply.ghId}<Button size="sm" class="hl-post" disabled={rowBusy !== null} onclick={() => replyNow(thread, reply.body, reply.id)}><Icon name="send" size={12} />Post now</Button>{/if}
            <IconButton icon="x" size="sm" label="Remove this reply draft" disabled={removingDraft === reply.id} onclick={() => removeDraft(reply.id)} />
          </div>
          <Markdown text={reply.body} github />
        </div>
      {/each}
      <Field label="Reply">
        <Textarea rows={3} value={text} placeholder="Write a reply…" oninput={(event) => (replyText[thread.id] = event.currentTarget.value)} />
      </Field>
      <div class="hl-row hl-review-wrap">
        <Button size="sm" class={` ${rowBusy === `reply:${thread.id}` ? 'is-busy' : ''}`} disabled={rowBusy !== null || !text.trim() || !thread.nodeId} title={thread.nodeId ? 'Add to your private pending review. Nothing is published until you submit the review.' : 'Refresh the threads first'} onclick={() => replyToReview(thread)}><Icon name="message-square-plus" size={12} />Add to pending review</Button>
        <Button size="sm" class="hl-post" disabled={rowBusy !== null || !text.trim()} title="Post this reply now, in your name (asks once)" onclick={() => replyNow(thread, text)}><Icon name="send" size={12} />Post reply now</Button>
        <span class="grow"></span>
        {#if discussSession}<IconButton icon="messages" size="sm" label="Discuss this thread in the AI review session" onclick={() => discuss([quoteThread(thread)])} />{/if}
        {#if thread.url}<IconButton icon="external-link" size="sm" label="Open on GitHub" onclick={() => openExternal(thread.url!)} />{/if}
      </div>
    {/if}
  </div>
{/snippet}

{#snippet hunk(text: string, path: string, last: number = 0)}
  {@const all = parsePatch(text)}
  {@const rows = last ? all.slice(-last) : all}
  {@const html = highlightDiff(rows, path)}
  <div class="hl-diff hl-review-hunk hl-syntax">
    {#each rows as row, index (index)}
      <div class="hl-diff-line hl-diff-{row.kind === 'note' ? 'ctx' : row.kind}"><span class="hl-diff-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span><span class="hl-diff-text">{#if row.kind === 'hunk' || row.kind === 'note'}{row.text}{:else}{@html html[index]}{/if}</span></div>
    {/each}
  </div>
{/snippet}

{#snippet draftCard(item: ReviewCommentDraft)}
  <div class="hl-inline hl-inline-draft mine" data-inline-draft={item.id}>
    <div class="hl-find-head hl-review-wrap">
      <Icon name="square-pen" size={12} /><Chip class="hl-you">You</Chip>
      <Chip tone={item.ghId ? 'info' : ''}>{item.ghId ? 'In pending review' : 'Local draft'}</Chip>
      <span class="grow"></span>
      <IconButton icon="square-pen" size="sm" label="Show your pending review in the Submit panel" onclick={() => showPanel('drafts')} />
      <IconButton icon="x" size="sm" label="Remove this comment" disabled={removingDraft === item.id} onclick={() => removeDraft(item.id)} />
    </div>
    <Markdown text={item.body} github />
  </div>
{/snippet}

{#snippet inlineItem(item: Inline, withHunk: boolean)}
  {#if item.kind === 'finding'}{@render findingCard(item.finding)}
  {:else if item.kind === 'thread'}{@render threadCard(item.thread, withHunk)}
  {:else}{@render draftCard(item.draft)}{/if}
{/snippet}

{#snippet reviewCard(review: Review)}
  {@const run = review.runs[0]}
  {@const done = review.runs.find((item) => item.state === 'done')}
  {@const loadingThis = busy === 'load' && review.id === selected?.id}
  <button type="button" class="hl-git-card" class:on={review.id === selected?.id} onclick={() => (store.reviewId = review.id)}>
    <span class="hl-git-name">
      {#if loadingThis}<Spinner size={11} />{:else}<Icon name="git-pull-request" size={12} />{/if}
      {review.repo.split('/').pop()} #{review.number}
    </span>
    <span class="hl-git-path">{review.title}</span>
    <span class="hl-chips">
      {#if run}
        <Chip tone={chipClass(run.state)}>
          {#if run.state === 'running' || run.state === 'queued'}<Spinner size={10} />{:else if run.state === 'done'}<Icon name="check" size={11} />{:else if run.state === 'error'}<Icon name="x" size={11} />{/if}
          {run.state === 'done' ? (REVIEW_VERDICTS[run.verdict ?? ''] ?? `${run.findings?.length ?? 0} findings`) : run.state}
        </Chip>
        <Chip>{run.kind}</Chip>
        {#if done?.headSha && review.headSha && done.headSha !== review.headSha}<Chip tone="warn">new commits</Chip>{/if}
      {:else}
        <Chip>not reviewed</Chip>
      {/if}
      {#if review.posted?.length}<Chip>{review.posted.length} posted</Chip>{/if}
    </span>
  </button>
{/snippet}

<dialog bind:this={setupDialog} class="hl-review-dialog" aria-labelledby="review-setup-title">
  <form onsubmit={(event) => { event.preventDefault(); startConfiguredReview(); }}>
    <header class="hl-row"><h2 id="review-setup-title">AI code review</h2><span class="grow"></span>
      <IconButton icon="x" label="Close review setup" onclick={() => setupDialog.close()} />
    </header>
    <p class="ws-faint small">Choose how to review. Reviewers can read code but cannot change it or publish comments.</p>
    <div class="hl-review-modes">
      {#if reviewButton.showAffectedStrategy}
        <label class="hl-review-mode-affected" class:on={reviewStrategy === 'affected'}><input type="radio" name="review-depth" value="affected" bind:group={reviewKind} />
          <strong>{affectedStrategyLabel(affected.length)}</strong><span>{affectedStrategyDescription(affected.length, invalidatedCount)}</span>
        </label>
      {/if}
      <label class:on={reviewStrategy === 'single'}><input type="radio" name="review-depth" value="single" bind:group={reviewKind} />
        <strong>Single review</strong><span>One reviewer reads the PR, its instructions, tests and discussion. Faster and uses fewer credits.</span>
      </label>
      <label class:on={reviewStrategy === 'complex'}><input type="radio" name="review-depth" value="complex" bind:group={reviewKind} />
        <strong>Deep review</strong><span>Two independent reviewers, then a judge checks and merges their findings. More thorough, slower and uses more credits.</span>
      </label>
    </div>
    <div class="hl-review-options">
      <div class="hl-field"><span>Persona</span><SearchSelect options={agents} value={reviewAgent} ariaLabel="Review persona" onchange={(value) => reviewAgent = value} /></div>
      <div class="hl-field"><span>Model</span><SearchSelect options={modelOptions} value={reviewModel} ariaLabel="Review model" onchange={(value) => { reviewSetupTouched = true; reviewModel = value; const model = store.models.find((item) => `${item.provider}/${item.id}` === value); if (model?.thinkingLevels.length && !model.thinkingLevels.includes(reviewThinking)) reviewThinking = model.thinkingLevels[0]; }} /></div>
      <Field label="Effort"><Select options={[...effortLevels.map((level) => ({ value: level, label: level }))]} value={reviewThinking} onchange={(next) => { reviewThinking = next as typeof reviewThinking; }} ariaLabel="Review effort" /></Field>
      {#if store.backend === 'copilot'}
        <Field label="Context size"><Select options={[{ value: 'default', label: 'Default' }, { value: 'long_context', label: 'Long context (if supported)' }]} value={reviewContext} onchange={(next) => { reviewContext = next as typeof reviewContext; }} ariaLabel="Review context size" /></Field>
      {/if}
    </div>
<p class="ws-faint small">Using {store.backend === 'copilot' ? 'GitHub Copilot' : store.backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter'}. The selected settings apply to every reviewer and the judge.</p>
    <div class="hl-row" style="justify-content:flex-end">
      <Button onclick={() => setupDialog.close()}>Cancel</Button>
      <Button variant="send" type="submit" disabled={busy === 'start' || !!activeRun || !reviewAgent}>{#if busy === 'start'}<Spinner size={13} />{/if}{busy === 'start' ? 'Starting…' : reviewSubmitLabel(reviewStrategy, affected.length)}</Button>
    </div>
  </form>
</dialog>

<div class="hl-view" style={listOpen ? `grid-template-columns:clamp(180px, ${splitWidth}px, 30%) 1px minmax(0,1fr)` : 'grid-template-columns:34px 1px minmax(0,1fr)'}>
  {#if listOpen}
  <aside class="hl-split-rail" style="overflow:auto" aria-label="Pull requests to review">
    <div class="hl-row" style="justify-content:space-between">
      <h2 style="font-size:14px"><CollapseToggle variant="title" side="left" collapsed={false} label="reviews list" title="PR Reviews" onToggle={() => setList(false)} /></h2>
      <span class="hl-row">
        <Button variant="primary" class={` ${adding ? 'on' : ''}`} pressed={adding} onclick={() => (adding = !adding)}>
          <Icon name={adding ? 'x' : 'plus'} size={13} />{adding ? 'Close' : 'Add'}
        </Button>
        <CollapseToggle side="left" collapsed={false} label="reviews list" onToggle={() => setList(false)} />
      </span>
    </div>

    {#if adding}
      <Card as="form" onsubmit={(event: SubmitEvent) => { event.preventDefault(); void addReview(); }} style="padding:9px">
        <div class="ws-seg ws-seg-fill" role="group" aria-label="Add pull request by">
          <button type="button" aria-pressed={addMode === 'link'} onclick={() => { addMode = 'link'; jiraResult = null; }}>PR link</button>
          <button type="button" aria-pressed={addMode === 'browse'} onclick={() => { addMode = 'browse'; jiraResult = null; }}>Browse</button>
          <button type="button" aria-pressed={addMode === 'jira'} onclick={() => { addMode = 'jira'; jiraResult = null; }}>Jira PBI</button>
        </div>
        {#if addMode === 'link'}
          <Field label="Pull request link">
            <Input bind:value={passUrl} placeholder="https://host/owner/name/pull/12" spellcheck="false" />
          </Field>
        {:else if addMode === 'jira'}
          <Field label="Jira link or key">
            <Input bind:value={jiraInput} placeholder="SPRINT-12 or https://jira.example.com/browse/SPRINT-12" spellcheck="false" oninput={() => (jiraResult = null)} />
          </Field>
          {#if jiraResult}
            <p class="ws-faint small" role="status">{jiraResult.text}</p>
            {#each jiraResult.notes as note}
              <p class="ws-faint small hl-review-warn" role="alert">{note}</p>
            {/each}
          {/if}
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
          <Button variant="send" class={` ${busy === 'add' ? 'is-busy' : ''}`} type="submit" disabled={busy === 'add' || (addMode === 'link' ? !passUrl.trim() : addMode === 'jira' ? !jiraInput.trim() : !chosenRepo || !chosenPr)}>
            {#if busy === 'add'}<Spinner size={13} />{:else}<Icon name="plus" size={14} />{/if}
            {busy === 'add' ? (addMode === 'jira' ? 'Searching…' : 'Adding…') : 'Add'}
          </Button>
          <Button onclick={() => (adding = false)}>
            <Icon name="x" size={13} />Cancel
          </Button>
        </div>
      </Card>
    {/if}

    {#each reviewGroups.groups as group (group.key)}
      <div class="hl-jira-group" role="group" aria-label={`${group.key} pull requests`}>
        <div class="hl-jira-head">
          {#if jiraBase && jiraUrl(group.key, { jiraBase })}
            <button type="button" class="hl-jira-key small hl-jira-link" aria-label={`Open Jira issue ${group.key}`}
              data-tip={`Open ${group.key} on Jira in your browser`} onclick={() => openJira(group.key)}>
              <Icon name="jira" size={11} /><span>{group.key}</span>
            </button>
          {:else}
            <span class="hl-jira-key small"><Icon name="jira" size={11} /><span>{group.key}</span></span>
          {/if}
        </div>
        {#each group.reviews as review (review.id)}
          {@render reviewCard(review)}
        {/each}
      </div>
    {/each}
    {#each reviewGroups.ungrouped as review (review.id)}
      {@render reviewCard(review)}
    {/each}
    {#if reviews.length === 0 && !adding}<p class="ws-faint small">No reviews yet. Add a remote pull request to review it.</p>{/if}
  </aside>
  <ResizeHandle class="hl-split-div" value={splitWidth} min={180} max={420} label="Resize the reviews panel"
    onchange={(value) => { splitWidth = value; writeSize('reviews-rail', value); }} />
  {:else}
  <!-- Collapsed: a full-height strip, the whole of it expands the list. -->
  <div class="hl-split-strip" style="display:flex;min-height:0">
    <CollapseToggle variant="strip" side="left" collapsed label="reviews list" title="PR Reviews" onToggle={() => setList(true)} />
  </div>
  <div class="hl-split-div" aria-hidden="true"></div>
  {/if}
  <div class="hl-split-main hl-review-main" style={`grid-column:3;display:grid;grid-template-rows:auto auto minmax(0,1fr);gap:6px`}>
    {#if selected}
      {@const totals = files.reduce((sum, file) => ({ added: sum.added + file.added, removed: sum.removed + file.removed }), { added: 0, removed: 0 })}
      {@const passing = pr ? pr.checks.filter((check) => CHECK_OK.has(check.state)).length : 0}
      {@const failing = pr ? pr.checks.filter((check) => !CHECK_OK.has(check.state) && !CHECK_WAITING.has(check.state)).length : 0}
      <header class="hl-review-head">
        <div class="hl-row hl-review-titlebar">
          <Icon name={pr?.draft ? 'git-pull-request-draft' : pr && pr.state !== 'OPEN' ? (pr.state === 'MERGED' ? 'git-merge' : 'git-pull-request-closed') : 'git-pull-request'} size={15} />
          <h2 class="hl-review-name">{selected.repo}#{selected.number}</h2>
          <span class="hl-review-title" title={selected.title}>{selected.title}</span>
          <span class="grow"></span>
          {#each selectedJira as link (link.key)}
            <IconButton icon="jira" label={link.label} title={link.title} onclick={() => void openExternal(link.url)} />
          {/each}
          <IconButton icon="external-link" label="Open on GitHub" onclick={() => openExternal(selected!.url)} />
          <IconButton icon="open-explorer" label="Open an isolated copy of the PR head in Explorer (not your working branch)" disabled={rowBusy === 'open-code'} onclick={() => act('open-code', () => api.post(`/api/reviews/${selected!.id}/open`, { target: 'folder' }))} />
          <IconButton icon="open-vscode" label="Open an isolated copy of the PR head in VS Code" disabled={rowBusy === 'open-code'} onclick={() => act('open-code', () => api.post(`/api/reviews/${selected!.id}/open`, { target: 'vscode' }))} />
          <IconButton icon="rotate-cw" label="Reload the diff and the comments" busy={busy === 'threads' || polling} onclick={() => { void refreshDiff(selected!.id); void loadThreads(); void pollFreshness(selected!.id); }} />
        </div>
        <section class="hl-review-overview" aria-label="Pull request state">
          {#if pr}
            <div class="hl-row hl-review-meta">
              <Chip tone={pr.state === 'OPEN' && !pr.draft ? 'ok' : 'info'}>{pr.draft ? 'draft' : pr.state.toLowerCase()}</Chip>
              {#if pr.head}<span class="hl-review-branch" title={`${pr.head} → ${pr.base}`}><Icon name="git-branch" size={12} />{pr.head} → {pr.base}</span>{/if}
              <span title="Author"><Icon name="users" size={12} />{person(pr.author)}</span>
              {#if pr.checks.length}
                <span class:hl-review-bad={failing > 0} title={`${passing} of ${pr.checks.length} checks passing`}><Icon name={failing ? 'circle-x' : 'circle-check'} size={12} />{passing}/{pr.checks.length} checks</span>
              {/if}
              {#if approvers.length}<span class="hl-review-approved" title="Approved"><Icon name="check" size={12} />{approvers.map((login) => person(login)).join(', ')}</span>{/if}
              {#if requestedChanges.length}<span class="hl-review-bad" title="Requested changes"><Icon name="circle-alert" size={12} />{requestedChanges.map((login) => person(login)).join(', ')}</span>{/if}
              <span class="grow"></span>
              <IconButton icon={detailsOpen ? 'chevron-up' : 'chevron-down'} size="sm" bare expanded={detailsOpen} label={detailsOpen ? 'Hide checks, people and description' : 'Show checks, people and description'} onclick={() => (detailsOpen = !detailsOpen)} />
            </div>
            {#if detailsOpen}
              <div class="hl-review-details">
                {#if pr.assignees.length || commenters.length}
                  <div class="hl-review-people">
                    {#if pr.assignees.length}<span title="Assignees"><span class="ws-faint">Assigned</span> {pr.assignees.map((login) => person(login)).join(', ')}</span>{/if}
                    {#if commenters.length}<span title="Commented"><span class="ws-faint">Commented</span> {commenters.map((login) => person(login)).join(', ')}</span>{/if}
                  </div>
                {/if}
                {#each pr.checks as check}
                  <div class="hl-row hl-review-check">
                    <Chip tone={CHECK_OK.has(check.state) ? 'ok' : CHECK_WAITING.has(check.state) ? 'info' : 'err'}>{check.state.toLowerCase()}</Chip>
                    <span class="hl-review-check-name">{check.name}</span>
                    {#if check.url}<IconButton icon="external-link" size="sm" bare label={`Open the ${check.name} check`} onclick={() => openExternal(check.url!)} />{/if}
                  </div>
                {/each}
                <Markdown text={pr.body || 'No description.'} github />
              </div>
            {/if}
          {:else}<span class="ws-faint small">{pollError ? `Could not read PR state: ${pollError}` : 'Loading PR state…'}</span>{/if}
        </section>
        <ol class="hl-review-steps" aria-label="Review steps">
          <li>
            <Button variant="ghost" size="sm" title="Read the changed files: the diff takes the full width" onclick={() => setDrawer(false)}>
              <span class="hl-step-n">1</span><span class="hl-step-name">Read the diff</span>
              <span class="hl-step-sum">{files.length} file{files.length === 1 ? '' : 's'}{#if files.length}&nbsp;<span class="hl-plus">+{totals.added}</span>&nbsp;<span class="hl-minus">−{totals.removed}</span>{/if}</span>
            </Button>
          </li>
          <li>
            <Button variant="ghost" size="sm" pressed={drawerOpen && panel === 'discussion'} title="What reviewers already said on GitHub" onclick={() => showPanel('discussion')}>
              <span class="hl-step-n">2</span><span class="hl-step-name">Comments</span>
              <span class="hl-step-sum">{threads ? `${threads.length} thread${threads.length === 1 ? '' : 's'}` : '…'}{pr?.comments.length ? ` · ${pr.comments.length} general` : ''}</span>
            </Button>
          </li>
          <li class="hl-step-ai">
            <Button variant="ghost" size="sm" pressed={drawerOpen && panel === 'findings'} title="What the AI review found" onclick={() => showPanel('findings')}>
              <span class="hl-step-n">3</span><span class="hl-step-name">AI review</span>
              <span class="hl-step-sum">
                {#if activeRun}<Spinner size={10} /> {activeRun.kind === 'complex' ? 'deep review' : 'review'} running
                {:else if shownRun?.state === 'done'}<span class:hl-review-approved={shownRun.verdict === 'APPROVE'} class:hl-review-warn={!!shownRun.verdict && shownRun.verdict !== 'APPROVE'}>{REVIEW_VERDICTS[shownRun.verdict ?? ''] ?? 'Done'}</span> · {findings.length} finding{findings.length === 1 ? '' : 's'}
                {:else if shownRun}<span class:hl-review-bad={shownRun.state === 'error'}>{shownRun.state === 'error' ? 'failed' : shownRun.state}</span>
                {:else}not run{/if}
              </span>
            </Button>
            {#if activeRun}
              <Button size="sm" icon="square" busy={rowBusy === `stop:${activeRun.id}`} disabled={rowBusy === `stop:${activeRun.id}`} title="Stop the running review sessions" onclick={() => act(`stop:${activeRun.id}`, () => store.stopReview(selected!.id, activeRun.id), 'Review stopped')}>Stop</Button>
            {:else}
              <Button size="sm" icon={reviewButton.icon} class={reviewButton.tone === 'warn' ? 'hl-review-recheck' : ''} data-tone={reviewButton.tone} busy={busy === 'start'} disabled={busy === 'start'} onclick={openReviewSetup} title={reviewButton.title}>{reviewButton.label}</Button>
            {/if}
            {#if discussSession}
              <IconButton icon="messages" label="Open the AI review session: talk to the reviewer like any other session" onclick={() => openSession(discussSession!)} />
            {/if}
          </li>
          <li>
            <Button variant="ghost" size="sm" pressed={drawerOpen && panel === 'drafts'} title="Your comments and replies, submitted to GitHub as one review" onclick={() => showPanel('drafts')}>
              <span class="hl-step-n">4</span><span class="hl-step-name">Submit</span>
              <span class="hl-step-sum" data-pending-count={store.drafts.length}>{store.drafts.length} pending</span>
            </Button>
          </li>
        </ol>
      </header>

      <div class="hl-row hl-fresh" role="status" aria-live="polite" data-fresh={freshness ? (freshness.moved || affected.length ? 'moved' : 'current') : 'unknown'}>
        {#if !freshness}
          <span class="ws-faint small">{#if pollError}<Icon name="triangle-alert" size={11} /> Could not check the pull request{:else}<Spinner size={10} /> Checking the pull request…{/if}</span>
        {:else}
          <span class="ws-faint small" title={freshness.moved ? `The pull request head is commit ${freshness.headSha}; the last AI review was of ${freshness.reviewedSha}` : `Up to date: the diff shows commit ${freshness.headSha}`}><Icon name="git-commit" size={11} /> {short(freshness.headSha)}</span>
        {/if}
        <span class="grow"></span>
        <span class="ws-faint small" title={pollError ?? 'The pull request is checked every 15 seconds while this window is visible.'}>
          {pollError ? `check failed: ${pollError.slice(0, 80)}` : freshness ? `checked ${ago(freshness.checkedAt)}` : ''}{visible ? '' : ' · paused (window hidden)'}
        </span>
      </div>

      <div class="hl-review-work" class:drawer={drawerOpen}
        style={drawerOpen ? `--drawer:${drawerWidth}px` : ''}>
        <div class="hl-scroll hl-review-code">
          {#if files.length > 0}
            {@const at = files.findIndex((file) => file.path === openFile)}
            <div class="hl-row hl-review-filebar">
              <IconButton icon="arrow-up" size="sm" label="Previous file" disabled={at <= 0} onclick={() => stepFile(-1)} />
              <IconButton icon="arrow-down" size="sm" label="Next file" disabled={at < 0 || at >= files.length - 1} onclick={() => stepFile(1)} />
              <span class="ws-faint small" title="Changed files">{at + 1}/{files.length}</span>
              <Select options={[...files.map((file) => ({ value: file.path, label: file.path, hint: `+${file.added} −${file.removed}` }))]} value={openFile ?? undefined} onchange={(next) => { openFile = next as typeof openFile; }} ariaLabel="Changed file" />
              {#if openFile}
                <IconButton icon="external-link" size="sm" label="Open this file on GitHub" disabled={!blobLink(selected.headSha, openFile)} onclick={() => openExternal(blobLink(selected!.headSha, openFile!)!)} />
                {#if canOpenCode}<IconButton icon="open-vscode" size="sm" label="Open this file in VS Code at the PR head" disabled={rowBusy === 'open-code'} onclick={() => openReviewedCode(openFile!, null, selected!.headSha)} />{/if}
              {/if}
            </div>
            <p class="ws-faint small hl-review-hint"><Icon name="message-square-plus" size={11} /> Click a line number to comment on that line.</p>
            {#each files.filter((file) => file.path === openFile) as file (file.path)}
              {@const marked = new Set(findings.filter((finding) => finding.file === file.path && finding.line).flatMap((finding) => Array.from({ length: finding.line! - (finding.startLine ?? finding.line!) + 1 }, (_, index) => (finding.startLine ?? finding.line!) + index)))}
              {@const rows = diffRows(file.patch)}
              {@const coloured = highlightDiff(rows, file.path)}
              {@const placed = placeInline(file.path, rows)}
              <div class="hl-diff hl-review-diff hl-syntax" aria-label={`Diff of ${file.path}`}>
                {#each rows as row, index (index)}
                  <div class="hl-diff-line hl-diff-{row.kind === 'note' ? 'ctx' : row.kind}" class:hl-diff-marked={row.newLine !== undefined && marked.has(row.newLine)}>
                    <span class="hl-diff-num">{row.oldLine ?? ''}</span>
                    {#if row.newLine !== undefined}
                      <button type="button" class="hl-diff-num" tabindex="-1" title={`Comment on line ${row.newLine}`} onclick={() => composeAt(row.newLine!)}>{row.newLine}</button>
                    {:else}<span class="hl-diff-num"></span>{/if}
                    <span class="hl-diff-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
                    <span class="hl-diff-text">{#if row.kind === 'hunk' || row.kind === 'note'}{row.text}{:else}{@html coloured[index]}{/if}</span>
                  </div>
                  {#each placed.at.get(index) ?? [] as item}{@render inlineItem(item, false)}{/each}
                  {#if row.newLine !== undefined && inlineLine === row.newLine}
                    <form class="hl-inline hl-inline-compose" aria-label={`New comment on line ${row.newLine}`} onsubmit={(event) => { event.preventDefault(); void addLineComment(row.newLine!); }}>
                      <Field label={`Comment on ${file.path}:${row.newLine}`}><Textarea rows={3} bind:value={inlineBody} placeholder="Write a review comment…" /></Field>
                      <div class="hl-row hl-review-wrap">
                        <Button size="sm" type="submit" disabled={!inlineBody.trim() || rowBusy !== null} title="Add to your private pending review"><Icon name="message-square-plus" size={12} />Add to review</Button>
                        <Button size="sm" class="hl-post" disabled={!inlineBody.trim() || posting !== null} onclick={async () => { if (await postNow(`line:${row.newLine}`, { path: file.path, line: row.newLine!, body: inlineBody }, false)) { inlineLine = null; inlineBody = ''; } }}><Icon name="send" size={12} />Post now</Button>
                        <Button size="sm" onclick={() => (inlineLine = null)}>Cancel</Button>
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
              {#if busy === 'load'}<Spinner size={11} />Loading the diff…{:else}{diffError ? `Could not load diff: ${diffError}` : 'This PR has no diff.'}<Button size="sm" onclick={() => loadReview(selected!.id)}>Retry</Button>{/if}
            </p>
          {/if}
        </div>

        {#if drawerOpen}
          <ResizeHandle class="hl-split-div hl-review-drawer-div" value={drawerWidth} min={280} max={760} invert label="Resize the review panel"
            onchange={(value) => { drawerWidth = value; writeSize('reviews-drawer', value); }} />
        {/if}
        <div class="hl-scroll hl-review-drawer" hidden={!drawerOpen}>
          <div class="hl-row hl-review-drawer-head">
            <Icon name={drawerTab.icon} size={13} />
            <strong class="small">{drawerTab.label}</strong>
            {#if panelCount(panel)}<Chip variant="count">{panelCount(panel)}</Chip>{/if}
            <span class="grow"></span>
            {#if panel === 'discussion'}
              <IconButton icon="rotate-cw" size="sm" label="Reload the threads: replies, and whether later commits moved the code (outdated)" busy={busy === 'threads'} disabled={busy === 'threads'} onclick={loadThreads} />
            {:else if panel === 'findings' && discussSession}
              <IconButton icon="messages" size="sm" label="Open the AI review session: talk to the reviewer like any other session" onclick={() => openSession(discussSession!)} />
            {:else if panel === 'drafts' && selected.pendingReview}
              <IconButton icon="external-link" size="sm" label="Open pending review" onclick={() => openExternal(selected!.pendingReview!.url)} />
            {/if}
            <IconButton icon="x" size="sm" label="Close the panel to give the diff the full width" onclick={() => setDrawer(false)} />
          </div>

          {#if panel === 'discussion'}
          <section class="hl-review-panel" aria-label="Threads on GitHub">
            {#if threadsError}<p class="ws-faint small">Could not read the threads: {threadsError}</p>{/if}
            {#if threads?.length}<Input type="search" bind:value={threadSearch} placeholder="Filter by person, file or text…" aria-label="Filter comments" />{/if}
            {#each filteredThreads as thread (thread.id)}
              {@const open = focusedThread?.id === thread.id}
              <div class="hl-review-item" class:on={open} data-thread={thread.id}>
                <button type="button" class="hl-review-item-head" aria-expanded={open} onclick={() => { selectedThread = open ? -1 : thread.id; if (!open) chooseThread(thread); }}>
                  <span class="hl-row hl-review-wrap">
                    <strong class="small">{person(thread.author, thread.authorName)}</strong>
                    <span class="ws-faint small hl-review-loc">{thread.path.split('/').pop()}{thread.line ? `:${thread.line}` : ''}</span>
                    {#if thread.replies.length}<span class="ws-faint small">· {thread.replies.length} {thread.replies.length === 1 ? 'reply' : 'replies'}</span>{/if}
                    {#if thread.outdated}<Chip tone="warn" title="Later commits changed the code under this comment">outdated</Chip>{/if}
                    {#if thread.mine}<Chip class="hl-you">You</Chip>{/if}
                    {#if thread.addressed}<Chip tone={chipClass(thread.addressed.status)} title={thread.addressed.evidence ?? ''}>{verdictLabel(thread.addressed)}</Chip>{/if}
                  </span>
                  {#if !open}<span class="ws-faint small hl-inline-peek">{firstLine(thread.body)}</span>{/if}
                </button>
                {#if open}
                  <div class="ws-faint small" title={thread.path}>{thread.path}{thread.line ? `:${thread.line}` : ''}{thread.createdAt ? ` · ${fmtTime(thread.createdAt)}` : ''}</div>
                  {#if thread.diffHunk}{@render hunk(thread.diffHunk, thread.path)}{/if}
                  <Markdown text={thread.body} github />
                  {#each thread.replies as reply}
                    <div class="hl-review-reply"><span class="ws-faint small">{person(reply.author, reply.authorName)}{reply.createdAt ? ` · ${fmtTime(reply.createdAt)}` : ''}</span><Markdown text={reply.body} github /></div>
                  {/each}
                  <div class="hl-row hl-review-wrap">
                    <Button size="sm" icon="arrow-left" disabled={!files.some((file) => file.path === thread.path)} title="Open the file and the thread in the diff, where you can reply" onclick={() => void goToThread(thread)}>Show in diff</Button>
                    <span class="grow"></span>
                    <IconButton icon="list-checks" size="sm" label="Ask a read-only session whether this thread is addressed" disabled={!!runningCheck || rowBusy === 'check'} onclick={() => check({ threadIds: [thread.id] })} />
                    {#if thread.url}<IconButton icon="external-link" size="sm" label="Open the thread on GitHub" onclick={() => openExternal(thread.url!)} />{/if}
                    <Select options={[{ value: '', label: 'Not checked' }, ...STATUSES.map((status) => ({ value: status.value, label: status.label }))]} value={thread.addressed?.status ?? ''} onchange={(next) => mark({ threadId: thread.id }, next)} disabled={rowBusy === `mark:${thread.id}`} ariaLabel="Thread status" />
                  </div>
                {/if}
              </div>
            {/each}
            {#if !threads && !threadsError}<p class="ws-faint small"><Spinner size={10} /> Reading the threads…</p>{/if}
            {#if threads && threads.length === 0}<p class="ws-faint small">No review threads on this pull request.</p>{/if}
            {#if threads?.length && !filteredThreads.length}<p class="ws-faint small">No comments match your filter.</p>{/if}
            {#if pr?.comments.length}
              <details class="hl-review-general"><summary class="ws-faint small">General discussion ({pr.comments.length})</summary>
                {#each pr.comments as comment}
                  <div class="hl-review-item">
                    <div class="hl-row"><strong class="small">{person(comment.author)}</strong><span class="grow"></span>
                      <IconButton icon="external-link" size="sm" bare label="Open this comment on GitHub" onclick={() => openExternal(comment.url)} /></div>
                    <Markdown text={comment.body} github />
                  </div>
                {/each}
              </details>
            {/if}
          </section>
          {/if}

          {#if panel === 'findings'}
          <section class="hl-review-panel" aria-label="Findings">
            {#if shownRun}
              <p class="ws-faint small">
                {shownRun.kind === 'complex' ? 'Deep review' : 'Review'} of {short(shownRun.headSha)} · {fmtTime(shownRun.createdAt)}{shownRun.state === 'done' ? ` · ${REVIEW_VERDICTS[shownRun.verdict ?? ''] ?? 'no recommendation'}` : ` · ${shownRun.state}`}
                {#if selected.runs.length > 1}<Button size="sm" variant="ghost" onclick={() => showPanel('history')}>Other runs</Button>{/if}
              </p>
            {/if}
            {#if shownRun?.focus?.length}
              <p class="ws-faint small">Targeted re-review of {shownRun.focus.length} item(s): only what still applies is listed.</p>
            {/if}
            {#if findings.length}
              <div class="hl-row hl-pick-bar hl-review-wrap">
                <label class="hl-review-pickall small"><input type="checkbox" aria-label="Select all findings" checked={pickedFindings.length === findings.length} onchange={() => (picked = pickedFindings.length === findings.length ? [] : findings.map(findingKey))} />{pickedFindings.length ? `${pickedFindings.length} selected` : 'Select all'}</label>
                {#if affected.some((key) => key.startsWith('finding:'))}
                  <Button size="sm" variant="ghost" onclick={() => (picked = affected.filter((key) => key.startsWith('finding:')))}>Select affected</Button>
                {/if}
                <span class="grow"></span>
                <Button size="sm" icon="message-square-plus" busy={rowBusy === 'add-findings'} disabled={!pickedFindings.length || rowBusy !== null} title="Add the selected findings, with their proposed comments, to your private pending review. Nothing is published until you submit." onclick={() => addFindings(pickedFindings)}>Add to review</Button>
                {#if discussSession}
                  <IconButton icon="messages" size="sm" label="Discuss the selected findings in the AI review session" disabled={!pickedFindings.length} onclick={() => discuss(pickedFindings.map(quoteFinding))} />
                {/if}
                <IconButton icon="scan-search" size="sm" label="Re-review the selected items at the current head" disabled={!picked.length || !!activeRun || busy === 'start'} onclick={() => reReview(picked)} />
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
                    {#if status}<Chip tone={status.cls}>{status.label}</Chip>{/if}
                    {#if state !== 'current'}<Chip tone="warn" title={stateTitle(state)}>{stateLabel(state)}</Chip>{/if}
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
              <p class="ws-faint small">{activeRun ? 'The review is running. Findings appear here when the reviewer finishes; open its session to follow it or talk to it.' : shownRun?.state === 'done' ? 'This review reported no findings.' : 'Start an AI code review to collect findings. The reviewer is an ordinary session you can open and talk to.'}</p>
              {#if shownRun?.error}<p class="ws-faint small">Review failed: {shownRun.error}</p>{/if}
              <div class="hl-row">
                {#if !activeRun}<Button size="sm" icon={reviewButton.icon} class={reviewButton.tone === 'warn' ? 'hl-review-recheck' : ''} data-tone={reviewButton.tone} busy={busy === 'start'} disabled={busy === 'start'} onclick={openReviewSetup} title={reviewButton.title}>{reviewButton.label}</Button>{/if}
                {#if discussSession}<Button size="sm" icon="messages" onclick={() => openSession(discussSession!)}>Open the review session</Button>{/if}
              </div>
            {/if}
          </section>
          {/if}

          {#if panel === 'drafts'}
          <section class="hl-review-panel" aria-label="Draft comments">
            {#each store.drafts as draftComment (draftComment.id)}
              {@const dstate = draftState(draftComment.id)}
              <div class="hl-review-item" class:hl-stale={dstate === 'invalidated'} data-draft={draftComment.id} data-fresh={dstate}>
                <div class="hl-row hl-review-wrap">
                  <input type="checkbox" aria-label="Select this draft for a re-review" checked={picked.includes(`draft:${draftComment.id}`)} onchange={() => togglePick(`draft:${draftComment.id}`)} />
                  {#if draftComment.inReplyTo}<Chip>reply</Chip>{/if}
                  <span class="small hl-review-loc" title={draftComment.path}>{draftComment.path}:{draftComment.startLine && draftComment.startLine < draftComment.line ? `${draftComment.startLine}-` : ''}{draftComment.line}</span>
                  {#if dstate !== 'current'}<Chip tone="warn" title={stateTitle(dstate)}>{stateLabel(dstate)}</Chip>
                  {:else if draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha}<Chip tone="warn" title="Written on an older commit">{short(draftComment.sha)}</Chip>{/if}
                  <span class="grow"></span>
                  <Button size="sm" icon="send" class="hl-post" busy={posting === draftComment.id} disabled={posting !== null || !!draftComment.ghId || !!draftComment.inReplyTo} title={draftComment.inReplyTo ? 'Post a reply now from its thread in the diff' : draftComment.ghId ? 'It is in your pending review: submit the review, or remove it first' : 'Post just this comment to GitHub now, in your name (asks once)'} onclick={() => postNow(draftComment.id, { path: draftComment.path, line: draftComment.line, startLine: draftComment.startLine ?? null, body: draftComment.body, findingId: draftComment.findingId ?? null, draftId: draftComment.id }, dstate !== 'current' || !!(draftComment.sha && selected.headSha && draftComment.sha !== selected.headSha))}>Post</Button>
                  <IconButton icon="x" size="sm" label="Remove this draft" disabled={removingDraft === draftComment.id || busy === 'save-draft'} onclick={() => removeDraft(draftComment.id)} busy={removingDraft === draftComment.id} />
                </div>
                {#if editingDraft === draftComment.id}
                  <Field label="Comment"><Textarea bind:value={editBody} rows={6} /></Field>
                  <div class="hl-row">
                    <Button size="sm" disabled={!editBody.trim() || rowBusy === 'edit-draft'} onclick={() => act('edit-draft', async () => { await store.updateReviewDraft(selected!.id, draftComment.id, editBody); editingDraft = null; })}>Save locally</Button>
                    <Button size="sm" onclick={() => editingDraft = null}>Cancel</Button>
                  </div>
                {:else}
                  <Markdown text={draftComment.body} />
                  <div class="hl-row">
                    <Button size="sm" variant="ghost" icon="pencil" onclick={() => { editingDraft = draftComment.id; editBody = draftComment.body; }}>Edit</Button>
                    <span class="ws-faint small">{draftComment.ghId ? draftComment.body === draftComment.ghBody ? 'Saved on GitHub' : 'Local changes · save to GitHub to sync' : 'Local draft'}</span>
                  </div>
                {/if}
              </div>
            {/each}
            {#if store.drafts.length === 0}<p class="ws-faint small">No comments yet. Click a line number in the diff, or add AI findings to the review. Saving to GitHub stays private until you submit.</p>{/if}
            {#if openFile}
              <details class="hl-review-compose" bind:open={composing}><summary class="ws-faint small">Comment on a line outside the diff</summary>
                <div class="ws-faint small">{openFile}</div>
                <Field label="New-file line"><Input type="number" min={1} step={1} bind:value={commentLine} /></Field>
                <Field label="Comment text"><Textarea bind:value={commentBody} rows={5} /></Field>
                <Button size="sm" disabled={!commentBody.trim() || !Number.isInteger(commentLine) || commentLine < 1 || rowBusy === 'manual-draft'} onclick={addManualComment}>Add local draft</Button>
              </details>
            {/if}
            <div class="hl-review-submit">
              <Field label="Summary"><Textarea bind:value={submitBody} oninput={(event) => selectedKey && summaryCache.set(selectedKey, event.currentTarget.value)} rows={4} placeholder="Optional review summary…" /></Field>
              <div class="hl-row hl-review-wrap">
                <Button size="sm" icon="save" busy={busy === 'save-draft'} disabled={!!busy || !!editingDraft || (!selected.pendingReview && !store.drafts.length && !submitBody.trim())} title="Save the comments and summary as your private pending review on GitHub" onclick={saveToGitHub}>Save draft to GitHub</Button>
                <span class="grow"></span>
                <Select options={[{ value: 'COMMENT', label: 'Comment' }, { value: 'APPROVE', label: 'Approve' }, { value: 'REQUEST_CHANGES', label: 'Request changes' }]} value={submitEvent} onchange={(next) => { submitEvent = next as typeof submitEvent; }} ariaLabel="Review event" />
                <Button variant="send" icon="send" busy={busy === 'submit'} disabled={!!busy || !!editingDraft || (submitEvent === 'COMMENT' && store.drafts.length === 0 && !submitBody.trim())} onclick={submit}>{busy === 'submit' ? 'Submitting…' : 'Submit review'}</Button>
              </div>
            </div>
          </section>
          {/if}

          {#if panel === 'history'}
          <section class="hl-review-panel" aria-label="Posted comments">
            <div class="hl-row hl-review-subhead">
              <strong class="small">Posted from here</strong>{#if posted.length}<Chip variant="count">{posted.length}</Chip>{/if}
              <span class="grow"></span>
              {#if runningCheck}
                <Button size="sm" onclick={() => runningCheck.sessionId && openSession(runningCheck.sessionId)} title="Open the session of the running check"><Spinner size={11} />Checking…</Button>
              {:else if posted.length}
                <Button size="sm" icon="list-checks" busy={rowBusy === 'check'} disabled={rowBusy === 'check'} title="A read-only session reads the current code and marks each posted comment" onclick={() => check()}>Check if addressed</Button>
              {/if}
            </div>
            {#each posted as comment (comment.id)}
              {@const pstate = postedState(comment.id)}
              <div class="hl-review-item" class:hl-stale={pstate === 'invalidated'} data-posted={comment.id} data-fresh={pstate}>
                <div class="hl-row hl-review-wrap">
                  {#if comment.path}<input type="checkbox" aria-label="Select this comment for a re-review" checked={picked.includes(`posted:${comment.id}`)} onchange={() => togglePick(`posted:${comment.id}`)} />{/if}
                  <span class="small hl-review-loc">{comment.path || 'general'}{comment.line ? `:${comment.startLine && comment.startLine < comment.line ? `${comment.startLine}-` : ''}${comment.line}` : ''}</span>
                  {#if pstate !== 'current'}<Chip tone="warn" title={stateTitle(pstate)}>{stateLabel(pstate)}</Chip>{/if}
                  {#if comment.inReviewText}<Chip title="The line was outside the diff, so it went into the review text or a general comment">in review text</Chip>{/if}
                  <Chip tone={comment.addressed ? chipClass(comment.addressed.status) : ''} title={comment.addressed?.evidence ?? ''}>{verdictLabel(comment.addressed)}</Chip>
                  <span class="grow"></span>
                  {#if comment.url}<IconButton icon="external-link" size="sm" label="Open on GitHub" onclick={() => openExternal(comment.url!)} />{/if}
                </div>
                <div class="ws-faint small">{comment.body.slice(0, 220)}</div>
                {#if comment.addressed?.evidence && !comment.addressed.manual}<div class="ws-faint small">Evidence: {comment.addressed.evidence}</div>{/if}
                <div class="hl-row">
                  <span class="ws-faint small">{fmtTime(comment.postedAt)} · {short(comment.sha)}</span>
                  <span class="grow"></span>
                  <Select options={[{ value: '', label: 'Not checked' }, ...STATUSES.map((status) => ({ value: status.value, label: status.label }))]} value={comment.addressed?.status ?? ''} onchange={(next) => mark({ postedId: comment.id }, next)} disabled={rowBusy === `mark:${comment.id}`} ariaLabel="Addressed status" />
                </div>
              </div>
            {/each}
            {#if posted.length === 0}<p class="ws-faint small">Nothing posted from here yet.</p>{/if}
            {#if submissions.length}
              <div class="hl-row hl-review-subhead"><strong class="small">Submitted reviews</strong></div>
              {#each submissions as submission (submission.id)}
                <div class="hl-row hl-review-sub">
                  <span>{fmtTime(submission.at)} · {submission.event.toLowerCase().replace('_', ' ')} · {submission.count} comment(s)</span>
                  <span class="grow"></span>
                  {#if submission.url}<IconButton icon="external-link" size="sm" label="Open the review on GitHub" onclick={() => openExternal(submission.url!)} />{/if}
                </div>
              {/each}
            {/if}
          </section>
          <section class="hl-review-panel" aria-label="Run history">
            <div class="hl-row hl-review-subhead"><strong class="small">AI review runs</strong>{#if selected.runs.length}<Chip variant="count">{selected.runs.length}</Chip>{/if}</div>
            {#each selected.runs as run (run.id)}
              <div class="hl-review-run" class:on={run.id === shownRun?.id} data-run={run.id} data-state={run.state}>
                <button type="button" class="hl-review-run-head" onclick={() => { selectedRunId = run.id; showPanel('findings'); }} title="Show the findings of this run">
                  <span>{fmtTime(run.createdAt)} · {run.kind === 'complex' ? 'deep' : 'single'} · {short(run.headSha)}</span>
                  <Chip tone={chipClass(run.state)}>{#if ACTIVE.has(run.state)}<Spinner size={10} />{/if}{run.state}</Chip>
                </button>
                {#if run.state === 'done'}<div class="ws-faint small">{REVIEW_VERDICTS[run.verdict ?? ''] ?? 'No recommendation'} · {run.findings?.length ?? 0} finding(s)</div>{/if}
                {#if run.state === 'interrupted'}<div class="ws-faint small">The engine stopped while this run was going. Resume it, or discard it.</div>{/if}
                {#if run.error}<div class="ws-faint small">{run.error}</div>{/if}
                <div class="hl-row hl-review-wrap">
                  {#each run.slots ?? [] as slot (slot.slot)}
                    {#if slot.sessionId}
                      <Button size="sm" variant="ghost" icon="messages" onclick={() => openSession(slot.sessionId!)} title={`Open the ${slot.label} session (${slot.state}) and talk to it`}>{slot.label}</Button>
                    {/if}
                  {:else}
                    {#each run.sessionIds as sessionId (sessionId)}
                      <Button size="sm" variant="ghost" icon="messages" onclick={() => openSession(sessionId)} title="Open the review session and talk to it">Session</Button>
                    {/each}
                  {/each}
                  <span class="grow"></span>
                  {#if ACTIVE.has(run.state)}
                    <Button size="sm" icon="square" disabled={rowBusy === `stop:${run.id}`} onclick={() => act(`stop:${run.id}`, () => store.stopReview(selected!.id, run.id), 'Review stopped')}>Stop</Button>
                  {:else}
                    {#if run.state === 'interrupted'}
                      <Button size="sm" icon="play" disabled={!!activeRun || rowBusy === `resume:${run.id}`} onclick={() => act(`resume:${run.id}`, () => store.resumeReview(selected!.id, run.id), 'Review resumed')}>Resume</Button>
                    {/if}
                    <IconButton icon="trash" size="sm" label="Discard this run" disabled={rowBusy === `discard:${run.id}`} onclick={() => { if (window.confirm('Discard this run and its review files?')) void act(`discard:${run.id}`, () => store.discardReviewRun(selected!.id, run.id)); }} />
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
            {@const count = panelCount(tab.id)}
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
        <Card variant="empty">
          <h2>Review someone's pull request</h2>
          <p>Add a pull request by link, by browsing repositories or by Jira issue. Then read the diff, see what others commented, run an AI review and submit your own review. The AI reviewer is a session you can open and talk to; it cannot change the repository, push or post. Nothing is published without your confirmation.</p>
        </Card>
      </div>
    {/if}
  </div>
</div>

<style>
  .hl-review-dialog { width: min(620px, calc(100vw - 40px)); max-height: calc(100vh - 60px); box-sizing: border-box; overflow: auto; color: var(--text); background: var(--bg); border: 1px solid var(--border-strong); padding: 20px; }
  .hl-review-dialog::backdrop { background: color-mix(in srgb, var(--black) 60%, transparent); }
  .hl-review-dialog form { display: grid; gap: 14px; }
  .hl-review-dialog h2 { font-size: 17px; text-transform: none; }
  .hl-review-modes, .hl-review-options { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 10px; }
  .hl-review-modes label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px; padding: 12px; border: 1px solid var(--border); cursor: pointer; }
  .hl-review-modes label.hl-review-mode-affected { grid-column: 1 / -1; }
  .hl-review-modes label.on { border-color: var(--accent); }
  .hl-review-modes span { grid-column: 2; color: var(--muted); font-size: 12px; line-height: 1.5; }
  .hl-review-options > * { min-width: 0; }
    .hl-review-approved { color: var(--ok); }
  /* Header: the PR in one line, its state in a second, then the four steps of a review. */
  /* Jira PBI groups of the review list: a quiet heading per key, then that key's cards as before. */
  .hl-jira-group { display: grid; gap: 6px; min-width: 0; }
  .hl-jira-head { display: flex; align-items: center; min-width: 0; }
  .hl-jira-key { display: inline-flex; align-items: center; gap: 4px; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--muted); font-family: var(--mono); font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
  .hl-jira-link { cursor: pointer; }
  .hl-jira-link:hover { color: var(--text); }
  .hl-review-head { display: grid; gap: 6px; min-width: 0; }
  .hl-review-titlebar { gap: 8px; min-width: 0; color: var(--muted); }
  .hl-review-name { font-size: 14px; color: var(--text); white-space: nowrap; }
  .hl-review-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: 13px; }
  .hl-review-overview { display: grid; gap: 6px; min-width: 0; }
  .hl-review-meta { flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--muted); min-width: 0; }
  .hl-review-meta > span { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
  .hl-review-branch { overflow-wrap: anywhere; min-width: 0; font-family: var(--mono); font-size: 11.5px; }
  .hl-review-approved { color: var(--ok); }
  .hl-review-bad { color: var(--error); }
  .hl-review-warn { color: var(--warn); }
  .hl-review-details { display: grid; gap: 4px; padding: 6px 8px; border: 1px solid var(--border); max-height: 220px; overflow: auto; min-width: 0; }
  .hl-review-people { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--muted); }
  .hl-review-people span { overflow-wrap: anywhere; }
  .hl-review-check { gap: 6px; font-size: 12px; }
  .hl-review-check-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-review-steps { display: flex; flex-wrap: wrap; gap: 4px; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); padding: 4px 0; }
  .hl-review-steps li { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .hl-review-steps li + li::before { content: '›'; color: var(--faint); margin: 0 2px; }
  .hl-step-n { display: inline-grid; place-items: center; width: 16px; height: 16px; border: 1px solid var(--border-strong, var(--border)); border-radius: 50%; font: 10px var(--mono); color: var(--muted); }
  .hl-step-name { color: var(--text); }
  .hl-step-sum { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-size: 11.5px; }
  .hl-plus { color: var(--ok); }
  .hl-minus { color: var(--error); }
  .hl-review-hint { display: flex; align-items: center; gap: 5px; margin: 0; }
  /* The diff: line numbers, a +/− gutter and the code, coloured like the Files tab. */
  .hl-review-diff .hl-diff-add, .hl-review-diff .hl-diff-del, .hl-review-hunk .hl-diff-add, .hl-review-hunk .hl-diff-del { color: var(--text); }
  .hl-diff-sign { flex: none; width: 2ch; text-align: center; color: var(--faint); user-select: none; }
  .hl-diff-add .hl-diff-sign { color: var(--ok); }
  .hl-diff-del .hl-diff-sign { color: var(--error); }
  .hl-review-hunk { max-height: 180px; font-size: 11px; }
  .hl-review-hunk .hl-diff-line { display: flex; width: max-content; min-width: 100%; padding: 0 6px 0 0; }
  /* Side panels. */
  .hl-review-panel { display: grid; gap: 6px; min-width: 0; align-content: start; }
  .hl-review-panel + .hl-review-panel { margin-top: 10px; }
  .hl-review-subhead { gap: 6px; padding-bottom: 2px; border-bottom: 1px solid var(--border); }
  .hl-review-item { display: grid; gap: 5px; padding: 6px 0; border-bottom: 1px solid var(--border); min-width: 0; overflow-wrap: anywhere; }
  .hl-review-item.on { padding: 6px; margin: 0 -6px; background: color-mix(in srgb, var(--accent) 5%, transparent); }
  .hl-review-item :global(.hl-md) { min-width: 0; }
  .hl-review-item-head { all: unset; cursor: pointer; display: grid; gap: 2px; min-width: 0; }
  .hl-review-item-head:focus-visible { outline: 1px solid var(--accent); }
  .hl-review-item-head:hover .hl-inline-peek { color: var(--text); }
  .hl-review-loc { font-family: var(--mono); font-size: 11.5px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-review-pickall { display: inline-flex; align-items: center; gap: 5px; color: var(--muted); cursor: pointer; }
  .hl-review-general { margin-top: 6px; }
  .hl-review-submit { display: grid; gap: 6px; padding-top: 8px; border-top: 1px solid var(--border-strong, var(--border)); position: sticky; bottom: 0; background: var(--bg); }
  .hl-view > :global(.hl-split-div) { display: block; }
  .hl-review-main { grid-column: 3; container-type: inline-size; min-width: 0; overflow-x: hidden; }
  .hl-review-main h2 { overflow-wrap: anywhere; }
  .hl-review-work { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) 56px; min-height: 0; overflow: hidden; }
  .hl-review-work.drawer { grid-template-columns: minmax(0, 1fr) 1px minmax(0, var(--drawer)) 56px; }
  .hl-review-work > :global(.hl-split-div) { display: block; }
  .hl-review-work > div { min-width: 0; }
  .hl-review-work > .hl-scroll { overflow-x: hidden; }
  .hl-review-code { display: grid; grid-auto-rows: max-content; align-content: start; gap: 6px; min-height: 0; padding-right: 8px; }
  .hl-review-code > :first-child { position: sticky; top: 0; z-index: 2; background: var(--bg); }
  .hl-review-filebar { flex-wrap: wrap; row-gap: 4px; }
  .hl-review-filebar :global(.hl-select) { flex: 1 1 220px; min-width: 0; }
  .hl-review-diff { max-height: none; min-height: 0; overflow: auto; }
  .hl-review-diff .hl-diff-line { display: flex; width: max-content; min-width: 100%; padding: 0; white-space: pre; }
  .hl-diff-num { flex: none; width: 5ch; padding: 0 6px 0 0; text-align: right; color: var(--muted); opacity: 0.7; user-select: none; background: none; border: 0; font: inherit; }
  button.hl-diff-num { cursor: pointer; }
  button.hl-diff-num:hover { color: var(--accent); opacity: 1; }
  .hl-diff-text { padding-left: 6px; }
  .hl-diff-marked { box-shadow: inset 3px 0 0 var(--warn); }
  .hl-review-drawer { display: grid; align-content: start; gap: 8px; min-height: 0; padding: 0 8px; overflow-y: auto; }
  .hl-review-drawer[hidden] { display: none; }
  .hl-review-drawer-head { position: sticky; top: 0; z-index: 2; gap: 6px; background: var(--bg); padding: 4px 0 6px; border-bottom: 1px solid var(--border); }
  .hl-review-strip { display: flex; flex-direction: column; gap: 2px; border-left: 1px solid var(--border); padding: 2px 0; }
  .hl-review-strip button { position: relative; display: grid; justify-items: center; gap: 3px; padding: 9px 2px; background: none; border: 0; border-left: 2px solid transparent; color: var(--muted); font-size: 10px; cursor: pointer; }
  .hl-review-strip button:hover { color: var(--text); }
  .hl-review-strip button.on { color: var(--accent); border-left-color: var(--accent); }
  .hl-review-strip-count { position: absolute; top: 3px; right: 5px; min-width: 14px; padding: 0 3px; border-radius: 7px; background: var(--border-strong); color: var(--text); font-size: 9px; line-height: 14px; }
  .hl-review-work :global(pre:not(.hl-code)) { white-space: pre-wrap; overflow-wrap: anywhere; overflow-x: hidden; }
  .hl-review-work :global(table) { display: block; max-width: 100%; overflow-x: hidden; table-layout: fixed; }
  .hl-review-work :global(td), .hl-review-work :global(th) { white-space: normal; overflow-wrap: anywhere; }
  .hl-review-compose { display: grid; gap: 6px; border-top: 1px solid var(--border); padding-top: 8px; }
  .hl-review-work :global(textarea) { width: 100%; box-sizing: border-box; resize: vertical; }
  @container (max-width: 760px) {
    /* Too narrow for side by side: the panel floats over the diff instead of squeezing it. */
    .hl-review-work.drawer { grid-template-columns: minmax(0, 1fr) 56px; }
    .hl-review-work.drawer > :global(.hl-split-div) { display: none; }
    .hl-review-drawer { position: absolute; top: 0; bottom: 0; right: 56px; width: min(var(--drawer), calc(100% - 96px)); z-index: 3; background: var(--bg); border-left: 1px solid var(--border-strong, var(--border)); box-shadow: -8px 0 16px color-mix(in srgb, var(--black) 35%, transparent); }
  }
  .hl-review-loading { display: inline-flex; align-items: center; gap: 7px; }
  .hl-review-run { display: grid; gap: 4px; padding: 6px 0; border-top: 1px solid var(--border); }
  .hl-review-run:first-of-type { border-top: 0; }
  .hl-review-run-head { display: flex; justify-content: space-between; align-items: center; gap: 6px; background: none; border: 0; padding: 0; cursor: pointer; font: 11px var(--mono); color: var(--muted); text-align: left; }
  .hl-review-run.on .hl-review-run-head { color: var(--text, inherit); }
  .hl-review-reply { padding-left: 10px; }
  .hl-review-sub { font: 11px var(--mono); color: var(--muted); }
  .hl-review-wrap { flex-wrap: wrap; row-gap: 4px; }
  .hl-fresh { flex-wrap: wrap; row-gap: 4px; }
  :global(button.hl-review-recheck) { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 50%, var(--border-strong)); background: color-mix(in srgb, var(--warn) 8%, var(--surface-panel)); }
  :global(button.hl-review-recheck:hover:not(:disabled)) { color: var(--warn); border-color: var(--warn); background: color-mix(in srgb, var(--warn) 15%, var(--surface-panel)); }
  :global(button.hl-review-recheck .hl-ico) { opacity: 1; }
  .hl-pick-bar { flex-wrap: wrap; row-gap: 4px; }
  .hl-stale { border-left: 2px solid var(--warn); padding-left: 7px; }
  .hl-post:not(:disabled) { color: var(--accent); }
  .hl-codeblock { border: 1px solid var(--border); border-radius: 6px; overflow: hidden; margin: 4px 0; }
  .hl-codehead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 3px 8px; font: 11px var(--mono); color: var(--muted); background: rgba(127, 127, 127, 0.08); }
  .hl-codehead > span:first-child { min-width: 0; overflow-wrap: anywhere; }
  .hl-code { display: block; max-width: 100%; margin: 0; padding: 4px 0; overflow-x: auto; overflow-y: hidden; font: 12px/1.5 var(--mono); white-space: pre; }
  .hl-cl { display: inline; padding: 0 8px 0 0; }
  .hl-cl-add { background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--diff-add-text); }
  .hl-cl-del { background: rgba(190, 80, 70, 0.16); color: #e0a8a0; }
  .hl-ln { display: inline-block; min-width: 3.2ch; padding: 0 6px; text-align: right; color: var(--muted); opacity: 0.7; user-select: none; }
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
.hl-inline-off { margin: 10px 0; display: grid; gap: 4px; }
.hl-inline-off .hl-inline { margin-left: 8px; }
.hl-review-index { display: flex; gap: 6px; align-items: flex-start; padding: 4px 2px; border-bottom: 1px solid var(--border); }
.hl-review-index-link { all: unset; cursor: pointer; display: grid; gap: 2px; min-width: 0; flex: 1; }
.hl-review-index-link:hover .hl-inline-peek, .hl-review-index-link:focus-visible .hl-inline-peek { text-decoration: underline; }
</style>
