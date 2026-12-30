<script lang="ts">
import { keyHint } from '../platform';
import { confirmAction } from '../ui/confirm.svelte';
import Input from '../ui/Input.svelte';
import Textarea from '../ui/Textarea.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import Chip from '../ui/Chip.svelte';
import Menu from '../ui/Menu.svelte';
import Card from '../ui/Card.svelte';
import { ApiError } from '../api';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import Popover from '../ui/Popover.svelte';
import Switch from '../ui/Switch.svelte';
import { tick, untrack, type Snippet } from 'svelte';
import type { ConfigChange, PullRequest, Question, SessionSummary, TimelineItem } from '@howlness/protocol';
import { inlineQuotes, messageQuote, plainPrompt, QUOTE_LIMIT, stripLeakedToolCalls, type MessageQuote, type Quote, type SentQuote } from '@howlness/protocol';
import QuoteSelectionBar from './QuoteSelectionBar.svelte';
import { quoteLabel } from '../fileQuote';
import { api } from '../api';
import { branchPrLink, sessionPrPath } from '../branchPr';
import { fmtClock, fmtTokens, fmtUsd, shortModel, totalUsd } from '../format';
import { replyTail } from '../replyTime';
import { reviewJiraLinks } from '../reviewJira';
import { openExternal } from '../shell';
import CostHintLine from './costs/CostHintLine.svelte';
import SuggestedPrompts from '../openspec/SuggestedPrompts.svelte';
import { toChapters, type Chapter } from '../chapters';
import { planBeforeUsers } from '../planState';
import { groupTimeline } from '../processGroups';
import { endDistance, followAfterScroll, isHistoryPress, shouldRepin, showJumpToLatest } from '../chatScroll';
import { followsSession, rememberFollow, rememberPlace, savedPlace } from '../followState.svelte';
import { FIRST_ROWS, hiddenRows, MORE_ROWS, type DrawnRows } from '../threadWindow';
import { resetChatFolds, runFolds } from '../foldState.svelte';
import { clearedAt as readClearedAt, setClearedAt } from '../clearedView.svelte';
import { messageDraft } from '../drafts.svelte';
import { chatStore } from '../store.svelte';
const store = chatStore();
import { openQuote, quoteIcon } from '../openQuote';
import { GOTO_ITEM_EVENT, matchQuote, normalizeQuoteText, type QuoteCandidate } from '../quoteJump';
import { switchTargetOf } from '../handoff';
import { blockingWaitText, leadBackOf, leadClearNote, leadRole, leadTitle, parentOf, recoveryLabel, workerTitle, type LeadRole } from '../orchestration';
import { hookReturnTarget, isHookSession } from '../railSessions';
import { visibleBack } from '../sessionBack';
import { dropPosition, movedInQueue, type QueueDrop } from '../queueOrder';
import { buildRelated, LIVE_TURN, linksUnderReply, type RelatedRef } from '../related';
import { buildTurnRefs } from '../turnRefs';
import { liveActivity, thoughtLine } from '../liveActivity';
import ApprovalCard from './ApprovalCard.svelte';
import AskCard from './AskCard.svelte';
import SecretCard from './SecretCard.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import BackendSwitchDialog from './BackendSwitchDialog.svelte';
import ClearSessionDialog from './ClearSessionDialog.svelte';
import Composer from './Composer.svelte';
import StageDraftMarker from './StageDraftMarker.svelte';
import PromptText from './PromptText.svelte';
import Icon from './Icon.svelte';
import LaunchedSessions from './LaunchedSessions.svelte';
import SubagentSessions from './SubagentSessions.svelte';
import { liveSubagents, subagentRows } from '../subagentGroup';
import Markdown from './Markdown.svelte';
import { inInternalTurn, internalTurnActivity, withoutInternalTurns } from '../internalTurns';
import { groupNotifications, inNotificationTurn, isNotification, isQuietReply, type NotificationGroup } from '../notifications';
import MessageDetails from './MessageDetails.svelte';
import MessageFrom from './MessageFrom.svelte';
import SessionTalk from './SessionTalk.svelte';
import AutoMessage from './AutoMessage.svelte';
import { parseRefusedTurn } from '../refusal';
import { talkAnswers, talkOut } from '../sessionTalk';
import ModelSwitchDialog from './ModelSwitchDialog.svelte';
import RewindDialog from './RewindDialog.svelte';
import Pickers from './Pickers.svelte';
import NextSteps from './NextSteps.svelte';
import PlanPanel from './PlanPanel.svelte';
import PlanChip from './PlanChip.svelte';
import RelatedSessions from './RelatedSessions.svelte';
import PromptRail from './PromptRail.svelte';
import Spinner from './Spinner.svelte';
import EngineLoading from './EngineLoading.svelte';
import UsageChip from './UsageChip.svelte';
import { showsContinue, showsResume } from '../interruptedTurn';
import ApproachRunCard from './ApproachRunCard.svelte';
import CheckRunCard from './CheckRunCard.svelte';
import HookRow from './HookRow.svelte';
import Thinking from './Thinking.svelte';
import ChapterView from './Chapter.svelte';
import DecisionNote from './DecisionNote.svelte';
import LiveStrip from './LiveStrip.svelte';
import ToolCard from './ToolCard.svelte';
import RichMessage from './rich/RichMessage.svelte';
import RichRefs from './rich/RichRefs.svelte';
import { foldCancelled } from '../messageActions';
import FindBar from './FindBar.svelte';
import { findMatches, stepIndex } from '../sessionFind';
import { clearHighlights, openAncestors, paintHighlights, scanRanges } from '../findDom';
import { stripSubjectOwners } from '../openspec/repoGroups';
import { railRepos } from '../openspec/railRepos.svelte';
import { sessionRefName } from '../openspec/sessionRef';

let {
  draft = false,
  head,
  workspaceBranch = null,
  firstStart = false,
}: {
  draft?: boolean;
  head?: Snippet<[SessionSummary]>;
  /** The branch the workspace header already names: a session on it does not repeat it. */
  workspaceBranch?: string | null;
  /** Nobody worked in this workspace yet: the empty chat asks the one question that starts it (openspec/firstStart.ts). */
  firstStart?: boolean;
} = $props();

let scroller = $state<HTMLDivElement | undefined>();
let chatRoot = $state<HTMLDivElement | undefined>();
let follow = $state(true);
let menu = $state(false);
/** The "Clear…" dialog of the session menu. */
let clearOpen = $state(false);
/** The "Switch this session to …" dialog of the session menu. */
let switchOpen = $state(false);
let renaming = $state(false);
let renameText = $state('');
let quotePos = $state<{ x: number; y: number } | null>(null);
let pendingQuote = $state<Quote | null>(null);
let composerBox = $state<ReturnType<typeof Composer> | undefined>();
/** A header action (archive, delete) that is waiting on the engine. */
let actionBusy = $state<'archive' | 'delete' | null>(null);
let retrying = $state(false);
/** Messages from other sessions show folded; the ids the user opened. */
let openedMsgs = $state<Record<string, boolean>>({});
/** Setting traces the reader opened to see every change of one call. */
let configOpen = $state<Set<string>>(new Set());
const toggleConfig = (id: string) => {
  configOpen = configOpen.has(id) ? new Set([...configOpen].filter((item) => item !== id)) : new Set([...configOpen, id]);
  layoutTick += 1;
};
const toggleMsg = (id: string) => { openedMsgs = { ...openedMsgs, [id]: !openedMsgs[id] }; layoutTick += 1; };
/** The one reply whose "what this ran with" panel is open (both of its action rows open the same one). */
let detailsId = $state<string | null>(null);
/** Rewritten answers showing what the agent wrote instead (an agentic hook rewrote them). */
let originalsOpen = $state<Record<string, boolean>>({});
/** Which action row opened it: the panel hangs off that side, so it stays beside the button that was pressed. */
let detailsFrom = $state<'top' | 'bottom'>('top');
const preview = (text: string) => text.replace(/\s+/g, ' ').trim();

function measureReply(node: HTMLElement, id: string) {
  const measure = () => {
    const long = node.offsetHeight > 160;
    node.classList.toggle('hl-long-reply', long);
    if (!long && detailsId === id && detailsFrom === 'top') detailsFrom = 'bottom';
  };
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  measure();
  return { destroy: () => observer.disconnect() };
}

/** The queued message being edited inline, and the one the engine is acting on. */
let editingId = $state<string | null>(null);
let editingText = $state('');
let queueBusy = $state<string | null>(null);

const session = $derived(store.activeSession);
/** The folder this session's tools ran in: its worktree when it has one. Rows drop it; a group says it once. */
const toolRoot = $derived(session?.cwd ?? '');
const scope = $derived(store.activeScope);
const running = $derived(session?.state === 'running');
/** A failure being handled: the engine retrying a temporary error, or a lead told of it or recovering it. */
const recovery = $derived(session ? recoveryLabel(session, store.app?.sessions ?? []) : null);
/** A turn the engine lost (a restart or crash mid-turn) offers Resume; a stop the user or the app asked for never does (`showsResume`). */
const resumable = $derived(showsResume(session, store.timeline.at(-1)));
/** The user pressed Stop and wrote nothing since: Continue goes on with the same task, as typing "continue" does. */
const continuable = $derived(showsContinue(session, store.timeline.at(-1)));
const streaming = $derived(store.streaming);

// "Clear visually" (the legacy tool's Clear): the chat hides everything up to the moment of the click and the session's history
// stays untouched. Kept per session in this browser; a question or approval that still waits is never hidden.
const clearedAt = $derived(readClearedAt(session?.id));
/** Automatic notifications folded into "Received N notifications" heads (see notifications.ts). */
const notified = $derived(groupNotifications(store.timeline, running));
/** The thread without howlness's own steering and the turns it started (see internalTurns.ts). */
const conversation = $derived(withoutInternalTurns(notified.items));
const hiddenTurn = $derived(inInternalTurn(store.timeline));
const notificationTurn = $derived(inNotificationTurn(store.timeline));
/** The running turn answers an internal message or a notification: its live reply and steps are not shown either. */
const internalTurn = $derived(hiddenTurn || notificationTurn);
/** An internal turn does not make the preceding visible turn live again. */
const visibleTurnRunning = $derived(!hiddenTurn && (running || session?.state === 'needs'));

const folded = $derived.by(() => {
  const cutoff = clearedAt;
  const timeline = cutoff
    ? conversation.filter((item) => item.at > cutoff
      || (item.kind === 'question' && !item.question.answeredAt)
      || (item.kind === 'secret' && !item.request.answeredAt)
      || (item.kind === 'approval' && !item.approval.decision))
    : conversation;
  return foldCancelled(timeline);
});
const visibleTimeline = $derived(folded.items);
/**
 * The questions the agent is waiting on, as one call: a batch is drawn below the live strip as a wizard,
 * where the reader is looking, instead of one card per question deep in the thread. A lone question is
 * the same list of one, so the single-question card is unchanged.
 */
const pendingAsk = $derived.by(() => {
  for (let index = visibleTimeline.length - 1; index >= 0; index -= 1) {
    const item = visibleTimeline[index];
    if (item.kind !== 'question' || item.question.answeredAt || item.question.dismissedAt) continue;
    const key = item.question.batchId ?? item.id;
    return visibleTimeline
      .filter((other): other is Extract<TimelineItem, { kind: 'question' }> => other.kind === 'question' && (other.question.batchId ?? other.id) === key)
      .map((other) => other.question)
      .sort((left, right) => (left.batchIndex ?? 1) - (right.batchIndex ?? 1));
  }
  return null;
});
const pendingAskIds = $derived(new Set((pendingAsk ?? []).map((question) => question.id)));
/** The secret request the agent is waiting on, drawn above the composer like a question. */
const pendingSecret = $derived.by(() => {
  for (let index = visibleTimeline.length - 1; index >= 0; index -= 1) {
    const item = visibleTimeline[index];
    if (item.kind === 'secret' && !item.request.answeredAt && !item.request.dismissedAt) return item.request;
  }
  return null;
});
/**
 * The thread draws one card per ask_user call: `askFor` gives an item's questions (its whole batch),
 * and `askSkip` holds the later items of a batch, which that same card already shows.
 */
const askCards = $derived.by(() => {
  const askFor = new Map<string, Question[]>();
  const askSkip = new Set<string>();
  const groups = new Map<string, { firstId: string; questions: Question[] }>();
  for (const item of visibleTimeline) {
    if (item.kind !== 'question') continue;
    const key = item.question.batchId ?? item.id;
    const group = groups.get(key);
    if (group) {
      group.questions.push(item.question);
      askSkip.add(item.id);
    } else {
      groups.set(key, { firstId: item.id, questions: [item.question] });
    }
  }
  for (const group of groups.values()) {
    group.questions.sort((left, right) => (left.batchIndex ?? 1) - (right.batchIndex ?? 1));
    askFor.set(group.firstId, group.questions);
  }
  return { askFor, askSkip };
});
const askFor = (itemId: string): Question[] => askCards.askFor.get(itemId) ?? [];
/** The cancelled record behind a prompt the user stopped (its id), shown on the prompt itself. */
const cancelledFor = (promptId: string) => folded.byPrompt.get(promptId);

// The work between a prompt and its answer, as titled chapters. A chapter opens and folds only by its own head.
// The plan is read from the whole timeline: the turns the thread folds away may have ticked it off.
const plans = $derived(planBeforeUsers(store.timeline));
const entries = $derived(toChapters(groupTimeline(visibleTimeline, visibleTurnRunning, true), toolRoot, plans));
let drawn = $state.raw<DrawnRows>({ sessionId: null, count: FIRST_ROWS });
/** Rows at the top of the thread still to be drawn: a long one is drawn from its end (see `threadWindow`). */
const undrawn = $derived(hiddenRows(entries.length, store.sessionId, drawn));
const drawnEntries = $derived(undrawn ? entries.slice(undrawn) : entries);

/** Draws more rows above the ones on screen, which stay where they are. */
async function drawRows(more: number): Promise<void> {
  if (!undrawn) return;
  const row = scroller?.querySelector<HTMLElement>('.hl-thread > *');
  const before = row?.getBoundingClientRect().top ?? 0;
  drawn = { sessionId: store.sessionId, count: entries.length - undrawn + more };
  await tick();
  if (!scroller || !row?.isConnected) return;
  const moved = row.getBoundingClientRect().top - before;
  if (!moved) return;
  scroller.scrollTop += moved;
  lastTop = scroller.scrollTop;
}
/** Draws the whole thread: anything that looks a row up in the page (find, a jump) needs all of them there. */
const drawAll = (): Promise<void> => drawRows(Infinity);

$effect(() => {
  if (!undrawn) {
    // Whole once is whole for good: rows that arrive later never push the first ones out.
    if (entries.length && (drawn.sessionId !== store.sessionId || drawn.count !== Infinity)) drawn = { sessionId: store.sessionId, count: Infinity };
    return;
  }
  const idle = requestIdleCallback(() => void drawRows(MORE_ROWS), { timeout: 400 });
  return () => cancelIdleCallback(idle);
});

/** What other sessions answered to the messages this one sent. */
const answers = $derived(talkAnswers(store.timeline));
/** Related sessions and next steps come with the turn's final response: nothing of a turn that still works is drawn. */
const turnOpen = $derived(running || session?.state === 'needs');
const relatedAfter = $derived(session ? buildRelated(store.timeline, session, store.app?.sessions ?? [], turnOpen) : new Map());
/** A turn that ended without a reply: only the related sessions its own messages do not show already. */
const relatedLive = $derived.by(() => {
  const shown = new Set(entries.flatMap((entry) => (entry.kind === 'talk' ? [talkOut(entry.item).to] : [])));
  return ((relatedAfter.get(LIVE_TURN) ?? []) as RelatedRef[]).filter((ref) => !shown.has(ref.id));
});
const refsAfter = $derived(session ? buildTurnRefs(store.timeline, visibleTurnRunning) : new Map());
const liveRefs = $derived(refsAfter.get(LIVE_TURN) ?? []);
/** Where the last turn's hoisted Next steps begin: the live References card stays above them. */
const trailingNextStart = $derived.by(() => {
  let start = entries.length;
  while (start > 0) {
    const entry = entries[start - 1];
    if (entry?.kind === 'item' && entry.item.kind === 'next') start -= 1;
    else break;
  }
  return start;
});
/** `links` rows the turn's final reply already covers with its own related card. */
const coveredLinks = $derived(linksUnderReply(store.timeline, turnOpen));
$effect(() => {
  void store.sessionId;
  resetChatFolds();
  // Follow is per session: a thread comes back the way the reader left it, and a new one follows. Untracked, so
  // remembering a flag does not re-run this and reset every fold.
  follow = untrack(() => followsSession(store.sessionId));
});

/** Whether a chapter shows all its steps: the reader's click, or a step they opened in it while it ran closed. */
const isOpen = (chapter: Chapter): boolean => runFolds.isOpen(chapter.id, !chapter.active && runFolds.has(`${chapter.id}:step`));

/** What the agent is doing this moment, shown under the thread in every mode; ticks once a second for the elapsed time. */
let now = $state(Date.now());
$effect(() => {
  if (!running) return;
  now = Date.now();
  const timer = setInterval(() => { now = Date.now(); }, 1000);
  return () => clearInterval(timer);
});

/**
 * The streaming bubble is re-rendered at most every 80ms, not on every token:
 * each render parses the whole answer (markdown, syntax highlighting and a full
 * `innerHTML` replacement), which is quadratic in the length of the reply. At 12
 * renders a second a reader cannot tell the difference, and a long answer stops
 * pinning a core for the whole stream.
 */
const STREAM_RENDER_MS = 80;
let rendered = $state({ text: '', thinking: '' });
let renderTimer: ReturnType<typeof setTimeout> | null = null;

$effect(() => {
  const text = streaming.text;
  const thinking = streaming.thinking;
  if (!text && !thinking) {
    rendered = { text: '', thinking: '' };
    return;
  }
  if (renderTimer) return;
  renderTimer = setTimeout(() => {
    renderTimer = null;
    rendered = { text: store.streaming.text, thinking: store.streaming.thinking };
  }, STREAM_RENDER_MS);
});

$effect(() => () => {
  if (renderTimer) clearTimeout(renderTimer);
});

const liveText = $derived(internalTurn ? '' : rendered.text);
const live = $derived(internalTurn ? null : liveActivity(store.timeline, { running, replying: !!liveText, thinking: !!rendered.thinking }));
/** A turn held by a wait on another session (wait_for_session): the strip says what it waits for, not "Using wait_for_session". */
const heldLine = $derived(session ? blockingWaitText(session, false) : '');
/** A hidden turn running (howlness's own plan check): the thread shows none of it, so the strip says why the session still works. */
const hiddenActivity = $derived(running && hiddenTurn ? internalTurnActivity(store.timeline) : null);
/**
 * The strip repeats no step: those are in the running chapter. Its line always stays while the turn runs, with how long
 * the turn has taken, so a stalled session is told from a working one wherever the reader has scrolled.
 */
const strip = $derived.by(() => {
  if (running && notificationTurn) return { thought: '', label: 'Processing notification' };
  if (hiddenActivity) return { thought: '', label: heldLine || hiddenActivity.label };
  if (!live) return null;
  return { thought: thoughtLine(rendered.thinking), label: heldLine || live };
});
const turnStart = $derived(running ? store.timeline.findLast((item) => item.kind === 'user')?.at ?? null : null);
const liveSince = $derived(hiddenActivity?.since ?? turnStart);
/** No clock on a quiet notification turn: it is not work the user asked for. */
const liveMs = $derived(liveSince && !notificationTurn ? Math.max(0, now - Date.parse(liveSince)) : null);

/** The frame that will pin the thread, if one is pending: several updates in one frame share it. */
let pinFrame = 0;

/**
 * The reader is scrolling the thread (wheel, keys, touch, scrollbar drag): the pin waits for their hand to leave,
 * so a short upward nudge is held for the gesture and then settles back at the end instead of fighting the scroll.
 * Only the reader's own gesture can stop following (see `followAfterScroll`).
 */
let readerGesture = false;
/** The pointer is down on the scrollbar (or the empty track), which drives the scroll until it is released. */
let scrollbarDrag = false;
let gestureTimer: ReturnType<typeof setTimeout> | null = null;
/** Upward travel (px) accumulated in the current reader gesture while following. */
let upTravel = 0;
const READER_GESTURE_MS = 200;
const READER_SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

function noteReaderScroll() {
  readerGesture = true;
  if (gestureTimer) clearTimeout(gestureTimer);
  gestureTimer = setTimeout(() => {
    gestureTimer = null;
    // A held scrollbar keeps driving the scroll until the pointer is released.
    if (scrollbarDrag) return;
    endReaderScroll();
  }, READER_GESTURE_MS);
}

/** The hand left the thread: a short upward nudge is below the threshold, so a following view settles back at the end. */
function endReaderScroll() {
  readerGesture = false;
  upTravel = 0;
  if (follow) requestAnimationFrame(() => pinThread());
}

/** How far the view is from the end of the thread (0 at the bottom): what the "Latest" control reads. */
let distanceFromEnd = $state(0);

/**
 * The one place the view scrolls itself: it pins the thread to its end while the reader follows it (not while they
 * hold a selection in it), then records how far from the end it is. Every way the end can move, new output, a
 * refresh, a resize of the box or of the thread, ends here, so following and the position never disagree.
 */
function pinThread() {
  const box = scroller;
  if (!box) return;
  if (shouldRepin(follow, selectionInThread || readerGesture, endDistance(box))) {
    box.scrollTop = box.scrollHeight;
    // Our own scroll lands where we put it: without this the next scroll event compares against a stale `lastTop` and
    // one that clamps (a thread that folded above the view) reads as the reader scrolling up.
    lastTop = box.scrollTop;
    upTravel = 0;
  }
  distanceFromEnd = endDistance(box);
}

$effect(() => {
  // keep the thread pinned to the bottom while following it
  if (follow && scroller) {
    void store.timeline.length;
    // A refreshed payload replaces the whole list: pin again after it, so a replace never leaves the reader behind.
    void store.chat;
    void liveText.length;
    void store.questions.length;
    void store.approvals.length;
    // One pin per frame, not one per update: `scrollHeight` forces a layout of the whole thread, and a streaming line
    // can update several times before the browser paints (the live text, the tool line, the metrics), which measured
    // as repeated layouts on a long thread while several sessions ran.
    if (pinFrame) return;
    pinFrame = requestAnimationFrame(() => {
      pinFrame = 0;
      pinThread();
    });
  }
});

$effect(() => {
  // The thread's own output is not the only thing that moves the bottom: the live strip and the queue appear and go
  // above the composer, and a resize does the same. Pin again whenever the visible height changes, while following.
  const box = scroller;
  if (!box) return;
  const observer = new ResizeObserver(() => {
    // the width changed: the prompts moved, so the rail has to measure them again
    resized += 1;
    pinThread();
  });
  observer.observe(box);
  return () => observer.disconnect();
});

/**
 * Text is selected inside the thread: moving the view would drop the selection the reader is working on. Kept as a
 * flag the browser's own `selectionchange` keeps, because reading the selection (`window.getSelection()`) forces
 * layout: asking it on every streamed line and every resize of the thread stalled a long thread for hundreds of
 * milliseconds per update.
 */
let selectionInThread = false;

$effect(() => {
  const box = scroller;
  if (!box) return;
  const update = () => {
    const selection = window.getSelection();
    const holding = !!selection && !selection.isCollapsed && selection.rangeCount > 0 && box.contains(selection.anchorNode);
    const released = selectionInThread && !holding;
    selectionInThread = holding;
    // The selection was the only thing holding the pin back (see `shouldRepin`). Nothing else re-runs it — the effects
    // that do watch content and size — so a reader who clicks away would sit behind the end with "Latest" up until the
    // next streamed line, and on a finished turn forever.
    if (released) requestAnimationFrame(() => pinThread());
  };
  update();
  document.addEventListener('selectionchange', update);
  return () => document.removeEventListener('selectionchange', update);
});

/** The reader took over (scroll up, click, select, expand): stop following until they return to the bottom. */
function pauseFollow() {
  setFollow(false);
}

/** Changes whether this thread follows, and remembers it for when the reader comes back to the session. */
function setFollow(next: boolean) {
  if (follow === next) return;
  follow = next;
  upTravel = 0;
  rememberFollow(store.sessionId, next);
}

$effect(() => {
  // A new session is an invitation to type: the + that opened it puts the caret in the composer.
  if (!draft) return;
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('.ws-composer [data-prompt-editor]')?.focus();
  });
});

$effect(() => {
  // A prompt handed over by another tab ("Edit prompt first" in Source control) lands here to be edited and sent.
  const pending = store.composerPrefill;
  if (!pending || pending.sessionId !== (draft ? null : store.sessionId)) return;
  store.composerPrefill = null;
  messageDraft(draft ? null : store.sessionId, store.scopeId).text = pending.text;
  requestAnimationFrame(() => document.querySelector<HTMLElement>('.ws-composer [data-prompt-editor]')?.focus());
});

$effect(() => {
  // Growing or shrinking content (a streamed line, a block folding, the live strip or the next steps appearing) moves
  // the end without a scroll event, so the distance is read again whenever the window or the thread changes size.
  const box = scroller;
  if (!box) return;
  void visibleTimeline.length;
  void liveText.length;
  void draft;
  void store.sessionId;
  void follow;
  const observer = new ResizeObserver(pinThread);
  observer.observe(box);
  box.querySelectorAll('.hl-thread').forEach((node) => observer.observe(node));
  // twice: the second frame sees the layout of a thread that was swapped in during the first
  let frame = requestAnimationFrame(() => { pinThread(); frame = requestAnimationFrame(pinThread); });
  return () => { observer.disconnect(); cancelAnimationFrame(frame); };
});

/** Coming back to a thread the reader had scrolled away from the end: put it where they left it once it has laid out. */
$effect(() => {
  const id = store.sessionId;
  positionOwner = null;
  const wanted = untrack(() => (followsSession(id) ? null : savedPlace(id)));
  let tries = 0;
  let frame = 0;
  const place = () => {
    const box = scroller;
    if (box && wanted) {
      // The same rows as then: the place counts from the end, so only the rows down to it have to be there.
      const same = !wanted.whole || wanted.rows === entries.length;
      if (undrawn && (!same || box.scrollHeight < wanted.fromEnd + box.clientHeight)) {
        void drawRows(same ? FIRST_ROWS : Infinity).then(() => { if (store.sessionId === id) frame = requestAnimationFrame(place); });
        return;
      }
      const top = same ? box.scrollHeight - wanted.fromEnd : wanted.top;
      if ((!entries.length || (!undrawn && box.scrollHeight - box.clientHeight < top)) && tries++ < 30) {
        frame = requestAnimationFrame(place);
        return;
      }
      box.scrollTop = top;
      lastTop = box.scrollTop;
    }
    positionOwner = id;
  };
  frame = requestAnimationFrame(() => { frame = requestAnimationFrame(place); });
  return () => cancelAnimationFrame(frame);
});

let lastTop = 0;
// The session whose scroll position is being saved: not set while a switched-to thread is still being put back.
let positionOwner: string | null = null;
function onScroll() {
  if (!scroller) return;
  const distance = endDistance(scroller);
  distanceFromEnd = distance;
  if (scrollbarDrag) noteReaderScroll();
  const next = followAfterScroll(follow, { top: scroller.scrollTop, lastTop, distance, reader: readerGesture, up: upTravel });
  upTravel = next.up;
  // A quote jump scrolls away from the end; the smooth scroll's own events must not turn following back on and yank
  // the thread to the bottom before the quoted message arrives.
  // A thread still being put back where the reader left it scrolls by itself too: only its newest rows are drawn at
  // first, so its top is at the end, which is not the reader coming back to the end.
  if (positionOwner === store.sessionId) setFollow(quoteJumping && next.follow ? false : next.follow);
  lastTop = scroller.scrollTop;
  if (positionOwner === store.sessionId) {
    rememberPlace(store.sessionId, { top: scroller.scrollTop, fromEnd: scroller.scrollHeight - scroller.scrollTop, rows: entries.length, whole: !undrawn });
  }
  scrollTop = scroller.scrollTop;
  atBottom = distance <= BOTTOM_SLACK;
}

/** Back to the newest output, and follow it again from there. */
function jumpToLatest() {
  if (!scroller) return;
  quoteJumping = false;
  if (quoteJumpTimer) clearTimeout(quoteJumpTimer);
  setFollow(true);
  scroller.scrollTop = scroller.scrollHeight;
}

// The user gave the agent something to act on (a prompt, an answer, retry): follow it again, after the row it adds and
// any card it removes have laid out. Only a change counts, not the value this view starts with.
let seenFollowRequest = untrack(() => store.followRequest);
$effect(() => {
  const request = store.followRequest;
  if (request === seenFollowRequest) return;
  seenFollowRequest = request;
  void tick().then(() => {
    jumpToLatest();
    requestAnimationFrame(() => jumpToLatest());
  });
});

// ---------- jumping to your own prompts ----------

/** One mark per prompt the user typed; anything the app or a Workspace Master sent is not a place to return to. */
const promptMarks = $derived(visibleTimeline
  .filter((item): item is Extract<TimelineItem, { kind: 'user' }> => item.kind === 'user' && !item.from)
  .map((item) => ({ id: item.id, label: promptLabel(item.text, item.quotes) })));

/** A prompt of quotes only is named by its first note, or else by its first quote. */
function promptLabel(text: string, quotes?: SentQuote[]): string {
  const first = quotes?.length ? messageQuote(quotes[0]) : null;
  const line = firstLine(plainPrompt(text)) || firstLine(first?.note ?? '') || (first ? firstLine(quoteLabel(first.text).label) : '');
  if (!line) return '(empty prompt)';
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

/** The first non-empty line of a message, without its indentation. */
function firstLine(text: string): string {
  return text.split('\n').map((part) => part.trim()).find(Boolean) ?? '';
}

/** What this session was first asked, for the header's line when the agent set no goal. */
const firstPrompt = $derived.by(() => {
  const item = store.timeline.find((entry): entry is Extract<TimelineItem, { kind: 'user' }> => entry.kind === 'user');
  return item ? item.text.trim() : '';
});

/** The prompt being edited for a rewind. */
let rewindText = $state('');
/** Only a PI session that is not working can be taken back to an earlier prompt. */
const canRewind = $derived(!!session && session.state !== 'running');

/** A setting's value as the thread's trace row says it: a model by its short name. */
const configLabel = (field: string, value: string) => (field === 'model' ? shortModel(value) : value);
/** "effort high → max": one setting change as the dim trace row says it. */
const configText = (change: ConfigChange) => `${change.field} ${change.from ? `${configLabel(change.field, change.from)} → ` : ''}${configLabel(change.field, change.to)}`;

/** What this session was first asked: the header has no second line for it, so it is the title's tooltip. */
const askedLine = $derived(firstLine(plainPrompt(firstPrompt)));

let markOffsets = $state<number[]>([]);
/** The thread's own height, which the rail places the marks against: a mark sits at its offset ÷ this. */
let threadHeight = $state(0);
/** The thread's visible height: with the scroll offset it draws the band of the rail the chat is showing. */
let threadView = $state(0);
let scrollTop = $state(0);
/** The reader is at the end of the thread, where the newest prompt is the one on screen. */
let atBottom = $state(true);
/** Bumped when the thread's window changes size: text rewraps, so every prompt below it moves. */
let resized = $state(0);
/** Bumped when a row changes height without the thread's list changing: an opened tool card, an unfolded message. */
let layoutTick = $state(0);
/**
 * What can move a prompt within the thread: the prompts themselves, which chapters are
 * open, the window's width, the turn boundary, a row opening or closing, and a view
 * being cleared. Items arriving at the end of a running turn move nothing above them, so measuring the prompts again
 * for those would only cost a read of every one on the thread that is already the largest thing on screen.
 */
const foldGeometry = $derived(entries.map((entry) => (entry.kind === 'chapter' && isOpen(entry) ? entry.id : '')).join(','));
const markGeometry = $derived(`${promptMarks.map((mark) => mark.id).join('\u0000')}|${foldGeometry}|${resized}|${running}|${clearedAt ?? ''}|${layoutTick}`);
/** The geometry `markOffsets` was measured for; `''` means a session switch cleared it. */
let measuredGeometry = '';

/**
 * What a thread row is keyed by. A prompt sent from this page keeps its `clientId` when the engine's row replaces the
 * drawn one, so the row is patched in place: swapping the key would recreate the node, and recreating the newest row
 * removes it for a frame, which lets the scroller clamp and the follow flag read that as the reader scrolling up.
 */
const rowKey = (item: TimelineItem): string => (item.kind === 'user' && item.clientId ? item.clientId : item.id);

/** How close to the bottom (px) still counts as reading the newest prompt. */
const BOTTOM_SLACK = 24;

$effect(() => {
  // Where each prompt sits in the thread, to mark the one the reader is nearest to. The thread's height and the reader's
  // place in it follow every change (the rail draws a band of what is on screen), but the prompts' own offsets are
  // measured only when something can have moved them.
  const marks = promptMarks;
  const box = scroller;
  const geometry = markGeometry;
  void entries;
  // Rows are still being drawn above: the prompts have no place to be measured yet.
  if (undrawn) return;
  if (!box || marks.length < 2) {
    markOffsets = [];
    threadHeight = 0;
    threadView = 0;
    measuredGeometry = '';
    return;
  }
  const frame = requestAnimationFrame(() => {
    threadHeight = box.scrollHeight;
    threadView = box.clientHeight;
    atBottom = box.scrollHeight - box.scrollTop - box.clientHeight <= BOTTOM_SLACK;
    if (geometry === measuredGeometry) return;
    measuredGeometry = geometry;
    const top = box.getBoundingClientRect().top;
    markOffsets = [...box.querySelectorAll<HTMLElement>('[data-prompt-id]')]
      .map((node) => node.getBoundingClientRect().top - top + box.scrollTop);
  });
  return () => cancelAnimationFrame(frame);
});

$effect(() => () => {
  // a different session starts its own thread: forget where the old prompts were, and do not read the switch's own
  // scroll event (down the new thread from wherever it landed) as the reader scrolling back up
  void store.sessionId;
  markOffsets = [];
  threadHeight = 0;
  threadView = 0;
  scrollTop = 0;
  measuredGeometry = '';
  lastTop = 0;
  if (gestureTimer) { clearTimeout(gestureTimer); gestureTimer = null; }
  readerGesture = false;
  scrollbarDrag = false;
  upTravel = 0;
  atBottom = true;
});

/** The prompt the reader is on: the newest one at the bottom of the thread, otherwise the last one above the top edge. */
const activeMark = $derived.by(() => {
  const total = promptMarks.length;
  if (total === 0) return -1;
  // At the bottom the newest prompt is the one being read, even though it sits below the top edge by then.
  if (atBottom) return total - 1;
  const offsets = markOffsets;
  if (offsets.length === 0) return -1;
  let found = 0;
  for (let index = 0; index < offsets.length; index += 1) {
    if (offsets[index] <= scrollTop + 24) found = index;
  }
  return Math.min(found, total - 1);
});

async function jumpToPrompt(id: string) {
  await drawAll();
  const node = scroller?.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(id)}"]`);
  if (!scroller || !node) return;
  const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  setFollow(false);
  scroller.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' });
}

async function decide(approvalId: string, decision: 'allow_once' | 'allow_session' | 'allow_always' | 'deny') {
  try {
    await store.decide(approvalId, decision);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    throw error;
  }
}

async function send(text: string, attachments: Parameters<typeof store.sendMessage>[1], quotes: MessageQuote[] = [], mode: 'queue' | 'steer' | 'interrupt' = 'queue') {
  if (draft) {
    // A first message of quotes only is named after its first note, or the passage itself.
    const title = plainPrompt(text) || quotes[0]?.note || (quotes[0] ? quoteLabel(quotes[0].text).label : '');
    try {
      await store.createSession({ prompt: text, title: title.replace(/\s+/g, ' ').trim().slice(0, 80), attachments, quotes });
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
      throw error;
    }
    return;
  }
  try {
    await store.sendMessage(text, attachments, quotes, mode);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    throw error;
  }
}

function focusComposer() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLElement>('.ws-composer [data-prompt-editor]')?.focus();
  });
}

function editAndResend(item: { text: string; quotes?: SentQuote[] }) {
  const target = messageDraft(store.sessionId, store.scopeId);
  target.text = item.text;
  if (item.quotes?.length) target.quotes = item.quotes.map(messageQuote);
  focusComposer();
}

/** Delete a stopped prompt: its cancelled record and the prompt it is shown on. */
async function deleteCancelled(promptId: string, cancelledId: string) {
  try {
    await store.deleteTimelineItem(cancelledId);
    await store.deleteTimelineItem(promptId);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** Quote a whole message: it joins the quotes strip above the message box, where a note can be added to it. */
function quoteInPrompt(text: string, author: Quote['author'], source?: string) {
  if (!text.trim()) return;
  putQuote({ author, text: inlineQuotes(text), source });
}

/**
 * Puts a passage of the thread in the quotes strip of the message box below, with the user's note on it when there is
 * one. The box does not take the focus: the reader stays where they were reading.
 */
function putQuote(quote: Quote, note = '') {
  const added = store.quoteInto(draft ? null : store.sessionId, store.scopeId, [{ ...quote, ...(note ? { note } : {}) }], QUOTE_LIMIT);
  if (!added) store.toast('error', 'A message holds at most 10 quotes. Send it, or remove one.');
}

/** Who wrote the text a selection starts in, and which message it is in, read from the thread's own markup. */
function quoteOrigin(node: Node | null): Pick<Quote, 'author' | 'source'> {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  const item = element?.closest<HTMLElement>('[data-find-id]');
  const mine = !!element?.closest('.ws-msg-user') && !element?.closest('.ws-bubble-agent, .ws-bubble-workspace-master, .ws-bubble-report');
  return { author: mine ? 'you' : 'agent', source: item?.dataset.findId };
}

/** Opens collapsed details around a quoted item so it can actually be scrolled to. */
function revealItem(holder: HTMLElement): void {
  for (let parent = holder.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement && !parent.open) parent.open = true;
  }
}

/**
 * The rendered box of a timeline item: its `.hl-find-item` holder is `display: contents` (no box to scroll to or to
 * flash), so the message inside it is the target. A user row flashes its bubble, an agent reply its whole row.
 */
function quoteElement(holder: HTMLElement): HTMLElement {
  revealItem(holder);
  if (holder.getClientRects().length) return holder;
  for (const child of holder.children) {
    if (!(child instanceof HTMLElement) || !child.getClientRects().length) continue;
    if (child.matches('.ws-msg-user')) return child.querySelector<HTMLElement>('.ws-bubble') ?? child;
    return child;
  }
  return holder;
}

/**
 * A timeline item's prose for text matching: its words without chips that carry quoted words, with space around block
 * elements so text split across paragraphs or list items matches a real selection.
 */
function quoteProse(holder: HTMLElement): string {
  const skip = '.hl-chips, .hl-prompt-chip, .hl-pref[data-ref-kind="quote"], .hl-msg-actions, .hl-cancelled-actions';
  const block = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TD|TH|TR|UL)$/;
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.nodeValue ?? '');
      return;
    }
    if (!(node instanceof HTMLElement) || node.matches(skip) || node.getAttribute('aria-hidden') === 'true') return;
    const separate = block.test(node.tagName);
    if (separate) parts.push(' ');
    for (const child of node.childNodes) walk(child);
    if (separate) parts.push(' ');
  };
  walk(holder);
  return normalizeQuoteText(parts.join(''));
}

let flashNode: HTMLElement | null = null;
let flashTimer: ReturnType<typeof setTimeout> | undefined;
let quoteJumping = false;
let quoteJumpTimer: ReturnType<typeof setTimeout> | undefined;

/** Highlights the quoted message for a moment; a second click restarts the flash. */
function flash(item: HTMLElement): void {
  if (flashTimer) clearTimeout(flashTimer);
  if (flashNode) flashNode.classList.remove('hl-flash');
  flashNode = item;
  void item.offsetWidth;
  item.classList.add('hl-flash');
  flashTimer = setTimeout(() => {
    item.classList.remove('hl-flash');
    if (flashNode === item) flashNode = null;
  }, 1400);
}

/** A quote chip was clicked: scroll the thread to the message it came from and flash it. */
async function gotoItem(event: Event) {
  const { id, text, excludeId } = (event as CustomEvent<{ id?: string; text?: string; excludeId?: string }>).detail ?? {};
  if (!scroller) {
    store.toast('info', 'That message is not in this conversation any more.');
    return;
  }
  await drawAll();
  const holders = [...scroller.querySelectorAll<HTMLElement>('[data-find-id]')].filter((holder) => !!holder.dataset.findId);
  let holder = id ? holders.find((item) => item.dataset.findId === id) ?? null : null;
  if (!holder && text) {
    const candidates: QuoteCandidate[] = holders.map((item) => ({ id: item.dataset.findId!, prose: quoteProse(item) }));
    const hit = matchQuote(candidates, { source: id, text }, excludeId ?? null);
    holder = hit ? holders.find((item) => item.dataset.findId === hit) ?? null : null;
  }
  if (!holder) {
    store.toast('info', 'That message is not in this conversation any more.');
    return;
  }
  const node = quoteElement(holder);
  pauseFollow();
  quoteJumping = true;
  if (quoteJumpTimer) clearTimeout(quoteJumpTimer);
  quoteJumpTimer = setTimeout(() => { quoteJumping = false; quoteJumpTimer = undefined; }, 1000);
  node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  flash(node);
}

$effect(() => {
  const goto = (event: Event) => void gotoItem(event);
  window.addEventListener(GOTO_ITEM_EVENT, goto);
  return () => window.removeEventListener(GOTO_ITEM_EVENT, goto);
});

async function retry() {
  retrying = true;
  try {
    await store.retryLast();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    retrying = false;
  }
}

function captureSelection() {
  const selection = window.getSelection();
  const text = selection?.toString().trim() ?? '';
  if (!text || text.length < 2 || !selection || selection.rangeCount === 0) {
    quotePos = null;
    return;
  }
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  if (!rect.width && !rect.height) {
    quotePos = null;
    return;
  }
  pendingQuote = { text, ...quoteOrigin(selection.anchorNode) };
  quotePos = { x: rect.left + rect.width / 2, y: rect.top - 6 };
}

function takeQuote(quote: Quote, note: string) {
  putQuote(quote, note);
  window.getSelection()?.removeAllRanges();
  quotePos = null;
  pendingQuote = null;
}

/** A side chat is a discardable conversation beside a session (ADR-0058): the chat of a hook run or a shared session has none. */
const isSide = $derived(!!session?.sideOf);
const sideParent = $derived(session ? session.sideOf ?? session.id : null);
const canSide = $derived(!!session && !draft && !store.remote && !isHookSession(session));
const hasSide = $derived(!!sideParent && !!(store.sideHost ?? store).sideSessions[sideParent]);

/**
 * Starts the side chat of this session (from the side chat itself: of the session it belongs to), replacing the old one
 * after asking when that one has a conversation. A quote goes into the new chat's prompt box and is not sent.
 */
async function startSideChat(blank: boolean, quote?: Quote): Promise<void> {
  const host = store.sideHost ?? store;
  const parent = sideParent;
  if (!parent || !session) return;
  const scopeId = session.scopeId;
  // A fresh side chat holds only the copy: it has something to lose once it has been used (its summary moved on).
  const old = host.sideSessions[parent];
  if (old && old.updatedAt !== old.createdAt
    && !(await confirmAction({ title: 'Replace the side chat?', body: 'Its conversation is thrown away. The main session is not changed.', action: 'Replace side chat', tone: 'danger' }))) return;
  const id = await host.startSideChat(blank, parent);
  if (!id || !quote) return;
  host.quoteInto(id, scopeId, [quote], QUOTE_LIMIT);
}

/** The selection goes to the prompt box of a new side chat. */
function takeSideQuote() {
  const quote = pendingQuote;
  window.getSelection()?.removeAllRanges();
  quotePos = null;
  pendingQuote = null;
  if (quote) void startSideChat(false, quote);
}

/** Opens the side panel on the side chat of this session, or starts one (a copy of the session) when there is none. */
function openSideChat() {
  if (hasSide && sideParent) (store.sideHost ?? store).pendingSide = sideParent;
  else void startSideChat(false);
}

$effect(() => {
  // hide the quote button when switching sessions
  void store.sessionId;
  quotePos = null;
});

// ---------- the message queue ----------

function startEdit(item: { id: string; text: string }) {
  editingId = item.id;
  editingText = item.text;
}

async function saveEdit(item: { id: string }) {
  const value = editingText.trim();
  if (!value || queueBusy) return;
  queueBusy = item.id;
  editingId = null;
  try {
    await store.editQueued(item.id, value);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    queueBusy = null;
  }
}

/**
 * PI sessions steer a queued message into the running turn; Copilot cannot (ACP has no mid-turn injection), so there
 * the button keeps the old behaviour: interrupt the turn and send the message as the next one.
 */
const canSteer = $derived(store.chat?.capabilities?.steering ?? store.activeSession?.backend !== 'copilot');

async function steerQueued(item: { id: string }) {
  if (queueBusy) return;
  queueBusy = item.id;
  try {
    if (canSteer) await store.steerQueued(item.id);
    else await store.sendQueuedNow(item.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    queueBusy = null;
  }
}

async function removeQueued(item: { id: string }) {
  if (queueBusy) return;
  queueBusy = item.id;
  try {
    await store.removeQueued(item.id);
    if (editingId === item.id) editingId = null;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    queueBusy = null;
  }
}

/** The queue shows at most this many rows; the rest scrolls, so it cannot cover the conversation. */
const QUEUE_ROWS = 4;
/** The queue shows only the message that runs next until the reader opens it: a long queue is context, not a list. */
let queueOpen = $state(false);
// A burst of new queued messages starts folded again, even if the last one was left open.
$effect(() => {
  if (store.queueItems.length === 0) queueOpen = false;
});
let queueList = $state<HTMLDivElement | undefined>();
/** One rendered row's height: the max height is four of them, so the row's own padding and wrapping decide it. */
let queueRowHeight = $state(0);
/** The reader is at the end of the queue: a new prompt scrolls into view, and only then. */
let queueStick = $state(true);

/** A queued prompt being dragged, and the slot the pointer says it would land in. */
let queueDrag = $state<string | null>(null);
let queueDrop = $state<QueueDrop | null>(null);
/** Where the last move put a prompt, for the polite live region that reads it out. */
let queueMoved = $state('');

/** "Reorder Fix the landing race…, position 2 of 6": what the grip does, and where the prompt stands. */
function gripLabel(item: { text: string }, index: number): string {
  const text = plainPrompt(item.text).replace(/\s+/g, ' ').trim();
  return `Reorder ${text.slice(0, 40)}${text.length > 40 ? '…' : ''}, position ${index + 1} of ${store.queueItems.length}`;
}

/** The drop line a row shows while a drag is over its upper or lower half. */
function queueMark(itemId: string): 'before' | 'after' | null {
  return queueDrop && 'over' in queueDrop && queueDrop.over === itemId ? queueDrop.side : null;
}

/** Only the grip is draggable, so the prompt's text stays selectable and its buttons stay clickable. */
function startQueueDrag(event: DragEvent, item: { id: string; text: string }) {
  if (editingId === item.id) return;
  queueDrag = item.id;
  queueDrop = null;
  if (!event.dataTransfer) return;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', item.text);
  // The whole row is what follows the pointer, not the little grip it was picked up by.
  const row = (event.currentTarget as HTMLElement | null)?.closest<HTMLElement>('.hl-queue-item');
  if (row) event.dataTransfer.setDragImage(row, 14, 10);
}

function overQueue(event: DragEvent, itemId: string) {
  if (!queueDrag || queueDrag === itemId) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const side = event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
  if (queueDrop && 'over' in queueDrop && queueDrop.over === itemId && queueDrop.side === side) return;
  queueDrop = { over: itemId, side };
}

/** Leaving one row for another keeps the mark; leaving the list drops it. */
function leaveQueue(event: DragEvent, itemId: string) {
  if (!queueDrop || !('over' in queueDrop) || queueDrop.over !== itemId) return;
  const next = event.relatedTarget as Node | null;
  if (next && (event.currentTarget as HTMLElement).closest('.hl-queue')?.contains(next)) return;
  queueDrop = null;
}

/** The empty strip under the last prompt: dropping there moves the prompt to the end. */
function overQueueEnd(event: DragEvent) {
  if (!queueDrag) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
  if (!queueDrop || !('end' in queueDrop)) queueDrop = { end: true };
}

function endQueueDrag() {
  queueDrag = null;
  queueDrop = null;
  setQueueEdge(0);
}

/** The list is a four-row viewport, so a drag near its top or bottom edge scrolls it while the pointer rests there. */
const QUEUE_EDGE = 24;
let queueEdge = $state<-1 | 0 | 1>(0);
let queueEdgeFrame: number | null = null;

function queueEdgeAt(event: DragEvent): -1 | 0 | 1 {
  if (!queueList) return 0;
  const bounds = queueList.getBoundingClientRect();
  if (event.clientY <= bounds.top + QUEUE_EDGE) return -1;
  if (event.clientY >= bounds.bottom - QUEUE_EDGE) return 1;
  return 0;
}

function setQueueEdge(next: -1 | 0 | 1) {
  if (next === queueEdge) return;
  queueEdge = next;
  if (queueEdgeFrame !== null) cancelAnimationFrame(queueEdgeFrame);
  queueEdgeFrame = null;
  if (next === 0) return;
  const step = () => {
    queueEdgeFrame = null;
    if (!queueList || queueEdge === 0) return;
    queueList.scrollTop += queueEdge * 4;
    queueEdgeFrame = requestAnimationFrame(step);
  };
  queueEdgeFrame = requestAnimationFrame(step);
}

function leaveQueueList(event: DragEvent) {
  const next = event.relatedTarget as Node | null;
  if (next && (event.currentTarget as HTMLElement).contains(next)) return;
  setQueueEdge(0);
}

/** Following the list while the reader scrolls: a queued prompt arriving only scrolls when they are at the end. */
function updateQueueStick() {
  if (!queueList) return;
  queueStick = queueList.scrollHeight - queueList.scrollTop - queueList.clientHeight < 4;
}

$effect(() => {
  void store.queueItems.length;
  void editingId;
  if (!queueList) return;
  const rows = [...queueList.querySelectorAll<HTMLElement>('.hl-queue-item')];
  queueRowHeight = rows.length ? Math.max(...rows.map((row) => row.offsetHeight)) : 0;
  if (queueStick) queueList.scrollTop = queueList.scrollHeight;
});

/** Moves a queued prompt to a slot of the resulting order and says where it went. */
async function reorderQueued(itemId: string, position: number) {
  const ids = store.queueItems.map((item) => item.id);
  const next = movedInQueue(ids, itemId, position);
  const from = ids.indexOf(itemId);
  const to = next.indexOf(itemId);
  if (from < 0 || to === from) return;
  try {
    await store.moveQueuedTo(itemId, to);
    queueMoved = `Moved to position ${to + 1} of ${next.length}`;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function dropQueued() {
  const moving = queueDrag;
  const at = queueDrop;
  endQueueDrag();
  if (!moving || !at) return;
  await reorderQueued(moving, dropPosition(store.queueItems.map((item) => item.id), moving, at));
}

/** Alt+ArrowUp / Alt+ArrowDown on the grip: the keyboard's way to do what a drag does. */
async function nudgeQueued(event: KeyboardEvent, itemId: string, index: number) {
  if (!event.altKey) return;
  const delta = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
  if (!delta) return;
  event.preventDefault();
  await reorderQueued(itemId, index + delta);
}

async function stop() {
  try {
    await store.abort();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

/** The raw id, as the workspaces tab copies it, so a paste into a prompt becomes a session chip. */
async function copySessionId() {
  if (!session) return;
  try {
    await navigator.clipboard?.writeText(session.id);
    store.toast('info', 'Session ID copied');
  } catch {
    store.toast('warn', 'The clipboard is not available here');
  }
}

async function archive() {
  menu = false;
  if (!session || lead) return;
  actionBusy = 'archive';
  try {
    await store.archiveSession(session.id, true);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    actionBusy = null;
  }
}

async function remove() {
  menu = false;
  if (!session || lead) return;
  if (!(await confirmAction({ title: `Delete “${session.title}”?`, body: 'Its conversation is removed for good; a worktree on disk stays.', action: 'Delete session', tone: 'danger' }))) return;
  actionBusy = 'delete';
  try {
    await store.deleteSession(session.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    actionBusy = null;
  }
}

/** Hides what the chat shows now; the history stays and the agent still remembers it. */
function clearVisually() {
  menu = false;
  clearOpen = false;
  if (!session) return;
  const stamps = store.timeline.map((item) => item.at).filter((at) => typeof at === 'string');
  const newest = stamps.length ? stamps.reduce((a, b) => (a > b ? a : b)) : new Date().toISOString();
  setClearedAt(session.id, newest);
}

function showCleared() {
  if (!session) return;
  setClearedAt(session.id, null);
}

/** A lead (the Workspace Master, a change's Change Master) can never be deleted or archived; its history is cleared in place. */
const lead = $derived(session ? leadRole(session) : null);
/** The OpenSpec change a Change Master owns, for its empty-chat examples. */
const leadChange = $derived(session?.openspec?.change ?? '');
/**
 * Examples of what to ask a clean Workspace Master or Change Master: the role's scope is explained above them in the
 * empty card. They sit at the end of the same clickable ask list as the state-driven suggestions, and a click sends
 * one as written, so each must make sense in any workspace and repeat none of those suggestions.
 */
const leadExamples = $derived.by((): string[] => {
  if (lead === 'change master') {
    return [
      `Where does ${leadChange ? `${leadChange} ` : 'this change '}stand, and what's next?`,
      // Not "Continue Apply": the state-driven suggestion in the same list already offers that button.
      "What's blocking Apply?",
      'Update the specs to match the code',
      "What's left before archive?",
    ];
  }
  if (lead !== 'workspace-master') return [];
  if (scope?.openspec) {
    return [
      "What's going on in this workspace?",
      'Which changes need my attention?',
      'What changed in the specs recently?',
      'Start a session to fix any failing tests in the code repos',
    ];
  }
  return [
    "What's going on in this workspace?",
    'Which sessions need my attention?',
    'Start a session to fix the failing tests in this folder',
    'Summarize what changed here recently',
  ];
});
/** The backend the session menu's "Switch this session to …" would move this session to (a lead moves too). */
const switchTarget = $derived(session ? switchTargetOf(session, store.app?.settings.backend) : null);
/** Whether a lead's launched sessions are unfolded: its toggle is on the role line, its rows in the strip below. */
let launchedOpen = $state(false);
/** What the header's strip would hold: the sessions this one launched (a lead only). Sub-agents are not here: they live in the thread's cards. */
const headSessions = $derived(session ? {
  launched: session.kind === 'workspace-master' ? store.sessionIndex.launched(session).length : 0,
} : null);
/** What "Delete history" can take with the session: the sessions it launched (a lead only) and its sub-agents. */
const launchedAlive = $derived(session && lead ? store.sessionIndex.launched(session) : []);
const subagentsAlive = $derived(session ? store.sessionIndex.children(session.id) : []);
/**
 * The session's sub-agents as the header's own group (live first, then the ones that ended), and the live ones alone:
 * the header group is where the reader sees delegated work and jumps to it, and the live ones also decide what the
 * thread says while its own turn shows nothing (an app notification turn) and what a queued message waits for.
 */
// store.subagents is the live list: seeded from the chat payload and kept current by the subagent.start/.end events
// (the payload alone lags a running turn, which is exactly when the reader needs to see the delegated work).
const subagentGroups = $derived(subagentRows(store.subagents, store.app?.sessions ?? []));
const subagentsLive = $derived(liveSubagents(subagentGroups));
/** Whether the header's sub-agent group is unfolded; another session's header starts folded. */
let subagentsOpen = $state(false);
/**
 * What the queue says it waits for: a turn blocked inside a `task` call delivers its queued prompts only when that
 * sub-agent finishes, so the row names it instead of promising "when the turn ends" with no reason.
 */
/** Every waiting message joins the running turn, so nothing in the panel waits for its end. */
const allSteering = $derived(store.queueItems.length > 0 && store.queueItems.every((item) => item.steering));
const queueHint = $derived(subagentsLive.length > 0 && running
  ? `waits for ${subagentsLive.length === 1 ? subagentsLive[0]!.name : `${subagentsLive.length} sub-agents`} to finish`
  : allSteering ? 'read after the current step' : 'runs in order when the turn ends');
const queueNote = $derived(allSteering ? queueHint : `${queueHint} · ${canSteer ? 'steer joins the running turn' : 'send now interrupts the turn'}`);
const queueTitle = $derived(allSteering ? 'Waiting for the agent to read' : `${store.queueItems.length} queued`);
/** The sub-agent card a jump just landed on, so it flashes once instead of leaving the reader hunting for it. */
let subagentFlash = $state<string | null>(null);
let subagentFlashTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Teleports to a sub-agent: its card in this thread (scrolling it into view and flashing it), or its own session when the
 * thread no longer holds a card for it (a history that was cleared, an older app build).
 */
async function jumpToSubagent(childId: string): Promise<void> {
  const card = store.timeline.some((item) => item.kind === 'subagent' && item.childId === childId);
  if (!card) {
    void store.selectSession(childId);
    return;
  }
  await drawAll();
  await tick();
  const el = document.getElementById(`hl-sa-${childId}`);
  if (!el) return;
  pauseFollow();
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  subagentFlash = childId;
  if (subagentFlashTimer) clearTimeout(subagentFlashTimer);
  subagentFlashTimer = setTimeout(() => { subagentFlash = null; subagentFlashTimer = null; }, 1800);
}
const historyNote = $derived(lead && session
  ? leadClearNote(session, lead)
  : `Deletes this conversation: ${running ? 'the running turn is stopped, ' : ''}the session is removed and a new one opens in its place.`);

/**
 * Deletes the conversation (a running turn is stopped): a lead's history is cleared in place and the same session
 * stays in the rail, empty; any other session is removed and reopen as a new draft in its folder. The cleared
 * session's own cost resets; for an OpenSpec change-related session the old spend stays in its change's total
 * (ADR-0051). The "Clear…" dialog is the confirmation.
 */
async function clearAndForget(options: { launched: boolean } = { launched: false }) {
  menu = false;
  clearOpen = false;
  if (!session) return;
  const role = lead;
  // A lead another session's list might name is never deleted; the engine refuses it too.
  const launchedIds = options.launched ? launchedAlive.filter((item) => !leadRole(item)).map((item) => item.id) : [];
  actionBusy = 'delete';
  const scopeId = session.scopeId;
  try {
    // The sessions it launched first (when ticked): they are deleted on their own (their sub-agents go with each).
    if (launchedIds.length) await store.deleteSessions(launchedIds);
    if (role) {
      await store.clearHistory(session.id);
    } else {
      await store.deleteSession(session.id);
      store.newSessionIn(scopeId);
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    actionBusy = null;
  }
}

// ---------- compact ----------

let detailsOpen = $state(false);
/** Why the last compaction of a session did not happen, kept beside the button that started it. */
let compactError = $state<{ id: string; text: string; failed: boolean } | null>(null);
const compacting = $derived(!!session && !!store.compacting[session.id]);
/** Smart compact is on unless the session says false. */
const smartCompactOn = $derived(session?.smartCompact !== false);
/** Why Compact cannot run now, or null when it can. */
const compactBlocked = $derived(
  draft || !session || !store.timeline.some((item) => item.kind === 'assistant') ? 'There is nothing to compact yet.'
  : running ? 'Available when the agent finishes this turn.'
  : null);

/** The last reply of each finished turn: the one a thumbs up or down is about. */
const finalReplies = $derived.by(() => {
  const ids = new Set<string>();
  let last: string | null = null;
  for (const item of store.timeline) {
    if (item.kind === 'assistant') last = item.id;
    else if (item.kind === 'user') {
      if (last) ids.add(last);
      last = null;
    }
  }
  if (last && !running) ids.add(last);
  return ids;
});

async function rate(itemId: string, value: 1 | -1 | 0) {
  if (!session) return;
  try {
    await store.api.post(`/api/sessions/${session.id}/rating`, { itemId, value });
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function compactNow() {
  if (!session || compactBlocked || compacting) return;
  const id = session.id;
  compactError = null;
  try {
    await store.compactSession(id);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // A refusal (409: nothing left to compact, a turn that just started) is an answer, not a failure.
    const failed = !(error instanceof ApiError && error.status === 409);
    compactError = { id, text, failed };
    if (!detailsOpen || session?.id !== id) store.toast(failed ? 'error' : 'info', text);
  }
}

async function saveRename() {
  renaming = false;
  const title = renameText.trim();
  if (!session || !title || title === session.title) return;
  try {
    await store.renameSession(session.id, title);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

// ---------- find in session ----------

let findOpen = $state(false);
let findQuery = $state('');
let findIndex = $state(-1);
let findInput = $state<HTMLInputElement | null | undefined>();
/** The whole transcript counts, not only what is mounted: folded and quiet items hold hits too. */
const findHits = $derived.by(() => {
  if (!findOpen) return [];
  const cutoff = clearedAt;
  return findMatches(cutoff ? store.timeline.filter((item) => item.at > cutoff) : store.timeline, findQuery);
});

/** Makes the item holding hit `index` readable: opens the chapter it is in and its card. */
async function revealHit(index: number) {
  const hit = findHits[index];
  if (!hit) return;
  const chapter = entries.find((entry): entry is Chapter => entry.kind === 'chapter' && entry.items.some((item) => item.id === hit.itemId));
  if (chapter) runFolds.set(chapter.id, true);
  const talk = entries.find((entry) => entry.kind === 'talk' && entry.ids.includes(hit.itemId));
  if (talk) runFolds.set(`talk:${talk.kind === 'talk' ? talk.id : ''}`, true);
  openedMsgs = { ...openedMsgs, [hit.itemId]: true };
  await drawAll();
  await tick();
  const found = scroller ? scanRanges(scroller, findQuery).get(hit.itemId) : undefined;
  const target = found?.[Math.min(hit.nth, found.length - 1)];
  if (target) openAncestors(target.startContainer);
  await tick();
}

/** Paints every hit that is mounted and the current one in a stronger colour; returns the current range. */
function paintFind(): Range | null {
  if (!findOpen || !scroller || !findQuery.trim()) {
    clearHighlights();
    return null;
  }
  const found = scanRanges(scroller, findQuery);
  const hit = findHits[findIndex];
  const list = hit ? found.get(hit.itemId) : undefined;
  const current = hit && list ? list[Math.min(hit.nth, list.length - 1)] ?? null : null;
  paintHighlights([...found.values()].flat(), current);
  return current;
}

async function goToHit(index: number) {
  findIndex = index;
  if (index < 0) { paintFind(); return; }
  await revealHit(index);
  const current = paintFind();
  const anchor = current?.startContainer.parentElement;
  if (anchor) {
    pauseFollow();
    anchor.scrollIntoView({ block: 'center', inline: 'nearest' });
  }
}

function stepFind(step: 1 | -1) {
  void goToHit(stepIndex(findIndex, step, findHits.length));
}

function openFind() {
  if (draft || !session) return;
  findOpen = true;
  void drawAll();
  void tick().then(() => { findInput?.focus(); findInput?.select(); });
}

function closeFind() {
  findOpen = false;
  findIndex = -1;
  clearHighlights();
}

// A new query starts at its first hit; a fresh session starts without a search.
$effect(() => {
  void findQuery;
  if (!findOpen) return;
  // Untracked: going to a hit reads and writes the folds it opens, and new hits in a streaming reply must not move the reader.
  untrack(() => void goToHit(findHits.length ? 0 : -1));
});
// Hits can go away under the current one (the view is cleared): stay on one that exists.
$effect(() => {
  if (findIndex >= findHits.length) findIndex = findHits.length - 1;
});
$effect(() => {
  void store.sessionId;
  closeFind();
});
// The thread moves (a reply streams in, a card unfolds): keep the paint on what is mounted, without scrolling.
$effect(() => {
  void store.timeline.length;
  void liveText.length;
  void foldGeometry;
  if (!findOpen) return;
  tick().then(() => requestAnimationFrame(paintFind));
});
$effect(() => () => clearHighlights());

/** Where the last pointer press landed: Ctrl+F with nothing focused belongs to the session the reader just clicked in. */
let lastPressInChat = false;
function onFindKey(event: KeyboardEvent) {
  const isFind = (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f';
  if (!isFind || draft || !session || !chatRoot || chatRoot.offsetParent === null) return;
  const target = event.target as HTMLElement | null;
  const inChat = !!target && chatRoot.contains(target);
  const nothingFocused = !target || target === document.body || target === document.documentElement;
  if (!inChat && !(nothingFocused && lastPressInChat)) return;
  event.preventDefault();
  openFind();
}

const metrics = $derived(store.metrics);
const contextPct = $derived.by(() => {
  if (!metrics.contextWindow) return null;
  return Math.min(100, Math.round((metrics.contextTokens / metrics.contextWindow) * 100));
});

/** Where Back goes: the session that started this one, or the lead that messaged it. */
const parent = $derived(session && store.app ? parentOf(session, store.app.sessions) : null);
/**
 * The session that spawned this one as a sub-agent (`parentId`, which the engine sets for a `task` call and no
 * `launchedBy` does), while the app still has it: the breadcrumb in the header of a sub-agent's own page.
 */
const launcher = $derived.by(() => {
  if (!session?.parentId || !store.app) return null;
  return store.app.sessions.find((item) => item.id === session.parentId) ?? null;
});
/** The session this one continues ("Continue on another backend/model"), when it still exists. */
/** The pull request a review session reviews: the header links back to it. */
const reviewOf = $derived(session?.reviewId ? store.reviews.find((item) => item.id === session.reviewId) ?? null : null);
/** Jira issues named by the reviewed pull request itself (its title or head branch), when a Jira site is set. */
const reviewJira = $derived(reviewJiraLinks({ review: reviewOf, jiraBase: store.app?.settings.jiraBaseUrl ?? null }));
/** Reviews are read when the PR Reviews tab opens; a review session opened first reads them once for its link. */
let reviewsAsked = false;
$effect(() => {
  if (!session?.reviewId || reviewOf || reviewsAsked) return;
  reviewsAsked = true;
  untrack(() => void store.loadReviews().catch(() => {}));
});
/**
 * The branch's pull request for the header chip: asked once per session and branch (cached 30 s), never holding the
 * header back; null until it answers or when the branch has no PR, which leaves the chip as the plain branch label.
 */
let branchPrLookup = $state<{ key: string; pr: PullRequest | null } | null>(null);
const branchPrKey = $derived(session && !draft ? `${session.id}\n${session.branch ?? ''}` : '');
const branchPr = $derived(branchPrKey && branchPrLookup?.key === branchPrKey ? branchPrLookup.pr : null);
const branchLink = $derived(session ? branchPrLink(session, branchPr) : null);
$effect(() => {
  const key = branchPrKey;
  // A shared session's branch lives on the server; this PC has nothing to look its pull request up with.
  if (!session || !key || store.remote) return;
  const path = sessionPrPath(session);
  if (!path) return;
  let live = true;
  void api.cachedGet<{ pr: PullRequest | null }>(path, 30_000).then((data) => {
    if (live) branchPrLookup = { key, pr: data.pr };
  }, () => undefined);
  return () => { live = false; };
});
const continuedFrom = $derived(session?.continuedFrom ? store.app?.sessions.find((item) => item.id === session.continuedFrom) ?? null : null);
const parentLead = $derived(parent ? leadRole(parent.session) : null);

/** The title without the lead's prefix, which its badge already says. */
const stage = $derived(session?.openspec?.stage);
const headTitle = $derived(session ? (lead ? session.title.replace(/^(Workspace Master|Change Master)\s·\s/i, '') : session.parentId && !stage ? workerTitle(session.title) : session.title) : '');
/** The title row's tooltip: the whole title (the row cuts it short), what the session was asked, and how to rename it (not for a lead: its name is its agent's). */
const titleTooltip = $derived([
  headTitle,
  askedLine ? `Asked: ${askedLine.length > 160 ? `${askedLine.slice(0, 160)}…` : askedLine}` : '',
  lead ? '' : 'Double-click to rename',
].filter(Boolean).join(' · '));

const hookReturn = $derived(session && store.app ? hookReturnTarget(session, store.app.sessions) : null);
/** The one-step "came from" session, only while the session the card click opened is on screen. */
const cameFrom = $derived(visibleBack(store.sessionBack, session ? { id: session.id, scopeId: session.scopeId } : null));
const cameFromSession = $derived(cameFrom ? store.session(cameFrom.id) : null);
const cameFromLead = $derived(cameFromSession ? leadRole(cameFromSession) : null);
/**
 * The Back row above the composer: a card click from a lead keeps that lead's return (the same button opening the
 * session from the rail shows), even when the session's own parent is another lead or none; otherwise the session's
 * parent as before, unless another control in the header already goes there. A card click from an ordinary session
 * keeps its quiet "Go back to" breadcrumb instead.
 */
const footerBack = $derived.by((): { session: SessionSummary; role: LeadRole | null; fromCard: boolean } | null => {
  if (!session || !store.app) return null;
  const leadBack = leadBackOf(session, store.app.sessions, cameFromSession);
  if (leadBack?.fromCard) return leadBack;
  if (!parent || parent.session.id === launcher?.id || parent.session.id === hookReturn?.id || parent.session.id === cameFrom?.id) return null;
  return { session: parent.session, role: parentLead, fromCard: false };
});
const footerBackLabel = $derived(footerBack ? `Back to ${footerBack.role ? leadTitle(footerBack.role) : refText(footerBack.session)}` : '');
/** A session another one points back to: an OpenSpec session as its stage and subject, never its change id (unless it is another change's). */
function refText(target: SessionSummary): string {
  const change = target.openspec?.change;
  return sessionRefName(target, { from: store.changeOfSession(session?.id ?? null), names: change ? railRepos.names(store.sessionIndex.changeHome(target) ?? target.scopeId, change) : null }).text;
}
let sessionHeader: HTMLDivElement | undefined = $state();

async function returnTo(target: SessionSummary, fromHook = false) {
  if (fromHook) void store.openSession(target.scopeId, target.id);
  else void store.selectSession(target.id);
  await tick();
  if (store.sessionId === target.id) sessionHeader?.focus({ preventScroll: true });
}

async function returnToCameFrom() {
  const target = cameFromSession;
  if (!target || !cameFrom) return;
  await store.openSession(target.scopeId, target.id);
  await tick();
  if (store.sessionId === target.id) sessionHeader?.focus({ preventScroll: true });
}

function returnFromFooter() {
  if (!footerBack) return;
  if (footerBack.fromCard) void returnToCameFrom();
  else void returnTo(footerBack.session);
}

const kindLabel = $derived(session && !lead && !stage
  ? session.sideOf
    ? { icon: 'message-square' as const, text: 'side chat' }
    : session.parentId
    ? { icon: 'git-fork' as const, text: 'sub-agent', worker: true }
    : isHookSession(session)
      ? { icon: 'play' as const, text: 'hook session' }
      : session.kind === 'temporary'
      ? { icon: 'play' as const, text: 'run' }
      : session.kind === 'review'
        ? { icon: 'scan-search' as const, text: 'review' }
        : { icon: 'message-square' as const, text: 'session' }
  : null);
</script>

<svelte:window
  onpointerdown={(event) => { lastPressInChat = !!chatRoot && chatRoot.contains(event.target as Node | null); }}
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menu && target && !target.closest('.ws-head-menu')) menu = false;
    if (detailsId && target && !target.closest('.hl-msg-details') && !target.closest('.hl-msg-actions')) detailsId = null;
  }}
  onkeydown={(event) => {
    onFindKey(event);
    if (event.key === 'Escape') {
      menu = false;
      detailsId = null;
      if (findOpen && chatRoot?.contains(event.target as Node | null)) closeFind();
    }
    if (event.key === 'F3' && findOpen && !(event.target as HTMLElement | null)?.closest('.hl-find')) {
      event.preventDefault();
      stepFind(event.shiftKey ? -1 : 1);
    }
  }} />

<div class="ws-chat" bind:this={chatRoot}>
  <div class="ws-chat-head" class:hl-head-lead={!!lead && !draft} class:master={lead === 'change master'}>
    {#if draft}
      <div class="hz-id">
        <span class="ws-key hl-kind-tag">
          <Icon name="message-square" size={13} />new session
        </span>
        <h2>New session · {scope?.internal ? 'No workspace' : scope?.label}</h2>
      </div>
    {:else if session}
      <div class="hz-id" bind:this={sessionHeader} tabindex="-1" role="group"
        aria-label={lead === 'workspace-master' ? 'Workspace Master' : lead === 'change master' ? `Change Master: ${headTitle}` : headTitle}>
        <div class="hl-kind-stack">
          {#if cameFrom && cameFromSession && !cameFromLead}
            <Button quiet size="sm" icon="arrow-left" class="hl-return hl-back-to" aria-label={`Go back to ${refText(cameFromSession)}`}
              title={`Go back to ${cameFromSession.title}, the session you came from`} onclick={() => void returnToCameFrom()}>
              <span class="hl-return-context hl-back-context"><span>Go back to {refText(cameFromSession)}</span></span>
            </Button>
          {/if}
          {#if launcher && launcher.id !== cameFrom?.id}
            <IconButton icon="arrow-left" class="hl-launcher" label={`Go to ${refText(launcher)}, the session this sub-agent works for`} onclick={() => void returnTo(launcher)} />
          {/if}
          {#if hookReturn && hookReturn.id !== launcher?.id && hookReturn.id !== cameFrom?.id}
            <Button quiet size="sm" icon="arrow-left" class="hl-return" aria-label={`Back to ${refText(hookReturn)}`}
              title={`Back to ${hookReturn.title}, the session this hook ran for`} onclick={() => void returnTo(hookReturn, true)}>
              <span class="hl-return-context"><span>{refText(hookReturn)}</span></span>
            </Button>
          {/if}
          {#if kindLabel}
            <span class="ws-key hl-kind-tag" class:hl-worker-key={'worker' in kindLabel} title={'worker' in kindLabel ? `A sub-agent${launcher ? ` of ${launcher.title}` : ''}: a separate agent another session spawned` : kindLabel.text === 'hook session' ? 'The session an agentic hook ran in. It has no row in the workspace list; open it from the hook line of the session it ran for.' : undefined}><Icon name={kindLabel.icon} size={13} />{kindLabel.text}</span>
          {/if}
        </div>
        {#if lead}
          <!-- A Change Master's badge is its title: the role on the first line and the change it drives, small, under it,
               so the header has no separate name to the right of it. The Workspace Master is known by its role alone.
               Neither lead can be renamed by the user: a Change Master's agent names it after the feature it drives. -->
          <span class="hl-lead-badge" class:hl-lead-master={lead === 'change master'}
            title={`${lead === 'change master'
              ? 'The Change Master: it handles everything inside this change and hands what lies outside it to the Workspace Master'
              : 'The Workspace Master: it sees the whole workspace and delegates to the Change Masters and to new sessions'}${lead === 'change master' ? ` · ${titleTooltip}` : ''}`}>
            {#if lead === 'change master'}
              <span class="hl-lead-role"><Icon name="target" size={11} stroke={2.2} /><span class="hl-lead-text">{lead}</span></span>
              <span class="hl-lead-change">{headTitle}</span>
            {:else}
              <Icon name="workflow" size={13} stroke={2.2} /><span class="hl-lead-text">{lead}</span>
            {/if}
          </span>
          <!-- What the lead launched folds from this same line; its rows open in the strip under the header. A session
               that is not a lead keeps its groups in the strip. -->
          <LaunchedSessions workspaceMaster={session} part="toggle" bind:open={launchedOpen} />
        {/if}
        {#if stage}
          <h2 class="hl-stage-heading"><Chip variant="tag" title={session.title}><Icon name="layers" size={12} />{stage}</Chip>{#if session.openspec?.subject}<span class="hl-stage-subject">{stripSubjectOwners(session.openspec.subject)}</span>{/if}</h2>
        {:else if lead}
          <!-- A lead is named by its badge, which carries its name: nothing else on this row. -->
        {:else if renaming}
          <Input value={renameText} oninput={(event) => (renameText = event.currentTarget.value)} onkeydown={(event) => { if (event.key === 'Enter') void saveRename(); if (event.key === 'Escape') renaming = false; }} onblur={saveRename} aria-label="Session name" class="hz-scope-input" />
        {:else}
          {#if session.emoji}<span class="hl-title-emoji" aria-hidden="true">{session.emoji}</span>{/if}
          <h2 class="hl-session-title" ondblclick={() => { if (isSide) return; renaming = true; renameText = session.title; }} title={titleTooltip}>{headTitle}</h2>
          {#if !isSide}<IconButton bare action="edit" size="sm" class="hl-title-edit hl-reveal" label="Rename this session" onclick={() => { renaming = true; renameText = session.title; }} />{/if}
        {/if}
        {#if recovery}<Chip variant="tag" title={recovery.title}><Icon name={recovery.tone === 'error' ? 'triangle-alert' : 'rotate-cw'} size={11} /> {recovery.label}</Chip>{/if}
        {#if session.state === 'needs'}<Chip variant="tag" tone="warn"><Icon name="circle-alert" size={12} />needs you</Chip>{/if}
        <span class="grow"></span>
        {#if store.reviewChat?.sessionId !== session.id || session.state === 'running'}<PlanChip />{/if}
        <div class="hl-head-chips">
          {#if reviewOf && store.reviewChat?.sessionId === session.id}
            <IconButton bare size="sm" action="open-session" label="Open this session in the Workspace tab" onclick={() => store.openReviewSession(session.scopeId, session.id)} />
          {:else if reviewOf}
            <Button class="hl-opt" size="sm" quiet title={`Open ${reviewOf.repo}#${reviewOf.number} in PR Reviews: its diff, comments and findings`} onclick={() => store.openReview(reviewOf!.id)}>
              <Icon name="git-pull-request" size={12} />{reviewOf.repo.split('/').pop()} #{reviewOf.number}
            </Button>
          {/if}
          {#if continuedFrom}
            <Button class="hl-opt" size="sm" quiet title={`Open ${continuedFrom.title}, the session this one continues`} onclick={() => void store.selectSession(continuedFrom.id)}>
              <Icon name="handoff" size={12} />Continued from {continuedFrom.title}
            </Button>
          {/if}
          {#if session.branch && (branchLink || session.branch !== workspaceBranch)}
            {#if branchLink}
              <!-- The branch has a pull request: the quiet chip becomes a link to it, with the PR marker beside the name. -->
              <button type="button" class="hl-chip hl-chip-quiet hl-branch hl-branch-link" data-tip={branchLink.title} aria-label={branchLink.title}
                onclick={() => void openExternal(branchLink.url)}>
                <Icon name="git-branch" size={12} /><span class="hl-chip-text hl-branch-text">{session.branch}</span>
                <span class="hl-branch-pr"><Icon name="git-pull-request" size={11} />{branchLink.marker}</span>
              </button>
            {:else}
              <Chip quiet class="hl-branch" title={`Branch ${session.branch}`}><Icon name="git-branch" size={12} /><span class="hl-chip-text hl-branch-text">{session.branch}</span></Chip>
            {/if}
          {/if}
          {#if totalUsd(session.costUsd, session.credits) > 0}<button type="button" class="hl-chip hl-chip-quiet hl-cost hl-cost-button" data-tip="What this session spent. Click for the breakdown, turn by turn" aria-expanded={!!store.costPanels[session.id]}
              onclick={() => store.toggleCostPanel(session.id, !!store.costPanels[session.id])}>{fmtUsd(totalUsd(session.costUsd, session.credits))}</button>{/if}
          <UsageChip {session} />
        </div>
        <div class="hz-head-actions">
          {#each reviewJira as link (link.key)}
            <IconButton quiet icon="jira" label={link.label} title={link.title} onclick={() => void openExternal(link.url)} />
          {/each}
          <!-- Shown while the pointer or the keyboard is on the header; their room is kept, so nothing shifts. -->
          <span class="hl-reveal hl-reveal-group" class:hl-reveal-on={findOpen}>
          <IconButton quiet icon="search" label={keyHint('Find in session (Ctrl+F)')} active={findOpen} onclick={() => (findOpen ? closeFind() : openFind())} />
          {#if !store.remote}
            <IconButton quiet action="copy" label="Copy session ID" onclick={() => void copySessionId()} />
          {/if}
          {#if !isSide}<IconButton quiet icon="eraser" label="Clear…" onclick={() => (clearOpen = true)} />{/if}
          {#if canSide}
            <IconButton quiet action="side-chat" label={hasSide ? 'Open the side chat of this session' : 'New side chat: a discardable copy of this session, beside it'} onclick={openSideChat} />
          {/if}
          </span>
          {#if isSide}
            <span class="ws-head-menu">
              <IconButton quiet icon="more" label="More for this side chat" expanded={menu} onclick={() => (menu = !menu)} />
              {#if menu}
                <Menu>
                  <MenuItem action="keep" title="Move it to the workspace's sessions, as a normal session" onclick={() => { menu = false; void (store.sideHost?.keepSideChat(session.sideOf ?? '')); }}>
                    Keep as a normal session
                  </MenuItem>
                  <MenuItem action="side-chat" onclick={() => { menu = false; void startSideChat(false); }}>
                    New side chat from the main session
                  </MenuItem>
                  <MenuItem action="side-chat" onclick={() => { menu = false; void startSideChat(true); }}>
                    Start blank side chat
                  </MenuItem>
                  <MenuItem action="discard" onclick={() => { menu = false; void (store.sideHost?.discardSideChat(session.sideOf ?? '')); }}>
                    Discard side chat
                  </MenuItem>
                </Menu>
              {/if}
            </span>
          {/if}
          <!-- What is left after Copy link and Clear: a lead has only the backend switch; nothing left, no menu. -->
          {#if !isSide && (!lead || (switchTarget && !store.remote))}
          <span class="ws-head-menu">
            <IconButton quiet icon="more" label={lead ? 'Switch backend' : stage ? 'Archive or delete session' : 'Rename, archive or delete'} expanded={menu} onclick={() => (menu = !menu)} busy={!!actionBusy} />
            {#if menu}
              <Menu>
                {#if !lead && !stage}
                  <MenuItem action="edit" onclick={() => { menu = false; renaming = true; renameText = session.title; }}>
                    Rename…
                  </MenuItem>
                {/if}
                {#if switchTarget && !store.remote}
                  <MenuItem disabled={session.state === 'running' || session.state === 'needs'}
                    title={session.state === 'running'
                      ? 'Stop the running turn first: the session moves once nothing is running.'
                      : session.state === 'needs' ? 'Answer the pending question first.' : `Move this session to ${switchTarget.label}: it keeps its chat, and its next turn runs there`}
                    onclick={() => { menu = false; switchOpen = true; }}>
                    <Icon name="handoff" size={14} />Switch this session to {switchTarget.label}
                  </MenuItem>
                {/if}
                {#if !lead}
                  <MenuItem action="archive" onclick={archive}>
                    Archive
                  </MenuItem>
                {/if}
                {#if canSide && !lead}
                  <MenuItem action="side-chat" onclick={() => { menu = false; void startSideChat(true); }}>
                    Start blank side chat
                  </MenuItem>
                {/if}
                {#if !lead}
                  <MenuItem action="delete" onclick={remove}>
                    Delete…
                  </MenuItem>
                {/if}
              </Menu>
            {/if}
          </span>
          {/if}
        </div>
      </div>
      {#if head}{@render head(session)}{/if}
      <!-- What a lead launched, in a strip under the header. A session that launched nothing adds no row. -->
      {#if (headSessions && (lead ? launchedOpen && headSessions.launched > 0 : headSessions.launched > 0)) || subagentGroups.length > 0}
        <div class="hl-head-sessions">
          {#if lead && launchedOpen && headSessions && headSessions.launched > 0}<LaunchedSessions workspaceMaster={session} part="list" bind:open={launchedOpen} />{:else if !lead && session?.kind === 'workspace-master' && headSessions && headSessions.launched > 0}<LaunchedSessions workspaceMaster={session} />{/if}
          {#if subagentGroups.length > 0}<SubagentSessions rows={subagentGroups} onjump={(childId) => void jumpToSubagent(childId)} bind:open={subagentsOpen} />{/if}
        </div>
      {/if}
      <!-- Beside a diff the room is for the conversation: a plan shows there only while it is being worked on. -->
      {#if store.reviewChat?.sessionId !== session.id || session.state === 'running'}<PlanPanel />{/if}
    {:else}
      <div class="hz-id"><h2>{store.chatLoad === 'loading' ? scope?.label ?? '' : 'No session selected'}</h2></div>
    {/if}
  </div>

  <div class="ws-messages-wrap">
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div class="ws-messages" bind:this={scroller} onscroll={onScroll}
      onmouseup={(event) => { if (scrollbarDrag) { scrollbarDrag = false; endReaderScroll(); } captureSelection(); }}
      ontogglecapture={() => (layoutTick += 1)}
      onmousedown={(event) => {
        quotePos = null;
        const target = event.target as HTMLElement | null;
        // The scrollbar (and the empty track beside the thread) is pressed on the scroller itself: dragging it is the
        // reader's own scroll, so reaching the bottom follows again and a short drag settles back.
        if (target === scroller) { scrollbarDrag = true; noteReaderScroll(); }
        if (isHistoryPress(target)) pauseFollow();
      }}
      onwheel={(event) => { if (!event.ctrlKey && event.deltaY !== 0) noteReaderScroll(); }}
      ontouchstart={() => noteReaderScroll()}
      ontouchmove={() => noteReaderScroll()}
      onkeydown={(event) => { if (READER_SCROLL_KEYS.has(event.key)) noteReaderScroll(); }}
      role="log" aria-label="Conversation">
    {#if draft}
      <div class="hl-thread">
        <div class="ws-faint small hl-draft-note">
          The first message starts the session{scope?.kind === 'repo' ? ' in the app\'s clone' : ' in the folder'}. Ask for anything: explore, change code, run tests, debug.
        </div>
      </div>
    {:else if visibleTimeline.length === 0 && !liveText && store.chatLoad === 'loading'}
      <!-- Not read yet, so not known to be empty: the loader below waits over the thread. -->
    {:else if visibleTimeline.length === 0 && !liveText}
      <div class="hl-empty" style="height:auto;padding:30px 10px">
        <Card variant="empty">
          {#if store.chatLoad === 'failed'}
            <h2>Could not load this conversation</h2>
            <p>Check that the engine is running, then try again. <Button onclick={() => void store.refreshChat()}>Try again</Button></p>
          {:else if clearedAt}
            <h2>View cleared</h2>
            <p>The conversation is still there; this view only hides it. <Button onclick={showCleared}>Show it again</Button></p>
          {:else if firstStart && lead === 'workspace-master'}
            <h2>What do you want to change?</h2>
            <p>Say it in your own words below. Your Workspace Master plans it with you before any code is written.</p>
          {:else if lead === 'workspace-master' || lead === 'change master'}
            <div class="hl-empty-lead">
              <h2>Start the conversation</h2>
              <p class="hl-empty-scope">{lead === 'change master'
                ? `Your Change Master owns ${leadChange ? `${leadChange} ` : 'this change '}end to end: its proposal, specs, tasks, stages and sessions. It tells you where the change stands and what comes next, and hands anything outside the change to the Workspace Master.`
                : `Your Workspace Master looks after the whole workspace: it sees every ${scope?.openspec ? 'change and session' : 'session'}, tells you where the work stands,${scope?.openspec ? ' delegates each change to its Change Master,' : ''} and starts ${scope?.openspec ? 'new changes or sessions across its repos' : 'sessions in this folder'}.`}</p>
              <p class="hl-empty-try">Things you can ask it</p>
              {#if session}
                <ul class="hl-empty-asks" aria-label="Things you can ask it">
                  <SuggestedPrompts {session} onSend={(text) => send(text, [])} variant="card" examples={leadExamples} />
                </ul>
              {/if}
            </div>
          {:else}
            <h2>Start the conversation</h2>
            <p>Describe the task. Use the pickers below to choose the persona, model and effort.</p>
          {/if}
        </Card>
      </div>
    {:else}
      <div class="hl-thread">
        {#if clearedAt}
          <div class="ws-faint small" style="text-align:center">Earlier messages are hidden. <Button size="sm" onclick={showCleared}>Show them</Button></div>
        {/if}
        {#snippet noticeTurns(group: NotificationGroup)}
          {#each group.turns as turn, index (turn.notice.id)}
            {@const thoughts = turn.work.filter((step) => (step.kind === 'thinking' || step.kind === 'assistant') && step.text.trim() && !isQuietReply(step.text))}
            {@const tools = turn.work.filter((step) => step.kind === 'tool')}
            <div class="hl-notice" class:hl-notice-more={index > 0}>
              <div class="hl-user-text hl-notice-text"><Markdown text={turn.notice.text} history agentLinks /></div>
              {#if turn.work.length}
                <details class="hl-notice-work" ontoggle={() => (layoutTick += 1)}>
                  <summary>How the agent handled it{tools.length ? ` · ${tools.length} tool call${tools.length === 1 ? '' : 's'}` : ''}{thoughts.length ? '' : ' · no reasoning recorded'}</summary>
                  {#each turn.work as step (step.id)}
                    {#if (step.kind === 'thinking' || step.kind === 'assistant') && step.text.trim()}
                      {#if isQuietReply(step.text)}
                        <div class="ws-faint small hl-notice-quiet">Replied: nothing to tell you.</div>
                      {:else}
                        <div class="hl-notice-step" class:hl-notice-thought={step.kind === 'thinking'}>
                          <span class="hl-notice-label">{step.kind === 'thinking' ? 'Reasoning' : 'Note'}</span>
                          <Markdown text={step.kind === 'assistant' ? stripLeakedToolCalls(step.text) : step.text} history agentLinks />
                        </div>
                      {/if}
                    {:else if step.kind === 'tool'}
                      <ToolCard item={step} root={toolRoot} />
                    {/if}
                  {/each}
                </details>
              {/if}
            </div>
          {/each}
        {/snippet}
        {#snippet timelineItem(item: TimelineItem)}
          <div class="hl-find-item" data-find-id={item.id}>
          {#if item.kind === 'user' && item.from && item.sender && !cancelledFor(item.id)}
            {@const group = notified.groups.get(item.id)}
            <SessionTalk heard={item} {group} open={!!openedMsgs[item.id]} onToggle={() => toggleMsg(item.id)} row={timelineItem}>
              {#snippet more()}
                {#if group}{@render noticeTurns(group)}
                {:else}
                  <PromptText markdown history text={item.text} attachments={item.attachments ?? []} />
                  {#if item.attachments?.length}<AttachmentChips files={item.attachments} />{/if}
                {/if}
                <div><Button size="sm" action="quote" onclick={() => quoteInPrompt(item.text, 'agent', item.id)}>Quote in prompt</Button></div>
              {/snippet}
            </SessionTalk>
          {:else if item.kind === 'user' && (item.from === 'hook' || (item.from === 'app' && !item.sender)) && !cancelledFor(item.id)}
            <AutoMessage text={item.text} from={item.from} open={!!openedMsgs[item.id]} onToggle={() => toggleMsg(item.id)} onQuote={() => quoteInPrompt(item.text, 'agent', item.id)} />
          {:else if item.kind === 'user'}
            {@const cancelledId = cancelledFor(item.id)}
            <div class="ws-msg-user hl-has-actions" class:hl-msg-other={!!item.from} data-prompt-id={item.from ? undefined : item.id}>
              <div class="ws-bubble {item.from && !openedMsgs[item.id] ? 'ws-bubble-folded' : ''} {cancelledId ? 'ws-bubble-cancelled' : ''} {item.from === 'workspace-master' ? 'ws-bubble-workspace-master' : item.from === 'session' ? 'ws-bubble-agent' : item.from === 'app' ? 'ws-bubble-report' : ''}">
                {#if cancelledId}<span class="ws-msg-label">cancelled</span>{/if}
                {#if item.quotes?.length && !item.from}
                  {@render sentQuotes(item.quotes.map(messageQuote), item.id)}
                {/if}
                {#if item.from}
                  {@const folded = !openedMsgs[item.id]}
                  {@const group = notified.groups.get(item.id)}
                  <div class="hl-fold-head">
                    <button type="button" class="hl-fold-toggle" aria-expanded={!folded} title={group ? (folded ? 'Show the notifications and what the agent did with them' : 'Fold the notifications') : folded ? 'Show the whole message' : 'Fold the message'} onclick={() => toggleMsg(item.id)}>
                      <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={12} />
                    </button>
                    <MessageFrom from={item.from} sender={item.sender} {group} />
                    {#if folded && (!group || group.count === 1)}
                      <button type="button" class="hl-fold-preview" title="Show the whole message" onclick={() => toggleMsg(item.id)}>{preview(item.text)}</button>
                    {/if}
                  </div>
                  {#if !folded && group}
                    {@render noticeTurns(group)}
                  {:else if !folded}
                    <div class="hl-user-text" class:hl-struck={cancelledId}><PromptText markdown history text={item.text} attachments={item.attachments ?? []} /></div>
                  {/if}
                {:else if store.rewindEditing === item.id}
                  <div class="hl-rewind-edit">
                    <Textarea bind:value={rewindText} autosize minRows={2} aria-label="Edit this prompt"
                      onkeydown={(event) => { if (event.key === 'Escape') store.cancelRewindEdit(); }} />
                    <Pickers />
                    <div class="hl-rewind-bar">
                      <span class="ws-faint small">Sending rewinds the session to before this prompt.</span>
                      <Button size="sm" onclick={() => store.cancelRewindEdit()}>Cancel</Button>
                      <Button size="sm" variant="primary" action="undo" disabled={!rewindText.trim() && !item.quotes?.length} onclick={() => store.askRewind(item.id, rewindText, item.attachments ?? [], item.quotes ?? [])}>Rewind…</Button>
                    </div>
                  </div>
                {:else if item.text.trim() || !item.quotes?.length}
                  <div class="hl-user-text" class:hl-struck={cancelledId}><PromptText markdown history text={item.text} attachments={item.attachments ?? []} /></div>
                {/if}
                {#if item.attachments?.length && !item.from}
                  <div class="hl-chips">
                    <AttachmentChips files={item.attachments} />
                  </div>
                {/if}
                {#if cancelledId}
                  <div class="hl-cancelled-actions">
                    <Button size="sm" onclick={() => editAndResend(item)}>
                      <Icon name="pencil" size={12} />Edit and resend
                    </Button>
                    <Button size="sm" onclick={() => void deleteCancelled(item.id, cancelledId)}>
                      <Icon name="trash" size={12} />Delete
                    </Button>
                  </div>
                {/if}
              </div>
              <IconButton bare action="quote" label="Quote in prompt" class="hl-msg-quote" onclick={() => quoteInPrompt(item.text, item.from ? 'agent' : 'you', item.id)} />
              {#if !item.from && !cancelledId && canRewind}
                <IconButton bare action="edit" label="Edit this prompt and rewind the session to it" class="hl-msg-quote" onclick={() => { rewindText = item.text; store.startRewindEdit(item.id); }} />
              {/if}
            </div>
          {:else if item.kind === 'assistant'}
            {@const detailsOpen = detailsId === item.id}
            <!-- The same pair top and bottom: a long reply is far from its first line, and both ends are a place to
                 quote it or ask what it ran with. Both rows are the one control. -->
            {#snippet replyActions(row: 'top' | 'bottom')}
              <IconButton bare action="quote" label="Quote in prompt" class="hl-msg-quote" onclick={() => quoteInPrompt(stripLeakedToolCalls(item.text), 'agent', item.id)} />
              <IconButton bare icon="info" label={detailsOpen ? 'Hide what this reply ran with and cost' : 'What this reply ran with, and what it cost'}
                class="hl-msg-quote" expanded={detailsOpen}
                onclick={() => { detailsId = detailsOpen ? null : item.id; detailsFrom = row; }} />
              {#if finalReplies.has(item.id)}
                <IconButton bare icon="thumbs-up" label={item.rating === 1 ? 'Take back your thumbs up' : 'Good reply (the Cost page compares setups by this)'} class="hl-msg-quote"
                  pressed={item.rating === 1} active={item.rating === 1} onclick={() => rate(item.id, item.rating === 1 ? 0 : 1)} />
                <IconButton bare icon="thumbs-down" label={item.rating === -1 ? 'Take back your thumbs down' : 'Bad reply (the Cost page compares setups by this)'} class="hl-msg-quote"
                  pressed={item.rating === -1} active={item.rating === -1} onclick={() => rate(item.id, item.rating === -1 ? 0 : -1)} />
              {/if}
              {#if item.original}
                <IconButton bare icon="eye" label={originalsOpen[item.id] ? 'Show the rewritten answer' : `An agentic hook (${(item.rewrittenBy ?? []).join(', ')}) rewrote this answer: show what the agent wrote`}
                  class="hl-msg-quote" pressed={!!originalsOpen[item.id]}
                  onclick={() => (originalsOpen = { ...originalsOpen, [item.id]: !originalsOpen[item.id] })} />
              {/if}
            {/snippet}
            {#if isQuietReply(item.text)}
              <div class="ws-faint small hl-quiet-reply">Nothing to tell you.</div>
            {:else}
            <div class="hl-msg hl-msg-copilot hl-has-actions" use:measureReply={item.id}>
              <!-- A tool call the model wrote out as text is not part of the answer: the engine recovers or re-asks it. -->
              {#if item.original && originalsOpen[item.id]}
                <div class="ws-faint small hl-original-label"><Icon name="eye" size={11} /> What the agent wrote, before {(item.rewrittenBy ?? ['a hook']).join(', ')} rewrote it</div>
                <RichMessage text={stripLeakedToolCalls(item.original)} sessionId={store.sessionId} tail={replyTail(item)} agentLinks />
              {:else}
                <RichMessage snapshots={item.statusSnapshots} text={stripLeakedToolCalls(item.text)} sessionId={store.sessionId} tail={replyTail(item)} agentLinks />
              {/if}
              <div class="hl-msg-actions hl-msg-actions-top" class:panel-open={detailsOpen && detailsFrom === 'top'}>
                {@render replyActions('top')}
                {#if detailsOpen && detailsFrom === 'top'}<MessageDetails {item} from="top" />{/if}
              </div>
              <div class="hl-msg-actions hl-msg-actions-bottom" class:panel-open={detailsOpen && detailsFrom === 'bottom'}>
                {@render replyActions('bottom')}
                {#if detailsOpen && detailsFrom === 'bottom'}<MessageDetails {item} from="bottom" />{/if}
              </div>
            </div>
            {/if}
            {#each refsAfter.get(item.id) ?? [] as block, blockIndex (blockIndex)}<RichRefs {block} />{/each}
            {#if relatedAfter.get(item.id)}<RelatedSessions refs={relatedAfter.get(item.id)!} />{/if}
          {:else if item.kind === 'thinking'}
            <Thinking id={item.id} text={item.text} />
          {:else if item.kind === 'tool'}
            <ToolCard {item} root={toolRoot} />
          {:else if item.kind === 'question' && !pendingAskIds.has(item.question.id) && !askCards.askSkip.has(item.id)}
            {#if session}
              {@const asked = askFor(item.id)}
              {#key `${session.id}:${asked[0]?.batchId ?? asked[0]?.id}`}
                <AskCard sessionId={session.id} questions={asked}
                  onSave={(answers) => store.saveAnswers(answers)}
                  onSubmit={(answers) => store.submitAnswers(answers)}
                  onDecide={() => store.decideQuestions(asked)}
                  onDismiss={async () => { await store.abort(); }} />
              {/key}
            {/if}
          {:else if item.kind === 'secret' && item.request.id !== pendingSecret?.id}
            <SecretCard request={item.request}
              onSubmit={(values) => store.answerSecrets(item.request.id, values)}
              onDismiss={async () => { await store.abort(); }} />
          {:else if item.kind === 'approval'}
            <ApprovalCard approval={item.approval} root={toolRoot} onDecide={(decision) => decide(item.approval.id, decision)}
              onExplain={(why) => store.sendMessage(why, [], [], canSteer ? 'steer' : 'queue')} />
          {:else if item.kind === 'approach-run'}
            <ApproachRunCard {item} />
          {:else if item.kind === 'check-run'}
            <CheckRunCard {item} />
          {:else if item.kind === 'next'}
            <NextSteps id={item.id} steps={item.steps} />
          {:else if item.kind === 'links' && !coveredLinks.has(item.id)}
            <RelatedSessions refs={item.sessionIds.map((id) => ({ id, relation: 'linked' as const }))} note={item.note ?? 'Related sessions'} />
          {:else if item.kind === 'cancelled'}
            <div class="ws-msg-user">
              <div class="ws-bubble ws-bubble-cancelled">
                <span class="ws-msg-label">cancelled</span>
                <div class="hl-user-text hl-struck"><PromptText markdown history text={item.text} attachments={item.attachments ?? []} /></div>
                <div class="hl-cancelled-actions">
                  <Button size="sm" onclick={() => editAndResend(item)}><Icon name="pencil" size={12} />Edit and resend</Button>
                  <Button size="sm" onclick={() => store.deleteTimelineItem(item.id)}><Icon name="trash" size={12} />Delete</Button>
                </div>
              </div>
            </div>
          {:else if item.kind === 'config' && item.reason === 'apply-now' && item.changes[0]}
            {@const first = item.changes[0]}
            {@const openConfig = configOpen.has(item.id)}
            <!-- Only a deliberate Apply now writes a config item, and it puts every pick in force first: a trace in the
                 thread always means "applied now", never "waits for the next turn". -->
            <div class="ws-faint small hl-config-trace">
              <button type="button" class="hl-config-head" aria-expanded={openConfig}
                title={item.changes.length > 1 ? (openConfig ? 'Hide the other changes of this call' : 'Show every change of this call') : `A setting changed at ${new Date(item.at).toLocaleTimeString()}`}
                onclick={() => toggleConfig(item.id)}>
                <span class="hl-config-change">{configText(first)}</span>
                {#if item.changes.length > 1}
                  <span class="hl-config-more" title={`${item.changes.length - 1} more change(s) in this call`}>{openConfig ? '−' : `· +${item.changes.length - 1}`}</span>
                {/if}
                <span class="hl-config-when">· applied now</span>
              </button>
              {#if openConfig && item.changes.length > 1}
                <div class="hl-config-list">
                  {#each item.changes.slice(1) as change (change.field)}
                    <div class="hl-config-change">{configText(change)}</div>
                  {/each}
                </div>
              {/if}
            </div>
          {:else if item.kind === 'hook'}
            <HookRow {item} />
          {:else if item.kind === 'compaction'}
            <div class="ws-faint small hl-compaction">{item.rollover ? `— fresh context started${item.tokensBefore && item.tokensAfter ? ` · ${fmtTokens(item.tokensBefore)} → ${fmtTokens(item.tokensAfter)} tokens` : ''} —` : '— context compacted —'}</div>
          {:else if item.kind === 'note'}
            <div class="ws-faint small hl-compaction">{item.text}</div>
          {:else if item.kind === 'error'}
            {@const refusal = parseRefusedTurn(item.text)}
            {#if refusal}
              <!-- A refused turn: who blocked what, in a line. The agent already took another way when anything follows
                   it, so Retry stays only on the last row. The CLI's own wording is one click away. -->
              <section class="hl-refusal">
                <div class="hl-refusal-main">
                  <span class="hl-refusal-mark"><Icon name="shield-alert" size={14} /></span>
                  <div class="hl-refusal-body">
                    <div class="hl-refusal-top">
                      <span class="hl-refusal-title">{refusal.title}</span>
                      {#if visibleTimeline.at(-1)?.id === item.id && !running}
                        <Button size="sm" action="refresh" busy={retrying} disabled={retrying} onclick={retry}>Retry</Button>
                      {/if}
                    </div>
                    {#each refusal.calls as call, index (index)}
                      <div class="hl-refusal-call"><span class="hl-refusal-what">{call.call}</span>{#if call.call && call.why}<span class="hl-refusal-dash">—</span>{/if}{call.why}</div>
                    {/each}
                    <button type="button" class="hl-refusal-more" aria-expanded={!!openedMsgs[item.id]} onclick={() => toggleMsg(item.id)}>{openedMsgs[item.id] ? 'Hide details' : 'Details'}</button>
                    {#if openedMsgs[item.id]}<div class="hl-refusal-full">{item.text}</div>{/if}
                  </div>
                </div>
              </section>
            {:else}
            <div class="banner banner-error small hl-error-banner">
              <span>{item.text}</span>
              <Button size="sm" class={` ${retrying ? 'is-busy' : ''}`} disabled={retrying} onclick={retry}>
                {#if retrying}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}
                Retry
              </Button>
            </div>
            {/if}
          {/if}
          </div>
        {/snippet}

        {#each drawnEntries as entry, index (entry.kind === 'item' ? rowKey(entry.item) : `${entry.kind}:${entry.id}`)}
          {#if liveRefs.length && index + undrawn === trailingNextStart}
            {#each liveRefs as block, blockIndex (blockIndex)}<RichRefs {block} />{/each}
          {/if}
          {#if entry.kind === 'item' && entry.answer}
            <div class="hl-answer" class:after-work={entry.answer.label} data-answer>
              {@render timelineItem(entry.item)}
            </div>
          {:else if entry.kind === 'item'}
            {@render timelineItem(entry.item)}
          {:else if entry.kind === 'decision'}
            <div class="hl-find-item" data-find-id={entry.noteId}><DecisionNote decision={entry.decision} /></div>
          {:else if entry.kind === 'talk'}
            <div class="hl-find-item" data-find-id={entry.id}><SessionTalk talk={entry} answer={answers.get(entry.id)} row={timelineItem} /></div>
          {:else}
            {@const open = isOpen(entry)}
            <ChapterView chapter={entry} {open} root={toolRoot} row={timelineItem} flash={subagentFlash}
              onToggle={() => runFolds.set(entry.id, !open)} onStep={() => runFolds.set(`${entry.id}:step`, true)} />
          {/if}
        {/each}

        {#if liveRefs.length && trailingNextStart === entries.length}
          {#each liveRefs as block, blockIndex (blockIndex)}<RichRefs {block} />{/each}
        {/if}

        {#if relatedLive.length}
          <RelatedSessions refs={relatedLive} note="Related sessions" />
        {/if}

        {#if running && internalTurn && subagentsLive.length > 0}
        <!-- The turn's own stream is hidden (an app notification turn, an internal nudge), but the work it waits on is
             not: the rail shows this session as busy while it delegates, so the thread says the same thing. -->
        <div class="hl-sa-wait small" aria-live="polite">
          <Icon name="git-fork" size={12} />
          <span>{subagentsLive.length === 1 ? 'Waiting on a sub-agent' : `Waiting on ${subagentsLive.length} sub-agents`} · {subagentsLive.map((row) => row.name).slice(0, 2).join(', ')}{subagentsLive.length > 2 ? ` +${subagentsLive.length - 2}` : ''}</span>
          <Button size="sm" title="Jump to its card in this thread" onclick={() => void jumpToSubagent(subagentsLive[0]!.info.childId)}>Show</Button>
        </div>
      {/if}
      {#if running && !internalTurn && liveText}
          <div class="hl-msg hl-msg-copilot">
            <Markdown text={stripLeakedToolCalls(liveText)} streaming history agentLinks />
          </div>
        {/if}
        {#if resumable && !live}
          <div class="banner small hl-error-banner">
            <span>The app stopped while this session was working, so its last turn did not finish.</span>
            <Button size="sm" class={` ${retrying ? 'is-busy' : ''}`} disabled={retrying} title="Continue the same task from where it stopped" onclick={retry}>
              {#if retrying}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}
              Resume
            </Button>
          </div>
        {/if}
        {#if continuable && !live}
          <div class="hl-stopped">
            <span>You stopped this task.</span>
            <Button size="sm" icon="play" busy={retrying} disabled={retrying} title="Go on from where it stopped" onclick={retry}>Continue</Button>
          </div>
        {/if}
      </div>
    {/if}
    </div>
    {#if !draft && visibleTimeline.length === 0 && !liveText && store.chatLoad === 'loading'}
      <div class="hl-chat-loading"><EngineLoading pane status="Loading the session…" /></div>
    {/if}
    {#if !draft && store.chatUpdating}<div class="hl-chat-updating" role="status">Updating…</div>{/if}
    {#if findOpen}
      <FindBar bind:query={findQuery} bind:el={findInput} index={findIndex} total={findHits.length} onstep={stepFind} onclose={closeFind} />
    {/if}
    {#if promptMarks.length > 1}
      <PromptRail marks={promptMarks} offsets={markOffsets} content={threadHeight} active={activeMark}
        scrollTop={scrollTop} view={threadView} onJump={jumpToPrompt} />
    {/if}
    {#if !draft && showJumpToLatest(distanceFromEnd, visibleTimeline.length > 0 || !!liveText, follow)}
      <Button class="hl-jump-latest" icon="arrow-down" onclick={jumpToLatest}
        title={running ? 'Scroll to the bottom and keep up with the agent' : 'Scroll to the latest message'}>
        {running ? 'Follow the agent' : 'Latest'}
      </Button>
    {/if}
  </div>

  <QuoteSelectionBar pos={quotePos} value={pendingQuote} onQuote={takeQuote}>
    {#snippet extra()}
      {#if canSide && !isSide}
        <Button size="sm" action="quote" title="Ask about the selected text in a side chat: a discardable conversation that does not touch this session"
          onmousedown={(event: MouseEvent) => event.preventDefault()} onclick={takeSideQuote}>Quote in new side chat</Button>
      {/if}
    {/snippet}
  </QuoteSelectionBar>

  <div class="hl-composer-wrap">
    {#if strip}<LiveStrip thought={strip.thought} label={strip.label} elapsedMs={liveMs} />{/if}
    {#if pendingAsk && session}
      <div class="hl-ask-pinned">
        {#key `${session.id}:${pendingAsk[0].batchId ?? pendingAsk[0].id}`}
          <AskCard sessionId={session.id} questions={pendingAsk}
            onSave={(answers) => store.saveAnswers(answers)}
            onSubmit={(answers) => store.submitAnswers(answers)}
            onDecide={() => store.decideQuestions(pendingAsk)}
            onDismiss={async () => { await store.abort(); }} />
        {/key}
      </div>
    {/if}
    {#if pendingSecret}
      <div class="hl-ask-pinned">
        {#key `${session?.id ?? ''}:${pendingSecret.id}`}
          <SecretCard request={pendingSecret}
            onSubmit={(values) => store.answerSecrets(pendingSecret.id, values)}
            onDismiss={async () => { await store.abort(); }} />
        {/key}
      </div>
    {/if}
    {#if store.queueItems.length > 0 && !draft}
      <div class="hl-queue" aria-label="Queued messages">
        <div class="hl-queue-head">
          <button type="button" class="hl-queue-toggle" aria-expanded={queueOpen} aria-controls="hl-queue-list"
            title={queueOpen ? 'Show only the message that runs next' : `Show all ${store.queueItems.length} queued messages`}
            onclick={() => (queueOpen = !queueOpen)}>
            <Icon name={queueOpen ? 'chevron-down' : 'chevron-right'} size={12} />
            <span class="hl-queue-title"><Icon name="list-checks" size={12} /> {queueTitle}</span>
            {#if !queueOpen && store.queueItems.length > 1}
              <span class="hl-queue-more">· {store.queueItems.length - 1} more</span>
            {/if}
          </button>
          <span class="hl-queue-hint ws-faint" title={queueNote}>{queueNote}</span>
        </div>
        <div class="hl-queue-list" id="hl-queue-list" role="list" aria-label="Queued messages" bind:this={queueList}
          class:scrolling={queueOpen && queueRowHeight > 0 && store.queueItems.length > QUEUE_ROWS}
          style={queueOpen && queueRowHeight ? `max-height:${queueRowHeight * QUEUE_ROWS}px` : ''}
          onscroll={updateQueueStick} ondragover={(event) => setQueueEdge(queueEdgeAt(event))} ondragleave={leaveQueueList}>
        {#each (queueOpen ? store.queueItems : store.queueItems.slice(0, 1)) as item, index (item.clientId ?? item.id)}
          <div class="hl-queue-item" role="listitem" class:dragging={queueDrag === item.id}
            class:drop-before={queueMark(item.id) === 'before'} class:drop-after={queueMark(item.id) === 'after'}
            ondragover={(event) => overQueue(event, item.id)}
            ondragleave={(event) => leaveQueue(event, item.id)}
            ondrop={(event) => { event.preventDefault(); void dropQueued(); }}>
            {#if editingId === item.id}
              <Textarea bind:value={editingText} rows={2} aria-label="Edit the queued message" onkeydown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void saveEdit(item); }
                  if (event.key === 'Escape') editingId = null;
                }} class="hl-queue-edit" />
              <span class="hl-queue-actions">
                <Button size="sm" title="Save the edit" onclick={() => void saveEdit(item)}>
                  {#if queueBusy === item.id}<Spinner size={10} />{:else}<Icon name="save" size={12} />{/if} Save
                </Button>
                <Button size="sm" title="Cancel" aria-label="Cancel editing" onclick={() => (editingId = null)}><Icon name="x" size={12} /></Button>
              </span>
            {:else}
              <button type="button" class="hl-queue-grip" draggable="true" title={keyHint('Drag to reorder · Alt+↑ / Alt+↓')}
                aria-label={gripLabel(item, index)}
                ondragstart={(event) => startQueueDrag(event, item)} ondragend={endQueueDrag}
                onkeydown={(event) => void nudgeQueued(event, item.id, index)}>
                <Icon name="grip" size={12} />
              </button>
              <span class="hl-queue-body">
                <span class="hl-queue-text" title={item.text}><PromptText text={item.text || (item.quotes ?? []).map((quote) => messageQuote(quote).note || messageQuote(quote).text).join(' · ')} attachments={item.attachments ?? []} /></span>
                <!-- The prompt keeps the pictures it was queued with: the same chips the transcript draws for a sent one,
                     so a screenshot waiting for the turn to end is recognisable at a glance (the inline #n stays in the text). -->
                {#if item.attachments?.length}
                  <span class="hl-chips hl-queue-files"><AttachmentChips files={item.attachments} /></span>
                {/if}
              </span>
              <span class="hl-queue-actions">
                {#if item.steering}
                  {#if !allSteering}<span class="hl-queue-hint ws-faint">Read after the current step</span>{/if}
                {:else if canSteer}
                  <Button size="sm" class="hl-queue-send" title="Steer: add this message to the running turn without stopping it" onclick={() => void steerQueued(item)}>
                    {#if queueBusy === item.id}<Spinner size={10} />{:else}<Icon name="steer" size={12} />{/if} Steer
                  </Button>
                {:else}
                  <Button size="sm" class="hl-queue-send" title="Send now: Copilot cannot steer a running turn, so this interrupts it and sends the message as the next one" onclick={() => void steerQueued(item)}>
                    {#if queueBusy === item.id}<Spinner size={10} />{:else}<Icon name="zap" size={12} />{/if} Send now
                  </Button>
                {/if}
                <IconButton action="edit" label="Edit this message" onclick={() => startEdit(item)} />
                <IconButton icon="x" label="Remove from the queue" onclick={() => void removeQueued(item)} />
              </span>
            {/if}
          </div>
        {/each}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="hl-queue-tail" class:drop-end={!!queueDrop && 'end' in queueDrop}
          ondragover={(event) => overQueueEnd(event)} ondrop={(event) => { event.preventDefault(); void dropQueued(); }}></div>
        </div>
        <div class="hl-sr" role="status" aria-live="polite">{queueMoved}</div>
      </div>
    {/if}
    {#if !draft && footerBack}
      <div class="hl-return-row">
        <Button size="sm" icon="arrow-left" class={`hl-return ${footerBack.role === 'workspace-master' ? 'orch' : footerBack.role === 'change master' ? 'master' : ''}`}
          aria-label={footerBackLabel} title={`Back to ${footerBack.session.title}`} onclick={returnFromFooter}>
          {#if footerBack.role}<Icon name={footerBack.role === 'change master' ? 'target' : 'workflow'} size={12} />{/if}
          <span>{footerBackLabel}</span>
        </Button>
      </div>
    {/if}
    <ModelSwitchDialog />
    <RewindDialog />
    {#if session}
      <ClearSessionDialog open={clearOpen} title={session.title} {historyNote}
        launchedCount={launchedAlive.length} subagentCount={subagentsAlive.length}
        onClearView={clearVisually} onForget={(options) => void clearAndForget(options)} onCancel={() => (clearOpen = false)} />
      <BackendSwitchDialog open={switchOpen} {session} onClose={() => (switchOpen = false)} />
    {/if}
    {#snippet composerControls()}
      <Pickers />
    {/snippet}
    <!-- A waiting question takes the composer's place: it is the one thing to reply to, so the prompt box that would
         only tell the reader to answer elsewhere is not drawn. -->
    {#if !pendingAsk}
      <!-- Suggested prompts are for a session with nothing in it (no history, or a view the user cleared): once the
           conversation has started, the replies' own next steps lead on. A clean lead lists them in its empty card's
           "Things you can ask it" list instead. -->
      {#if !draft && session && scope?.openspec && store.chatLoad === 'ready' && visibleTimeline.length === 0 && !liveText && !(lead && !clearedAt)}
        <SuggestedPrompts {session} onSend={(text) => send(text, [])} />
      {/if}
      {#if draft}<StageDraftMarker />{:else if session && !store.side}<CostHintLine sessionId={session.id} {running} oncompact={() => void compactNow()} />{/if}
      {#key draft ? `new:${store.scopeId}` : `session:${store.sessionId}`}
        <Composer bind:this={composerBox} busy={running && !draft} canInterrupt={session?.backend === 'copilot'} {canSteer} draft={messageDraft(draft ? null : store.sessionId, store.scopeId)}
          scopeId={store.scopeId} sessionId={draft ? null : store.sessionId}
          placeholder={firstStart && lead === 'workspace-master' ? 'For example: let people reset their password by email' : draft ? 'Describe the task to start the session… type / to reference files, branches and more' : 'Message the agent… type / to reference files, branches, attachments and more'}
          controls={composerControls} meta={metricsBar}
          onSend={send} onStop={stop} />
      {/key}
    {/if}
    {#if store.waitingCount > 0 || store.steering.length > 0}
    <!-- The queue says its own count above the box (hl-queue-title), so this strip only carries what nothing else does. -->
    <div class="hl-metrics">
      {#if store.waitingCount > 0}<span class="warn">{store.waitingCount} waiting for you</span>{/if}
      {#if store.steering.length > 0}<span>{store.steering.length} steering</span>{/if}
    </div>
    {/if}
  </div>
</div>

{#snippet sentQuotes(quotes: MessageQuote[], itemId: string)}
  <!-- What the user quoted, each passage with their note under it, above what they wrote: the note reads as being about
       the passage it sits under. -->
  <ol class="hl-sent-quotes" aria-label="Quotes in this message">
    {#each quotes as quote, index (index)}
      {@const shown = quoteLabel(quote.text)}
      <li class="hl-sent-quote" class:is-file={shown.file || shown.artifact}>
        <Button quiet size="sm" class={`hl-sent-quote-go${shown.file ? ' is-path' : ''}`} icon={quoteIcon(quote)}
          title="Go to what this quotes" onclick={() => openQuote(quote, itemId)}><span class="hl-sent-quote-text">{shown.label}</span></Button>
        {#if quote.note}<div class="hl-sent-quote-note">{quote.note}</div>{/if}
      </li>
    {/each}
  </ol>
{/snippet}

{#snippet metricsBar()}
  <div class="hl-meta">
    <Popover bind:open={detailsOpen} label="Session details" align="end" class="hl-metrics-pop">
      {#snippet trigger({ open, toggle })}
        <button type="button" class="hl-meta-ctx" aria-expanded={open} aria-label="Token and session details" title={contextPct !== null ? `Context window: ${fmtTokens(metrics.contextTokens)} of ${fmtTokens(metrics.contextWindow ?? 0)} tokens in use. Click for details` : 'Tokens in the context window. Click for details'} onclick={toggle}>
          {#if compacting}
            <span class="hl-compacting" role="status"><Spinner size={11} /> Compacting…</span>
          {:else if contextPct !== null}
            <span>{contextPct}%</span><span class="hl-ctx"><i style={`width:${contextPct}%`}></i></span><span>{fmtTokens(metrics.contextTokens)}/{fmtTokens(metrics.contextWindow ?? 0)}</span>
          {:else}
            <span class="hl-ctx-fill">ctx {fmtTokens(metrics.contextTokens)}</span>
          {/if}
        </button>
      {/snippet}
      <dl class="hl-metrics-facts">
          <dt>In</dt><dd>{fmtTokens(metrics.inputTokens)}</dd>
          <dt>Out</dt><dd>{fmtTokens(metrics.outputTokens)}</dd>
          <dt>Cached</dt><dd>{fmtTokens(metrics.cacheReadTokens)}</dd>
          <dt>Compactions</dt><dd>{metrics.compactions}</dd>
          {#if !draft && session?.skillsUsed?.length}
            <dt>Skills</dt><dd title={session.skillsUsed.join(', ')}>{session.skillsUsed.length}</dd>
          {/if}
        </dl>
      <div class="hl-compact-box">
        {#if session && !draft}
          <div class="hl-smart">
            <Switch checked={smartCompactOn} label="Smart compact" text="Smart compact" onchange={(next) => void store.setSmartCompact(session.id, next)} />
            <p>{smartCompactOn ? 'Drops old tool output or starts a fresh context when that costs less. Decisions, recent messages and skills carry over, and the chat here stays.' : 'Off: the context only shrinks when you compact it.'}</p>
          </div>
        {/if}
        <Button size="sm" action="compact" busy={compacting} disabled={!!compactBlocked} onclick={() => void compactNow()}>Compact session</Button>
        {#if compactError && compactError.id === session?.id}
          <p class:hl-compact-error={compactError.failed} role="status">{compactError.text}</p>
        {:else}
          <p>{compactBlocked ?? 'Summarizes the conversation so far to free up context. The messages here stay.'}</p>
        {/if}
      </div>
    </Popover>
  </div>
{/snippet}

<style>
  /* The thread's quiet line for the delegated work a running turn waits on (drawn even when the turn's own stream is
     hidden, so a session the rail shows as busy never reads as doing nothing). */
  .hl-sa-wait { display: flex; align-items: center; gap: 6px; margin: 2px 0 4px; color: var(--muted); }
  .hl-sa-wait :global(.hl-icon) { flex: none; }

  .hl-metrics-facts { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; margin: 0; font: var(--type-hint) var(--sans); }
  .hl-metrics-facts dt { color: var(--faint); font-size: var(--type-hint); }
  .hl-metrics-facts dd { margin: 0; text-align: right; }
  .hl-compact-box { display: grid; gap: 6px; justify-items: start; margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--hairline); }
  .hl-compact-box p { margin: 0; max-width: 26ch; font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-smart { display: grid; gap: 4px; justify-items: start; margin-bottom: 6px; }
  .hl-compact-box .hl-compact-error { color: var(--error); }
  .hl-compacting { flex: 1; display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; color: var(--muted); }

  /* A lead's header: an edge and tint in its colour, and a badge next to the title. The Workspace Master is purple, a Change Master teal. */
  .ws-chat-head.hl-head-lead {
    --lead: var(--lead-workspace-master);
    --lead-text: var(--lead-workspace-master-text);
    box-shadow: inset 3px 0 0 var(--lead);
    padding-left: 12px;
    background: linear-gradient(90deg, color-mix(in srgb, var(--lead) 18%, transparent), transparent 70%) var(--surface-field);
  }
  .ws-chat-head.hl-head-lead.master { --lead: var(--lead-master); --lead-text: var(--lead-master-text); }
  .hl-lead-badge {
    display: inline-flex; align-items: center; gap: 5px; flex: none;
    padding: 2px 9px; font-size: var(--type-hint); font-weight: 700;
    color: var(--bg); background: var(--lead); border: 1px solid var(--lead);
  }
  /* A Change Master's badge carries the change it drives as a second line under the role: two tight lines keep it inside
     the one-line header (the row does not grow), and the header needs no separate title beside it. */
  .hl-lead-badge.hl-lead-master { display: inline-grid; justify-items: center; gap: 0; padding: 0 9px; line-height: 1; }
  .hl-lead-role { display: inline-flex; align-items: center; gap: 5px; }
  .hl-lead-change { max-width: 26ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 600 0.82em var(--mono); line-height: 1.05; letter-spacing: 0; text-transform: none; color: color-mix(in srgb, var(--bg) 72%, transparent); }
  /* Sub-agent and hook context belongs beside the title, rather than with the toolbar actions. */
  .hl-kind-stack { flex: none; display: flex; align-items: center; gap: 2px; min-width: 0; }
  :global(.hl-launcher) { flex: none; color: var(--muted); }
  :global(.hl-launcher):hover { color: var(--text); }
  .hl-kind-stack :global(.hl-return) { flex: none; min-width: var(--ctl-sm); padding-inline: 4px; }
  .hl-return-context { display: inline-flex; align-items: center; gap: 4px; }
  .hl-return-context > span { max-width: 16ch; overflow: hidden; text-overflow: ellipsis; }
  .hl-back-context > span { max-width: 26ch; }
  /* The kind of session is a quiet tag: its glyph and name in a colour, no filled block. */
  .ws-key.hl-kind-tag { gap: 5px; padding: 0 2px; background: transparent; color: var(--accent); font: 600 var(--type-hint) var(--sans); }
  .ws-key.hl-kind-tag.hl-worker-key { color: var(--info); background: transparent; }
  .ws-chat { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) minmax(0, auto); height: 100%; }
  .hl-find-item { display: contents; }
  .ws-messages-wrap { position: relative; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
  /* Over the empty thread rather than in it: the thread's rows are content-sized and could not centre it. */
  .hl-chat-loading { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
  .ws-messages-wrap > :global(.hl-jump-latest) {
    position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); z-index: 5;
    background: var(--surface-highlight); color: var(--accent); border-color: var(--primary); box-shadow: var(--shadow-pop);
  }
  .ws-messages-wrap > :global(.hl-jump-latest:hover) { background: #38301a; }
  /* The header's one line: the title takes what it needs and the chips keep their size, so a long title ellipsises
     instead of pushing the actions out of the window (the row never wraps). */
  .ws-chat-head .hz-id { flex-wrap: nowrap; }
  /* Branch, cost and the session's preset, right up against its actions. Below these widths the branch keeps
     its icon and its tooltip, then the preset gives way, so the row stays one line down to the narrowest window. */
  .hl-head-chips { display: flex; align-items: center; gap: 4px; flex: 0 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; }
  .hl-head-chips > :global(*) { flex: none; }
  /* A chip whose text can be long keeps its icon and hands the end of the text to its tooltip. */
  .hl-chip-text { max-width: 10ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The branch name is shown whole: it only ends in an ellipsis when the row has no room left for it. */
  .hl-chip-text.hl-branch-text { max-width: none; }
  .hl-head-chips > :global(.hl-branch) { flex: 0 1 auto; min-width: 0; }
  /* A branch with a pull request is a link: the quiet chip keeps its look and gains the PR marker beside the name;
     hover and focus underline the branch in the accent colour instead of drawing a box. */
  .hl-branch-link { cursor: pointer; }
  .hl-branch-link:hover, .hl-branch-link:focus-visible { border-color: transparent; color: var(--accent); }
  .hl-branch-link:hover .hl-branch-text, .hl-branch-link:focus-visible .hl-branch-text { text-decoration: underline; }
  .hl-branch-pr { display: inline-flex; align-items: center; gap: 3px; font-weight: 600; }
  /* The row answers to its own width, not the window: side panels make the chat pane narrow on a wide window. Each step
     drops what says least, and the actions at the end never shrink, so the icons never overlap whatever the width. */
  .ws-chat-head { container: chat-head / inline-size; }
  .ws-chat-head .hz-head-actions { flex: none; }
  .hl-reveal-group { display: inline-flex; align-items: center; gap: 3px; }
  @media (hover: hover) {
    .hz-id:not(:hover):not(:focus-within) :global(.hl-reveal:not(.hl-reveal-on)) { opacity: 0; }
  }
  @container chat-head (max-width: 1100px) { .hl-head-chips > :global(.hl-opt) { display: none; } }
  @container chat-head (max-width: 720px) {
    .hl-lead-text { display: none; }
    .hl-lead-badge { padding: 2px 5px; }
    .hl-lead-badge.hl-lead-master { padding: 0 5px; }
  }
  @container chat-head (max-width: 640px) { .hl-return-context { display: none; } .hl-return-context.hl-back-context { display: inline-flex; } }
  @container chat-head (max-width: 400px) { .hl-return-context.hl-back-context { display: none; } }
  @container chat-head (max-width: 600px) {
    .hl-kind-stack > .ws-key { display: none; }
  }
  @container chat-head (max-width: 460px) { .hl-head-chips > :global(.hl-branch), .hl-head-chips > .hl-cost { display: none; } }
  /* The title gives way first: its own words are in its tooltip, while a chip that is cut off says nothing. */
  .hl-session-title { font-size: var(--type-hint); letter-spacing: -0.02em; flex: 0 3 auto; min-width: 6ch; max-width: 60ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-stage-heading { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  /* Which run of the stage this is, when the stage alone does not say (a Runbook's env and repo). */
  .hl-stage-subject { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font: 0.9em var(--sans); letter-spacing: 0; text-transform: none; color: var(--muted); }
  :global(.hl-title-edit) { flex: none; }
  .hl-title-emoji { flex: none; font-size: var(--type-section); line-height: 1; }
  /* One column that may shrink: with the default auto column, a long unwrapped line (the plan's objective) sizes the column to its full width and the right edge is clipped. */
  .ws-chat-head { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; padding: 2px; background-color: var(--surface-field); }
  .hl-user-text { white-space: pre-wrap; }
  /* Messages from other sessions and the app are markdown: the prose lays itself out. */
  .hl-user-text :global(.hl-prose) { white-space: normal; overflow-wrap: anywhere; min-width: 0; }
  .hl-user-text :global(.hl-prose :not(pre) > code), .hl-notice-step :global(.hl-prose :not(pre) > code) { white-space: normal; overflow-wrap: anywhere; word-break: break-word; }
  /* A fenced block keeps its lines and indentation (its box scrolls sideways), also inside a prompt's pre-wrap. */
  .hl-user-text :global(.hl-prose pre), .hl-user-text :global(.hl-prose pre code) { white-space: pre; }
  .hl-notice, .hl-notice-work, .hl-notice-step { min-width: 0; overflow-wrap: anywhere; }
  .hl-user-text :global(.hl-prose > :first-child), .hl-notice-step :global(.hl-prose > :first-child) { margin-top: 0; }
  .hl-user-text :global(.hl-prose > :last-child), .hl-notice-step :global(.hl-prose > :last-child) { margin-bottom: 0; }
  .hl-notice { display: grid; gap: 6px; }
  .hl-notice-more { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--border); }
  .hl-notice-work { border: 1px solid var(--border); background: color-mix(in srgb, var(--black) 14%, transparent); }
  .hl-notice-work > summary { cursor: pointer; padding: 4px 8px; font: var(--type-hint) var(--sans); color: var(--muted); }
  .hl-notice-work[open] > summary { border-bottom: 1px solid var(--border); }
  .hl-notice-work > :not(summary) { margin: 6px 8px; }
  .hl-notice-step { display: grid; gap: 2px; }
  .hl-notice-thought { color: var(--muted); font-style: italic; }
  .hl-notice-label { font: var(--type-micro) var(--sans); color: var(--faint); font-style: normal; }
  .hl-fold-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-fold-toggle { flex: none; display: inline-flex; padding: 1px; color: inherit; opacity: .75; background: transparent; border: 0; cursor: pointer; }
  .hl-fold-toggle:hover { opacity: 1; }
  .hl-fold-preview { flex: 1; min-width: 0; padding: 0; text-align: left; font: inherit; font-size: var(--type-hint); color: var(--muted); background: transparent; border: 0; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-fold-preview:hover { color: var(--text); }
  /* One shrinkable column and children that may shrink: with the implicit auto column the queue head's nowrap hint
     sized the track to its min-content (521px), pushing the composer's right edge under the side panel wherever the
     chat pane was narrower. Every child keeps its own ellipsis or wrap instead of widening the row. */
  .hl-composer-wrap { padding: 0 6px; background: var(--frame); display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; min-width: 0; min-height: 0; overflow-x: hidden; overflow-y: auto; }
  .hl-composer-wrap > :global(*) { min-width: 0; }
  .hl-return-row { display: flex; min-width: 0; padding: 2px 4px; }
  .hl-return-row :global(.hl-return) { min-width: 0; max-width: 100%; padding-inline: 8px; }
  .hl-return-row :global(.hl-return.orch) { color: var(--lead-workspace-master-text); border-color: var(--lead-workspace-master); }
  .hl-return-row :global(.hl-return.master) { color: var(--lead-master-text); border-color: var(--lead-master); }
  .hl-return-row span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  /* A waiting question sits just under the live strip, where the reader is looking. It scrolls inside itself when the
     answer form is tall, so it never takes the whole window. The card is centred on the thread's text column: the
     composer spans the pane, while the messages stop short on the right by their 24px prompt-rail gutter plus the 12px
     reserved scrollbar (base.css's scrollbar width), so the pinned row pads the same on its right. */
  /* At a high zoom the chat pane can be shorter than the question card needs: the grid row gives the composer area
     what is left under the session header, and the card scrolls inside itself instead of spilling past the pane. */
  .hl-ask-pinned { max-height: min(62dvh, 560px); min-height: 0; display: flex; flex-direction: column; padding-right: 36px; }
  /* The context line fills the composer's actions column, whose width the Composer caps at
     Stop+Queue when both are shown. The single minmax column lets the bar take the width it is given and the readout
     truncate instead of widening it. */
  .hl-meta { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; width: 100%; max-width: 100%; justify-items: stretch; font: var(--type-micro) var(--sans); color: var(--faint); }
  .hl-meta :global(.ws-pop-wrap) { display: block; min-width: 0; }
  .hl-meta-ctx { width: 100%; padding: 2px 0; font: inherit; letter-spacing: inherit; text-transform: inherit; color: inherit; background: transparent; border: 0; cursor: pointer; display: flex; align-items: center; gap: 5px; min-width: 0; white-space: nowrap; overflow: hidden; line-height: 16px; }
  /* The bar takes what is left between the percentage and the token count: the row ends where the attach button starts. */
  .hl-meta-ctx .hl-ctx { width: auto; min-width: 16px; flex: 1 1 auto; }
  .hl-meta-ctx:hover, .hl-meta-ctx[aria-expanded='true'] { color: var(--text); }
  .hl-ctx-fill { flex: 1; text-align: right; }
  .hl-draft-note { padding: 8px 4px; }
  /* The queue sits right above the composer: it is the next thing the agent will do. One shrinkable column, and
     items that may shrink: the head's hint is nowrap, so its min-content must not size the queue (or the composer). */
  .hl-queue { border: 1px solid var(--border-strong); border-left: 2px solid var(--primary); background: var(--surface-input); display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
  .hl-queue-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; padding: 5px 9px; border-bottom: 1px solid var(--border); font: var(--type-micro) var(--sans); color: var(--muted); }
  .hl-queue-toggle { flex: none; display: inline-flex; align-items: center; gap: 5px; min-width: 0; padding: 0; border: 0; background: transparent; color: var(--muted); font: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; }
  .hl-queue-toggle:hover { color: var(--text); }
  .hl-queue-toggle:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-queue-more { color: var(--faint); text-transform: none; letter-spacing: 0; }
  /* The hint gives way before the count does: cut it, never wrap the head into a second line in a narrow window. */
  .hl-queue-hint { font: var(--type-micro) var(--sans); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-queue-title { display: inline-flex; align-items: center; gap: 5px; color: var(--primary); }
  .hl-queue-item { position: relative; display: flex; align-items: flex-start; gap: 8px; min-width: 0; padding: 5px 9px; border-top: 1px solid color-mix(in srgb, var(--neutral) 8%, transparent); }
  .hl-queue-item:first-of-type { border-top: 0; }
  /* The row follows the pointer as the browser's drag image, and dims where it came from until it lands. */
  .hl-queue-item.dragging { opacity: .45; }
  /* The 2px accent line of the session rail: it marks the slot the drop lands in, without moving anything. */
  .hl-queue-item.drop-before::after, .hl-queue-item.drop-after::after {
    content: ''; position: absolute; left: 0; right: 0; height: 2px; background: var(--accent); pointer-events: none;
    box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 55%, transparent);
  }
  .hl-queue-item.drop-before::after { top: 0; }
  .hl-queue-item.drop-after::after { bottom: 0; }
  /* Four rows at most, the rest scrolls: the header and its line stay outside this viewport. */
  .hl-queue-list { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; overflow-y: auto; scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
  .hl-queue-list.scrolling { box-shadow: inset 0 -6px 6px -6px color-mix(in srgb, var(--black) 55%, transparent); }
  /* The grip holds the row's place in the queue: only it drags, so the text stays selectable and the buttons click. */
  .hl-queue-grip {
    flex: none; display: inline-flex; align-items: center; justify-content: center; align-self: stretch;
    width: 14px; margin-left: -5px; padding: 0; color: var(--faint); background: transparent; border: 0;
    opacity: 0; cursor: grab; user-select: none; transition: opacity .12s;
  }
  .hl-queue-item:hover .hl-queue-grip, .hl-queue-grip:focus { opacity: 1; }
  .hl-queue-grip:hover, .hl-queue-grip:focus-visible { color: var(--text); }
  .hl-queue-grip:active { cursor: grabbing; }
  .hl-queue-tail { position: relative; min-height: 8px; }
  .hl-queue-tail.drop-end::before {
    content: ''; position: absolute; left: 0; right: 0; top: 0; height: 2px; background: var(--accent); pointer-events: none;
    box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 55%, transparent);
  }
  /* Read out only: the reorder announcement for screen readers. */
  .hl-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
  /* The words and, under them, the files the queued prompt carries: one column, so a row with a picture keeps its height. */
  .hl-queue-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .hl-queue-files { display: flex; flex-wrap: wrap; gap: 4px; }
  .hl-queue-text { flex: 1; min-width: 0; font: var(--type-hint)/1.45 var(--chat); color: var(--text); white-space: pre-wrap; overflow: hidden; display: -webkit-box; line-clamp: 2; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .hl-queue-actions { display: inline-flex; align-items: center; gap: 4px; flex: none; }
  :global(.hl-queue-send) { color: var(--primary); border-color: color-mix(in srgb, var(--primary) 45%, transparent); }
  :global(.hl-queue-send:hover:not(:disabled)) { background: color-mix(in srgb, var(--primary) 12%, transparent); }
  :global(.hl-queue-edit) { flex: 1; min-width: 0; resize: vertical; background: var(--surface-field); color: var(--text); border: 1px solid var(--border-strong); font: var(--type-hint)/1.45 var(--chat); padding: 5px 7px; }
  .hl-rewind-edit { display: grid; gap: 6px; min-width: min(560px, 100%); }
  .hl-rewind-bar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
  .hl-rewind-bar > span { margin-right: auto; }
  .hl-compaction { text-align: center; padding: 4px; }
  .hl-config-trace { display: flex; flex-direction: column; align-items: center; padding: 3px 4px; }
  .hl-config-head { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding: 2px 6px; border: 0; border-radius: 5px; background: transparent; color: var(--faint); font: inherit; cursor: pointer; }
  .hl-config-head:hover { color: var(--muted); background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .hl-config-head:focus-visible { outline: 1px solid var(--primary); }
  .hl-config-change { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-config-more { color: var(--faint); }
  .hl-config-when { color: var(--faint); }
  .hl-config-list { display: flex; flex-direction: column; align-items: center; gap: 1px; padding-top: 2px; }
  .hl-answer { display: grid; gap: 6px; }
  .hl-answer.after-work { margin-top: 16px; }
  .hl-sent-quotes { list-style: none; margin: 0 0 6px; padding: 0; display: grid; gap: 6px; min-width: 0; }
  .hl-sent-quotes:last-child { margin-bottom: 0; }
  .hl-sent-quote { min-width: 0; border-left: 2px solid var(--primary); padding-left: 8px; }
  .hl-sent-quote.is-file { border-left-color: var(--info); }
  /* The passage is muted and cut to two lines: a link back to where it came from, not the message itself. */
  .hl-sent-quote :global(.hl-sent-quote-go) {
    display: flex; align-items: flex-start; gap: 6px; max-width: 100%; min-height: 0; height: auto; padding: 1px 0;
    border-color: transparent; background: transparent; color: var(--muted); font-size: var(--type-hint);
    text-align: left; white-space: normal;
  }
  .hl-sent-quote :global(.hl-sent-quote-go > svg) { flex: none; margin-top: 2px; }
  .hl-sent-quote :global(.hl-sent-quote-go.is-path) { font-family: var(--mono); font-size: var(--type-code); }
  .hl-sent-quote :global(.hl-sent-quote-go:hover) { color: var(--accent); background: transparent; border-color: transparent; }
  .hl-sent-quote-text { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; min-width: 0; }
  .hl-sent-quote-note { margin-top: 2px; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere; }
  .hl-has-actions { position: relative; }
  .ws-msg-user.hl-has-actions { align-items: flex-start; gap: 4px; }
  /* What the user typed sits on the right; a message from another session, a Workspace Master, a hook or the app sits on the left. */
  .ws-msg-user.hl-msg-other { justify-content: flex-start; }
  /* The message's own actions: the look is the kit's bare IconButton, the reveal is this row's. */
  .ws-msg-user.hl-has-actions :global(.hl-msg-quote) { order: -1; }
  /* A message from another session or the app starts at the left edge: its quote button goes after it, not before. */
  .ws-msg-user.hl-msg-other.hl-has-actions :global(.hl-msg-quote) { order: 1; }
  :global(.hl-msg-quote) { opacity: 0; flex: none; align-self: flex-start; }
  /* A reply carries the same pair (quote, what it ran with) at its top and its bottom: both ends of a long reply are
     a place to reach for it. They sit on the text instead of beside it, so they never move it when they appear. */
  /* Anchored at the prose measure's right edge, not the pane's: on a wide pane the text column is centred, so the
     actions stay beside the text; in a narrower pane the offset clamps to 0 (the message's own right edge, already
     inside the prompt-rail gutter). */
  .hl-msg-actions { position: absolute; right: max(0px, calc((100% - var(--prose-measure)) / 2)); display: flex; gap: 2px; opacity: 0; z-index: 2; transition: opacity .1s; }
  .hl-msg-actions-top { top: 0; display: none; }
  .hl-msg-copilot:global(.hl-long-reply) .hl-msg-actions-top { display: flex; }
  .hl-msg-actions-bottom { bottom: 0; }
  .hl-has-actions:hover :global(.hl-msg-quote), .hl-has-actions:hover .hl-msg-actions,
  :global(.hl-msg-quote:focus-visible), .hl-msg-actions:focus-within { opacity: 1; }
  /* An open panel keeps the row it hangs off visible, however the pointer wanders. */
  .hl-msg-actions.panel-open { opacity: 1; }
  .hl-struck { text-decoration: line-through; }
  .hl-cost-button { cursor: pointer; }
  .hl-cost-button:hover, .hl-cost-button[aria-expanded='true'] { color: var(--text); background: var(--fill); }
  .hl-stopped { display: flex; align-items: center; gap: 10px; margin: 8px 0; font-size: var(--type-control); color: var(--muted); }
  .hl-chat-updating { position: absolute; z-index: var(--layer-raised); top: 8px; left: 50%; transform: translateX(-50%);  padding: 2px 10px; border: 1px solid var(--border); background: var(--surface-panel); font-size: var(--type-hint); color: var(--muted); pointer-events: none; }
  .hl-cancelled-actions { display: flex; gap: 6px; margin-top: 6px; }
  .hl-error-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; max-width: var(--prose-measure); margin-inline: auto; }
  /* A refused turn: the same middle column as a chapter, with the red mark that says the agent was stopped. */
  .hl-refusal { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, var(--prose-measure)) minmax(0, 1fr); margin-top: 8px; }
  .hl-refusal-main { grid-column: 2; display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 0 10px; min-width: 0; color: var(--muted); font: var(--type-control)/1.45 var(--sans); }
  :global(.hl-chapter-steps) .hl-refusal { display: block; margin-top: 2px; }
  .hl-refusal-mark { display: grid; place-items: center; height: 22px; color: var(--error); }
  .hl-refusal-body { min-width: 0; display: grid; gap: 1px; }
  .hl-refusal-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-height: 22px; }
  .hl-refusal-title { color: var(--text); font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
  .hl-refusal-call { overflow-wrap: anywhere; }
  .hl-refusal-what { color: var(--text); }
  .hl-refusal-dash { margin-inline: .4em; color: var(--faint); }
  .hl-refusal-more { justify-self: start; padding: 0; border: 0; background: none; color: var(--faint); font: var(--type-hint) var(--sans); cursor: pointer; }
  .hl-refusal-more:hover { color: var(--text); }
  .hl-refusal-more:focus-visible { outline: 1px solid var(--primary); outline-offset: 2px; }
  .hl-refusal-full { margin-top: 4px; padding: 8px 12px; background: var(--surface-sunken); color: var(--muted); font: var(--type-hint)/1.5 var(--sans); white-space: pre-wrap; overflow-wrap: anywhere; }
  .ws-bubble-cancelled { opacity: .72; border-style: dashed; }
  .hl-original-label { display: inline-flex; align-items: center; gap: 4px; margin-bottom: 4px; }
  /* The empty-chat card of a clean Workspace Master or Change Master: what the role looks after, then a few things to
     ask it. The examples are left-aligned inside the centred card so they read as a short list. */
  .hl-empty-lead { display: grid; gap: 10px; min-width: 0; }
  .hl-empty-scope { margin: 0; line-height: 1.5; }
  .hl-empty-try { margin: 4px 0 0; font-family: var(--sans); font-size: var(--type-micro); color: var(--faint); }
  /* A clean Change Master's ask list: one clickable row per suggestion and example, left-aligned in the centred card. */
  .hl-empty-asks { display: grid; gap: 4px; min-width: 0; width: 100%; margin: 0 auto; padding: 0; list-style: none; text-align: left; }
</style>
