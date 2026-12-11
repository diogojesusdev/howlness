<script lang="ts">
import type { Snippet } from 'svelte';
import type { AttachmentRef, SessionSummary, SkillUse, TimelineItem } from '@howlness/protocol';
import { fmtClock, fmtCredits, fmtTokens, fmtUsd, shortModel } from '../format';
import { openExternal } from '../shell';
import { openChangeMaster } from '../openspec/openspec.svelte';
import { groupTimeline, processSummary, type TimelineEntry } from '../processGroups';
import { messageDraft } from '../drafts.svelte';
import { store } from '../store.svelte';
import { leadRole, parentOf } from '../orchestration';
import ApprovalCard from './ApprovalCard.svelte';
import AskCard from './AskCard.svelte';
import AttachmentChips from './AttachmentChips.svelte';
import ClearSessionDialog from './ClearSessionDialog.svelte';
import Composer from './Composer.svelte';
import Icon from './Icon.svelte';
import LaunchedSessions from './LaunchedSessions.svelte';
import Markdown from './Markdown.svelte';
import MessageFrom from './MessageFrom.svelte';
import ModelSwitchDialog from './ModelSwitchDialog.svelte';
import Pickers from './Pickers.svelte';
import PlanPanel from './PlanPanel.svelte';
import PromptRail from './PromptRail.svelte';
import Spinner from './Spinner.svelte';
import Thinking from './Thinking.svelte';
import ToolCard from './ToolCard.svelte';
import RichMessage from './rich/RichMessage.svelte';
import { appendQuote, foldCancelled } from '../messageActions';

let { draft = false, head }: { draft?: boolean; head?: Snippet<[SessionSummary]> } = $props();

let scroller = $state<HTMLDivElement | undefined>();
let follow = $state(true);
let menu = $state(false);
/** The "Clear…" dialog of the session menu. */
let clearOpen = $state(false);
/** The skills history of the open session: one row per load, newest first. */
let skillsOpen = $state(false);
let skillsBusy = $state(false);
let skillLoads = $state<SkillUse[]>([]);

async function toggleSkills(id: string) {
  if (skillsOpen) {
    skillsOpen = false;
    return;
  }
  skillsOpen = true;
  skillsBusy = true;
  try {
    const history = await store.sessionSkills(id);
    const last = new Map<string, SkillUse>();
    for (const use of history.uses) {
      const seen = last.get(use.name);
      if (!seen || Date.parse(use.at) >= Date.parse(seen.at)) last.set(use.name, use);
    }
    skillLoads = [...last.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    skillsOpen = false;
  } finally {
    skillsBusy = false;
  }
}

$effect(() => {
  void store.sessionId;
  skillsOpen = false;
});
let renaming = $state(false);
let renameText = $state('');
let quotePos = $state<{ x: number; y: number } | null>(null);
let pendingQuote = '';
/** A header action (archive, delete, copy a link) that is waiting on the engine. */
let actionBusy = $state<'archive' | 'delete' | null>(null);
let copied = $state(false);
let retrying = $state(false);
/** The suggestion chip whose prompt is being turned into a session or a message. */
let stepBusy = $state<string | null>(null);
/** Messages from other sessions show folded; the ids the user opened. */
let openedMsgs = $state<Record<string, boolean>>({});
const toggleMsg = (id: string) => { openedMsgs = { ...openedMsgs, [id]: !openedMsgs[id] }; };
const preview = (text: string) => text.replace(/\s+/g, ' ').trim();
/** The queued message being edited inline, and the one the engine is acting on. */
let editingId = $state<string | null>(null);
let editingText = $state('');
let queueBusy = $state<string | null>(null);

const session = $derived(store.activeSession);
const scope = $derived(store.activeScope);
const running = $derived(session?.state === 'running');
const streaming = $derived(store.streaming);

// "Clear visually" (MAI's Clear): the chat hides everything up to the moment of the click and the session's history
// stays untouched. Kept per session in this browser; a question or approval that still waits is never hidden.
const clearKey = (id: string) => `howlness.cleared.${id}`;
let clearedAt = $state<string | null>(null);
$effect(() => {
  const id = session?.id;
  clearedAt = id ? localStorage.getItem(clearKey(id)) : null;
});
/** An agent question waits for an answer: the main prompt box is not the place to reply. */
const awaitingAnswer = $derived(store.questions.some((item) => !item.answeredAt));

/**
 * View density, one reading preference with three levels (cycled from the footer):
 * - quiet: drops the noise (reasoning, successful read-only lookups, context compaction, the optional "next steps" /
 *   "linked sessions" rows) and folds every step group;
 * - normal: same noise filter, groups folded except the latest turn;
 * - detailed: nothing dropped, every group open.
 * Anything that asks the user something, failed or still-running tool calls, subagents and errors always stay.
 * Kept in this browser, like the cleared view. The old on/off "verbose" key maps: on -> detailed, off -> normal.
 */
type Density = 'quiet' | 'normal' | 'detailed';
const DENSITIES: Density[] = ['quiet', 'normal', 'detailed'];
const densityKey = 'howlness.density';
const legacyVerboseKey = 'howlness.verbose';

function loadDensity(): Density {
  const stored = localStorage.getItem(densityKey);
  if (stored === 'quiet' || stored === 'normal' || stored === 'detailed') return stored;
  return localStorage.getItem(legacyVerboseKey) === '1' ? 'detailed' : 'normal';
}

let density = $state<Density>(loadDensity());
$effect(() => {
  localStorage.setItem(densityKey, density);
  localStorage.removeItem(legacyVerboseKey);
});

function cycleDensity() {
  density = DENSITIES[(DENSITIES.indexOf(density) + 1) % DENSITIES.length];
  foldOverride = {};
}

const DENSITY_HELP: Record<Density, string> = {
  quiet: 'Quiet: reasoning, successful file reads, compactions and next steps are hidden, and steps are folded. Click for normal.',
  normal: 'Normal: noise is hidden, older steps are folded and the latest turn is open. Click for detailed.',
  detailed: 'Detailed: everything is shown and every step is expanded. Click for quiet.'
};

/** Read-only lookups whose successful result is the file or the search hit, nothing to read twice. */
const QUIET_TOOLS = /^(read|grep|find|ls|glob)|_read|_search|_list/;

function isQuiet(item: TimelineItem): boolean {
  if (density === 'detailed') return false;
  switch (item.kind) {
    case 'thinking':
    case 'compaction':
    case 'next':
    case 'links':
      return true;
    case 'tool': {
      const pending = item.ok === undefined && !item.resultText;
      return item.ok === true && !pending && QUIET_TOOLS.test(item.name);
    }
    default:
      return false;
  }
}

const folded = $derived.by(() => {
  const cutoff = clearedAt;
  const timeline = cutoff
    ? store.timeline.filter((item) => item.at > cutoff
      || (item.kind === 'question' && !item.question.answeredAt)
      || (item.kind === 'approval' && !item.approval.decision))
    : store.timeline;
  return foldCancelled(timeline.filter((item) => !isQuiet(item)));
});
const visibleTimeline = $derived(folded.items);
/** The cancelled record behind a prompt the user stopped (its id), shown on the prompt itself. */
const cancelledFor = (promptId: string) => folded.byPrompt.get(promptId);

// The agent's intermediate work between two prompts folds into one row. Older turns start folded, the latest one open;
// "all" (the header button) and a click on one row each override that, the click winning.
type ProcessEntry = Extract<TimelineEntry, { kind: 'process' }>;
const entries = $derived(groupTimeline(visibleTimeline));
let foldOverride = $state<Record<string, boolean>>({});
$effect(() => {
  void store.sessionId;
  foldOverride = {};
});

function isFolded(entry: ProcessEntry): boolean {
  const own = foldOverride[entry.id];
  if (own !== undefined) return own;
  if (density !== 'normal') return density === 'quiet';
  return !entry.latest;
}

function toggleFold(entry: ProcessEntry) {
  foldOverride = { ...foldOverride, [entry.id]: !isFolded(entry) };
}

/** How many rows the density filter is holding back, so the toggle can say so. */
const hiddenCount = $derived(store.timeline.length - visibleTimeline.length);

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

const liveText = $derived(rendered.text);

$effect(() => {
  // keep the thread pinned to the bottom while following it
  if (follow && scroller) {
    void store.timeline.length;
    void liveText.length;
    void store.questions.length;
    void store.approvals.length;
    requestAnimationFrame(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight;
    });
  }
});

$effect(() => {
  // A new session is an invitation to type: the + that opened it puts the caret in the composer.
  if (!draft) return;
  requestAnimationFrame(() => {
    document.querySelector<HTMLTextAreaElement>('.ws-composer textarea')?.focus();
  });
});

$effect(() => {
  // A prompt handed over by another tab ("Edit prompt first" in Source control) lands here to be edited and sent.
  const pending = store.composerPrefill;
  if (!pending || pending.sessionId !== (draft ? null : store.sessionId)) return;
  store.composerPrefill = null;
  messageDraft(draft ? null : store.sessionId, store.scopeId).text = pending.text;
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('.ws-composer textarea')?.focus());
});

function onScroll() {
  if (!scroller) return;
  const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
  follow = distance < 60;
  scrollTop = scroller.scrollTop;
}

// ---------- jumping to your own prompts ----------

/** One mark per prompt the user typed; anything the app or an orchestrator sent is not a place to return to. */
const promptMarks = $derived(visibleTimeline
  .filter((item): item is Extract<TimelineItem, { kind: 'user' }> => item.kind === 'user' && !item.from)
  .map((item) => ({ id: item.id, label: promptLabel(item.text) })));

function promptLabel(text: string): string {
  const line = text.split('\n').map((part) => part.trim()).find(Boolean) ?? '';
  if (!line) return '(empty prompt)';
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}

let markOffsets = $state<number[]>([]);
let scrollTop = $state(0);

$effect(() => {
  // Where each prompt sits in the thread, to mark the one the reader is nearest to. Measured from the DOM in one
  // read per change rather than per scroll, so a long session does not pay for the rail.
  const marks = promptMarks;
  const box = scroller;
  // folding a group moves every prompt below it
  void entries;
  void density;
  void foldOverride;
  if (!box || marks.length < 2) {
    markOffsets = [];
    return;
  }
  const frame = requestAnimationFrame(() => {
    const top = box.getBoundingClientRect().top;
    markOffsets = [...box.querySelectorAll<HTMLElement>('[data-prompt-id]')]
      .map((node) => node.getBoundingClientRect().top - top + box.scrollTop);
  });
  return () => cancelAnimationFrame(frame);
});

$effect(() => () => {
  // a different session starts its own thread: forget where the old prompts were
  void store.sessionId;
  markOffsets = [];
  scrollTop = 0;
});

/** The prompt the top of the chat is at, or the last one above it. */
const activeMark = $derived.by(() => {
  const offsets = markOffsets;
  if (offsets.length === 0) return -1;
  let found = 0;
  for (let index = 0; index < offsets.length; index += 1) {
    if (offsets[index] <= scrollTop + 24) found = index;
  }
  return found;
});

function jumpToPrompt(id: string) {
  const node = scroller?.querySelector<HTMLElement>(`[data-prompt-id="${CSS.escape(id)}"]`);
  if (!scroller || !node) return;
  const top = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  follow = false;
  scroller.scrollTo({ top: Math.max(0, top - 8), behavior: 'smooth' });
}

async function answer(questionId: string, text: string, attachments: AttachmentRef[] = []) {
  await store.answer(questionId, text, attachments);
}

async function decide(approvalId: string, decision: 'allow_once' | 'allow_session' | 'allow_always' | 'deny') {
  await store.decide(approvalId, decision);
}

async function send(text: string, attachments: Parameters<typeof store.sendMessage>[1], quotes: string[] = []) {
  if (draft) {
    try {
      await store.createSession({ prompt: text, title: text.slice(0, 80), attachments, quotes });
    } catch (error) {
      store.toast('error', error instanceof Error ? error.message : String(error));
      throw error;
    }
    return;
  }
  try {
    await store.sendMessage(text, attachments, quotes);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    throw error;
  }
}

function focusComposer() {
  requestAnimationFrame(() => {
    document.querySelector<HTMLTextAreaElement>('.ws-composer textarea')?.focus();
  });
}

function editAndResend(item: { text: string }) {
  messageDraft(store.sessionId, store.scopeId).text = item.text;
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

/** Quote a whole message into the composer draft (appended, never replacing what is typed). */
function quoteInPrompt(text: string) {
  const draftState = messageDraft(store.sessionId, store.scopeId);
  draftState.text = appendQuote(draftState.text, text);
  focusComposer();
}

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
  pendingQuote = text;
  quotePos = { x: rect.left + rect.width / 2, y: rect.top - 6 };
}

function takeQuote() {
  if (pendingQuote && !store.addQuote(pendingQuote)) store.toast('error', 'This message already carries 10 quotes: remove one first.');
  window.getSelection()?.removeAllRanges();
  quotePos = null;
  pendingQuote = '';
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
  try {
    await store.editQueued(item.id, value);
    editingId = null;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    queueBusy = null;
  }
}

async function sendQueuedNow(item: { id: string }) {
  if (queueBusy) return;
  queueBusy = item.id;
  try {
    await store.sendQueuedNow(item.id);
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

async function moveQueued(item: { id: string }, delta: -1 | 1) {
  try {
    await store.moveQueued(item.id, delta);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function stop() {
  try {
    await store.abort();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

async function runStep(step: { label: string; prompt: string; kind?: 'session' | 'here' | 'open'; target?: string }) {
  if (step.kind === 'open' && step.target) {
    await openExternal(step.target);
    return;
  }
  stepBusy = step.label;
  try {
    if (step.kind === 'session') await store.createSession({ prompt: step.prompt, title: step.label });
    else await store.sendMessage(step.prompt, []);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    stepBusy = null;
  }
}

async function copyLink() {
  if (!session) return;
  try {
    await navigator.clipboard?.writeText(`howlness://session/${session.id}`);
    copied = true;
    setTimeout(() => (copied = false), 1600);
    store.toast('info', 'Session link copied');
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
  } finally {
    actionBusy = null;
  }
}

async function remove() {
  menu = false;
  if (!session || lead) return;
  if (!window.confirm(`Delete ${session.title}? This cannot be undone.`)) return;
  actionBusy = 'delete';
  try {
    await store.deleteSession(session.id);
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
  localStorage.setItem(clearKey(session.id), newest);
  clearedAt = newest;
}

function showCleared() {
  if (!session) return;
  localStorage.removeItem(clearKey(session.id));
  clearedAt = null;
}

/** A lead (the workspace orchestrator, a change's change master) cannot be deleted or archived; "forgetting" it starts it over. */
const lead = $derived(session ? leadRole(session) : null);
const forgetNote = $derived(lead
  ? `Forgets this conversation: ${running ? 'the running turn is stopped, ' : ''}its history is removed and a fresh ${lead} opens from the current state of ${lead === 'change master' ? `the change${session?.openspec ? ` ${session.openspec.change}` : ''}` : 'the workspace'}. The ${lead} stays.`
  : `Forgets this conversation: ${running ? 'the running turn is stopped, ' : ''}the session is removed and a new one opens in its place.`);

/**
 * Forgets the conversation (a running turn is stopped): the session is removed and a fresh one takes its place. A
 * lead is made again from the up-to-date state of its change or workspace; any other session reopens as a new draft
 * in its folder. Its cost stays in its change's total. The "Clear…" dialog is the confirmation.
 */
async function clearAndForget() {
  menu = false;
  clearOpen = false;
  if (!session) return;
  const role = lead;
  const change = session.openspec?.change ?? null;
  actionBusy = 'delete';
  const scopeId = session.scopeId;
  try {
    if (role) {
      await store.forgetSession(session.id);
      if (role === 'change master' && change) await openChangeMaster(scopeId, change);
      else await store.openOrchestrator(scopeId);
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

async function saveRename() {
  if (session && renameText.trim()) await store.renameSession(session.id, renameText.trim());
  renaming = false;
}

const metrics = $derived(store.metrics);
// What the spend figure means: the loaded payload says it, and a draft on the
// Copilot backend has no payload yet but will not be billed in USD either.
const costUnit = $derived(store.chat?.capabilities?.costUnit ?? (store.backend === 'copilot' ? 'credits' : 'usd'));
const contextPct = $derived.by(() => {
  if (!metrics.contextWindow) return null;
  return Math.min(100, Math.round((metrics.contextTokens / metrics.contextWindow) * 100));
});

/** Where "Back" above the prompt box goes: the session that started this one, or the lead that messaged it. */
const parent = $derived(session && store.app ? parentOf(session, store.app.sessions) : null);
const parentLead = $derived(parent ? leadRole(parent.session) : null);

const kindLabel = $derived(session && !lead
  ? session.kind === 'temporary'
      ? { icon: 'play' as const, text: 'run' }
      : session.kind === 'review'
        ? { icon: 'scan-search' as const, text: 'review' }
        : { icon: 'message-square' as const, text: 'session' }
  : null);
</script>

<svelte:window
  onclick={(event) => {
    const target = event.target as HTMLElement | null;
    if (menu && target && !target.closest('.ws-head-menu')) menu = false;
    if (skillsOpen && target && !target.closest('.hl-skills-wrap')) skillsOpen = false;
  }}
  onkeydown={(event) => { if (event.key === 'Escape') { menu = false; skillsOpen = false; } }} />

<div class="ws-chat">
  <div class="ws-chat-head" class:hl-head-lead={!!lead && !draft} class:master={lead === 'change master'}>
    {#if draft}
      <div class="hz-id">
        <span class="ws-key">
          <Icon name="message-square" size={13} />new session
        </span>
        <h2>New session · {scope?.label}</h2>
      </div>
    {:else if session}
      <div class="hz-id">
        {#if kindLabel}
          <span class="ws-key"><Icon name={kindLabel.icon} size={13} />{kindLabel.text}</span>
        {/if}
        {#if lead}
          <span class="hl-lead-badge" title={lead === 'change master'
            ? 'The change master: it handles everything inside this change and hands what lies outside it to the orchestrator'
            : 'The orchestrator: it sees the whole workspace and delegates to the change masters and to new sessions'}>
            <Icon name={lead === 'change master' ? 'target' : 'workflow'} size={13} stroke={2.2} />{lead}
          </span>
        {/if}
        {#if renaming}
          <input class="hz-scope-input" value={renameText} oninput={(event) => (renameText = event.currentTarget.value)}
            onkeydown={(event) => { if (event.key === 'Enter') void saveRename(); if (event.key === 'Escape') renaming = false; }}
            onblur={saveRename} aria-label="Session name" />
        {:else}
          {#if session.emoji && !lead}<span class="hl-title-emoji" aria-hidden="true">{session.emoji}</span>{/if}
          <h2 class="hl-session-title" ondblclick={() => { renaming = true; renameText = session.title; }} title="Double-click to rename">{lead ? session.title.replace(/^(Orchestrator|Change master)\s·\s/i, '') : session.title}</h2>
        {/if}
        {#if running}<span class="ws-tag" title="Working"><span class="hl-dot run"></span> working</span>{/if}
        {#if session.state === 'needs'}<span class="ws-tag warn"><Icon name="circle-alert" size={12} />needs you</span>{/if}
        {#if session.state === 'interrupted'}<span class="ws-tag" title="The engine stopped mid-turn"><Icon name="circle-slash" size={12} />interrupted</span>{/if}
        <span class="grow"></span>
        <div class="hz-head-actions">
          {#if session.skillsUsed?.length}
            <span class="ws-head-menu hl-skills-wrap">
              <button type="button" class="ws-btn-tiny" title="Skills this session loaded, and when" aria-expanded={skillsOpen} onclick={() => toggleSkills(session.id)}>
                <Icon name="sparkles" size={12} />Skills {session.skillsUsed.length}
              </button>
              {#if skillsOpen}
                <div class="ws-menu hl-skills-list" role="dialog" aria-label="Skills loaded in this session">
                  {#if skillsBusy}
                    <div class="hl-skills-empty"><Spinner size={11} /> Loading…</div>
                  {:else if skillLoads.length === 0}
                    <div class="hl-skills-empty">Nothing recorded yet.</div>
                  {:else}
                    {#each skillLoads as use, index (`${use.at}-${use.name}-${index}`)}
                      <div class="hl-skills-load" title={`last ${use.how === 'read' ? 'opened the skill file' : 'picked for this session'} · ${new Date(use.at).toLocaleString()}`}>
                        <span class="hl-skills-load-name">{use.name}</span>
                        <span class="hl-skills-load-time">{fmtClock(use.at)}</span>
                      </div>
                    {/each}
                  {/if}
                </div>
              {/if}
            </span>
          {/if}
          <button type="button" class="ws-btn-tiny ws-btn-icon" title={copied ? 'Link copied' : 'Copy a link to this session'} aria-label="Copy a link to this session" onclick={copyLink}>
            {#if copied}<Icon name="check" size={13} />{:else}<Icon name="link-2" size={13} />{/if}
          </button>
          <span class="ws-head-menu">
            <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Session menu" title={lead ? 'Rename or clear' : 'Rename, archive or delete'} aria-expanded={menu} onclick={() => (menu = !menu)}>
              {#if actionBusy}<Spinner size={11} />{:else}<Icon name="more" size={14} stroke={2} />{/if}
            </button>
            {#if menu}
              <div class="ws-menu" role="menu">
                <button type="button" class="ws-menu-item" role="menuitem" onclick={() => { menu = false; renaming = true; renameText = session.title; }}>
                  <Icon name="pencil" size={14} />Rename…
                </button>
                {#if !lead}
                  <button type="button" class="ws-menu-item" role="menuitem" onclick={archive}>
                    <Icon name="archive" size={14} />Archive
                  </button>
                {/if}
                <button type="button" class="ws-menu-item" role="menuitem" title="Clear the view, or delete the history" onclick={() => { menu = false; clearOpen = true; }}>
                  <Icon name="eraser" size={14} />Clear…
                </button>
                {#if !lead}
                  <button type="button" class="ws-menu-item danger" role="menuitem" onclick={remove}>
                    <Icon name="trash" size={14} />Delete…
                  </button>
                {/if}
              </div>
            {/if}
          </span>
        </div>
      </div>
      <div class="ws-chips">
        {#if session.cwd}<span class="ws-faint small hl-pathline" title={session.cwd}>{session.cwd}</span>{/if}
        {#if session.branch}<span class="hl-chip"><Icon name="git-branch" size={12} />{session.branch}</span>{/if}
        {#if session.model}<span class="hl-chip info"><Icon name="cpu" size={12} />{shortModel(session.model)}</span>{/if}
        {#if session.presetName && !(lead && session.presetId === 'orchestrator')}<span class="hl-chip"><Icon name="bot" size={12} />{session.presetName}</span>{/if}
        {#if session.costUsd > 0 && session.backend !== 'copilot'}<span class="hl-chip ok" title="Estimated spend of this session">{fmtUsd(session.costUsd)}</span>{/if}
        {#if session.backend === 'copilot' && (session.credits ?? 0) > 0}<span class="hl-chip ok" title="AI credits this session has spent, read from the Copilot CLI's own usage log">{fmtCredits(session.credits)}</span>{/if}
      </div>
      {#if head}{@render head(session)}{/if}
      {#if session.kind === 'orchestrator'}<LaunchedSessions orchestrator={session} />{/if}
      <PlanPanel />
    {:else}
      <div class="hz-id"><h2>No session selected</h2></div>
    {/if}
  </div>

  <div class="ws-messages-wrap">
    <div class="ws-messages" bind:this={scroller} onscroll={onScroll} onmouseup={captureSelection}
      onmousedown={() => (quotePos = null)} role="log" aria-label="Conversation">
    {#if draft}
      <div class="hl-thread">
        <div class="ws-faint small hl-draft-note">
          The first message starts the session{scope?.kind === 'repo' ? ' in the app\'s clone' : ' in the folder'}. Ask for anything: explore, change code, run tests, debug.
        </div>
      </div>
    {:else if visibleTimeline.length === 0 && !liveText}
      <div class="hl-empty" style="height:auto;padding:30px 10px">
        <div class="hl-empty-card">
          {#if clearedAt}
            <h2>View cleared</h2>
            <p>The conversation is still there; this view only hides it. <button type="button" class="ws-btn-small" onclick={showCleared}>Show it again</button></p>
          {:else}
          <h2>Start the conversation</h2>
          <p>{lead === 'change master'
            ? 'Ask where this change stands, or have it run its stages. It hands work outside the change to the orchestrator.'
            : lead === 'orchestrator'
              ? `Ask where the work stands, or have it ${scope?.openspec ? 'delegate to the change masters and ' : ''}start other sessions of this workspace.`
              : 'Describe the task. Use the pickers below to choose the agent, model and effort.'}</p>
          {/if}
        </div>
      </div>
    {:else}
      <div class="hl-thread">
        {#if clearedAt}
          <div class="ws-faint small" style="text-align:center">Earlier messages are hidden. <button type="button" class="ws-btn-tiny" onclick={showCleared}>Show them</button></div>
        {/if}
        {#snippet timelineItem(item: TimelineItem)}
          {#if item.kind === 'user'}
            {@const cancelledId = cancelledFor(item.id)}
            <div class="ws-msg-user hl-has-actions" data-prompt-id={item.from ? undefined : item.id}>
              <div class="ws-bubble {item.from && !openedMsgs[item.id] ? 'ws-bubble-folded' : ''} {cancelledId ? 'ws-bubble-cancelled' : ''} {item.from === 'orchestrator' ? 'ws-bubble-orchestrator' : item.from === 'session' ? 'ws-bubble-agent' : item.from === 'app' && item.sender ? 'ws-bubble-report' : ''}">
                {#if cancelledId}<span class="ws-msg-label">cancelled</span>{/if}
                {#if item.from}
                  {@const folded = !openedMsgs[item.id]}
                  <div class="hl-fold-head">
                    <button type="button" class="hl-fold-toggle" aria-expanded={!folded} title={folded ? 'Show the whole message' : 'Fold the message'} onclick={() => toggleMsg(item.id)}>
                      <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={12} />
                    </button>
                    <MessageFrom from={item.from} sender={item.sender} />
                    {#if folded}
                      <button type="button" class="hl-fold-preview" title="Show the whole message" onclick={() => toggleMsg(item.id)}>{preview(item.text)}</button>
                    {/if}
                  </div>
                  {#if !folded}
                    <div class="hl-user-text" class:hl-struck={cancelledId}>{item.text}</div>
                  {/if}
                {:else}
                  <div class="hl-user-text" class:hl-struck={cancelledId}>{item.text}</div>
                {/if}
                {#if item.quotes?.length && !item.from}
                  <div class="hl-chips">
                    {#each item.quotes as quote (quote)}<span class="hl-chip"><Icon name="quote" size={11} />{quote.slice(0, 60)}{quote.length > 60 ? '…' : ''}</span>{/each}
                  </div>
                {/if}
                {#if item.attachments?.length && !item.from}
                  <div class="hl-chips">
                    <AttachmentChips files={item.attachments} />
                  </div>
                {/if}
                {#if cancelledId}
                  <div class="hl-cancelled-actions">
                    <button type="button" class="ws-btn-tiny" onclick={() => editAndResend(item)}>
                      <Icon name="pencil" size={12} />Edit and resend
                    </button>
                    <button type="button" class="ws-btn-tiny" onclick={() => void deleteCancelled(item.id, cancelledId)}>
                      <Icon name="trash" size={12} />Delete
                    </button>
                  </div>
                {/if}
              </div>
              <button type="button" class="hl-msg-quote" title="Quote in prompt" aria-label="Quote in prompt" onclick={() => quoteInPrompt(item.text)}><Icon name="quote" size={13} /></button>
            </div>
          {:else if item.kind === 'assistant'}
            <div class="hl-msg hl-msg-copilot hl-has-actions">
              <RichMessage text={item.text} sessionId={store.sessionId} />
              <button type="button" class="hl-msg-quote" title="Quote in prompt" aria-label="Quote in prompt" onclick={() => quoteInPrompt(item.text)}><Icon name="quote" size={13} /></button>
            </div>
          {:else if item.kind === 'thinking'}
            <Thinking text={item.text} />
          {:else if item.kind === 'tool'}
            <ToolCard {item} />
          {:else if item.kind === 'question'}
            {#if session}
              {#key `${session.id}:${item.question.id}`}
                <AskCard sessionId={session.id} question={item.question} onAnswer={(text, attachments) => answer(item.question.id, text, attachments)}
                  onDecide={async () => answer(item.question.id, 'You decide: pick the most sensible option and continue.')}
                  onDismiss={async () => { await store.abort(); }} />
              {/key}
            {/if}
          {:else if item.kind === 'approval'}
            <ApprovalCard approval={item.approval} onDecide={(decision) => decide(item.approval.id, decision)} />
          {:else if item.kind === 'subagent'}
            <div class="ws-sa-card" style="padding:6px 9px">
              <div class="ws-sa-head">
                {#if item.state === 'running'}<Spinner size={12} />{:else}<Icon name="git-fork" size={13} class="ws-sa-icon" />{/if}
                <span class="ws-sa-name">{item.name}</span>
                <span class="ws-sa-state">{item.state}</span>
                <span class="grow"></span>
                <button type="button" class="ws-btn-tiny" onclick={() => store.selectSession(item.childId)}>
                  <Icon name="arrow-up-right" size={12} />Open
                </button>
              </div>
              <div class="ws-sa-task">{item.task}</div>
              {#if item.text}<div class="ws-sa-reply">{item.text.slice(0, 600)}{item.text.length > 600 ? '…' : ''}</div>{/if}
            </div>
          {:else if item.kind === 'next'}
            <div class="hl-next">
              <span class="hl-next-label">Next steps</span>
              <div class="hl-next-buttons">
                {#each item.steps as step (step.label)}
                  <button type="button" class="ws-btn-small" class:is-busy={stepBusy === step.label} disabled={stepBusy !== null} title={step.prompt} onclick={() => runStep(step)}>
                    {#if stepBusy === step.label}<Spinner size={11} />{:else}<Icon name="arrow-right" size={13} />{/if}
                    {step.label}
                  </button>
                {/each}
              </div>
            </div>
          {:else if item.kind === 'links'}
            <div class="hl-links">
              {#if item.note}<span class="hl-next-label">{item.note}</span>{/if}
              <div class="hl-next-buttons">
                {#each item.sessionIds as linked (linked)}
                  <button type="button" class="ws-btn-small" onclick={() => store.selectSession(linked)}>
                    <Icon name="message-square" size={13} />
                    {store.session(linked)?.title ?? linked.slice(0, 8)}
                  </button>
                {/each}
              </div>
            </div>
          {:else if item.kind === 'cancelled'}
            <div class="ws-msg-user">
              <div class="ws-bubble ws-bubble-cancelled">
                <span class="ws-msg-label">cancelled</span>
                <div class="hl-user-text hl-struck">{item.text}</div>
                <div class="hl-cancelled-actions">
                  <button type="button" class="ws-btn-tiny" onclick={() => editAndResend(item)}><Icon name="pencil" size={12} />Edit and resend</button>
                  <button type="button" class="ws-btn-tiny" onclick={() => store.deleteTimelineItem(item.id)}><Icon name="trash" size={12} />Delete</button>
                </div>
              </div>
            </div>
          {:else if item.kind === 'compaction'}
            <div class="ws-faint small hl-compaction">— context compacted —</div>
          {:else if item.kind === 'error'}
            <div class="banner banner-error small hl-error-banner">
              <span>{item.text}</span>
              <button type="button" class="ws-btn-tiny" class:is-busy={retrying} disabled={retrying} onclick={retry}>
                {#if retrying}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}
                Retry
              </button>
            </div>
          {/if}
        {/snippet}

        {#each entries as entry (entry.kind === 'item' ? entry.item.id : `process:${entry.id}`)}
          {#if entry.kind === 'item'}
            {@render timelineItem(entry.item)}
          {:else}
            {@const folded = isFolded(entry)}
            <div class="hl-process" class:folded>
              <button type="button" class="hl-process-head" aria-expanded={!folded} onclick={() => toggleFold(entry)}>
                <Icon name={folded ? 'chevron-right' : 'chevron-down'} size={13} />
                <span class="hl-process-label">Worked</span>
                <span class="hl-process-sum">{processSummary(entry)}</span>
              </button>
              {#if !folded}
                <div class="hl-process-body">
                  {#each entry.items as inner (inner.id)}{@render timelineItem(inner)}{/each}
                </div>
              {/if}
            </div>
          {/if}
        {/each}

        {#if running && (liveText || rendered.thinking)}
          <div class="hl-msg hl-msg-copilot">
            {#if rendered.thinking && density === 'detailed'}<Thinking text={rendered.thinking} streaming />{/if}
            {#if liveText}<Markdown text={liveText} streaming />{/if}
            <div class="ws-working"><Spinner size={10} /> working…</div>
          </div>
        {:else if running}
          <div class="ws-working"><Spinner size={10} /> working…</div>
        {/if}
      </div>
    {/if}
    </div>
    {#if promptMarks.length > 1}
      <PromptRail marks={promptMarks} active={activeMark} onJump={jumpToPrompt} />
    {/if}
  </div>

  {#if quotePos}
    <button type="button" class="hl-quote-btn" style={`left:${quotePos.x}px; top:${quotePos.y}px`} title="Quote the selected text in your next message"
      onmousedown={(event) => event.preventDefault()} onclick={takeQuote}>
      <Icon name="quote" size={12} /> Quote
    </button>
  {/if}

  <div class="hl-composer-wrap">
    {#if store.queueItems.length > 0 && !draft}
      <div class="hl-queue" aria-label="Queued messages">
        <div class="hl-queue-head">
          <span class="hl-queue-title"><Icon name="list-checks" size={12} /> {store.queueItems.length} queued</span>
          <span class="ws-faint">runs in order when the turn ends · send now jumps the queue</span>
        </div>
        {#each store.queueItems as item, index (item.id)}
          <div class="hl-queue-item">
            {#if editingId === item.id}
              <textarea class="hl-queue-edit" bind:value={editingText} rows="2" aria-label="Edit the queued message"
                onkeydown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void saveEdit(item); }
                  if (event.key === 'Escape') editingId = null;
                }}></textarea>
              <span class="hl-queue-actions">
                <button type="button" class="ws-btn-tiny" title="Save the edit" onclick={() => void saveEdit(item)}>
                  {#if queueBusy === item.id}<Spinner size={10} />{:else}<Icon name="check" size={12} />{/if} Save
                </button>
                <button type="button" class="ws-btn-tiny" title="Cancel" aria-label="Cancel editing" onclick={() => (editingId = null)}><Icon name="x" size={12} /></button>
              </span>
            {:else}
              <span class="hl-queue-text" title={item.text}>{item.text}</span>
              <span class="hl-queue-actions">
                {#if item.attachments?.length}<span class="hl-chip" title="Attachments"><Icon name="paperclip" size={11} />{item.attachments.length}</span>{/if}
                <button type="button" class="ws-btn-tiny hl-queue-send" title="Send now: jumps the queue and interrupts the running turn" onclick={() => void sendQueuedNow(item)}>
                  {#if queueBusy === item.id}<Spinner size={10} />{:else}<Icon name="zap" size={12} />{/if} Send now
                </button>
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Edit this message" aria-label="Edit this message" onclick={() => startEdit(item)}><Icon name="pencil" size={12} /></button>
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Move up" aria-label="Move up" disabled={index === 0} onclick={() => void moveQueued(item, -1)}><Icon name="chevron-up" size={12} /></button>
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Move down" aria-label="Move down" disabled={index === store.queueItems.length - 1} onclick={() => void moveQueued(item, 1)}><Icon name="chevron-down" size={12} /></button>
                <button type="button" class="ws-btn-tiny ws-btn-icon" title="Remove from the queue" aria-label="Remove from the queue" onclick={() => void removeQueued(item)}><Icon name="x" size={12} /></button>
              </span>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
    {#if parent && !draft}
      <div class="hl-back-line">
        <button type="button" class="hl-back-btn" class:orch={parentLead === 'orchestrator'} class:master={parentLead === 'change master'}
          title={parentLead ? `Open ${parent.session.title}, the ${parentLead} that ${session?.launchedBy === parent.session.id ? 'started' : 'messaged'} this session` : `Open ${parent.session.title}, the session that started this one`}
          onclick={() => store.selectSession(parent.session.id)}>
          <Icon name="arrow-left" size={12} />
          {#if parentLead}<Icon name={parentLead === 'change master' ? 'target' : 'workflow'} size={12} />Back to {parentLead}{:else}Back to {parent.session.title}{/if}
        </button>
      </div>
    {/if}
    <ModelSwitchDialog />
    {#if session}
      <ClearSessionDialog open={clearOpen} title={session.title} {forgetNote}
        onClearView={clearVisually} onForget={() => void clearAndForget()} onCancel={() => (clearOpen = false)} />
    {/if}
    {#snippet composerControls()}
      <Pickers compact inline />
    {/snippet}
    {#key draft ? `new:${store.scopeId}` : `session:${store.sessionId}`}
      <Composer busy={running && !draft} disabled={!draft && awaitingAnswer} draft={messageDraft(draft ? null : store.sessionId, store.scopeId)}
        placeholder={draft ? 'Describe the task to start the session…' : 'Message the agent…'}
        controls={composerControls}
        onSend={send} onStop={stop} />
    {/key}
    <div class="hl-metrics">
      {#if contextPct !== null}
        <span title={`${fmtTokens(metrics.contextTokens)} of ${fmtTokens(metrics.contextWindow ?? 0)} tokens in the context window`}>ctx {contextPct}% <span class="hl-ctx"><i style={`width:${contextPct}%`}></i></span> {fmtTokens(metrics.contextTokens)}/{fmtTokens(metrics.contextWindow ?? 0)}</span>
      {:else}
        <span>ctx {fmtTokens(metrics.contextTokens)}</span>
      {/if}
      <span class="hl-metric-strong">{fmtTokens(metrics.inputTokens)} in · {fmtTokens(metrics.outputTokens)} out</span>
      {#if metrics.cacheReadTokens > 0}<span>cache {fmtTokens(metrics.cacheReadTokens)}</span>{/if}
      {#if costUnit === 'credits'}
        <span class="hl-metric-strong" title={metrics.credits == null ? 'The Copilot CLI has not reported AI credits for this session yet' : 'AI credits spent by the Copilot CLI in this session, read from its own usage log'}>{fmtCredits(metrics.credits)}</span>
      {:else}
        <span class="hl-metric-strong">{fmtUsd(metrics.costUsd)}</span>
      {/if}
      {#if metrics.compactions > 0}<span>{metrics.compactions} compaction{metrics.compactions === 1 ? '' : 's'}</span>{/if}
      {#if !draft && session?.skillsUsed?.length}<span title={`Skills used: ${session.skillsUsed.join(', ')}`}>{session.skillsUsed.length} skill{session.skillsUsed.length === 1 ? '' : 's'}</span>{/if}
      {#if store.waitingCount > 0}<span class="warn">{store.waitingCount} waiting for you</span>{/if}
      {#if store.steering.length > 0}<span>{store.steering.length} steering</span>{/if}
      {#if store.queueItems.length > 0}<span>{store.queueItems.length} queued</span>{/if}
      <button type="button" class="hl-verbose" class:on={density === 'detailed'} title={DENSITY_HELP[density]} onclick={cycleDensity}>
        <Icon name="eye" size={11} />
        {density !== 'detailed' && hiddenCount > 0 ? `${density} · ${hiddenCount} hidden` : density}
      </button>
    </div>
  </div>
</div>

<style>
  /* A lead's header: an edge and tint in its colour, and a badge next to the title. The orchestrator is purple, a change master teal. */
  .ws-chat-head.hl-head-lead {
    --lead: var(--lead-orchestrator);
    --lead-text: var(--lead-orchestrator-text);
    box-shadow: inset 3px 0 0 var(--lead);
    padding-left: 12px;
    background: linear-gradient(90deg, color-mix(in srgb, var(--lead) 18%, transparent), transparent 70%);
  }
  .ws-chat-head.hl-head-lead.master { --lead: var(--lead-master); --lead-text: var(--lead-master-text); }
  .hl-lead-badge {
    display: inline-flex; align-items: center; gap: 5px; flex: none;
    padding: 2px 9px; font-size: 11.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase;
    color: var(--bg); background: var(--lead); border: 1px solid var(--lead);
  }
  .hl-back-line { display: flex; margin: 0 0 6px; }
  .hl-back-btn {
    display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; font-size: 12px; cursor: pointer;
    color: var(--text); background: var(--surface); border: 1px solid var(--border);
  }
  .hl-back-btn:hover { border-color: var(--primary); }
  .hl-back-btn.orch { color: var(--lead-orchestrator-text); border-color: color-mix(in srgb, var(--lead-orchestrator) 60%, var(--border)); }
  .hl-back-btn.master { color: var(--lead-master-text); border-color: color-mix(in srgb, var(--lead-master) 60%, var(--border)); }
  .hl-skills-list { min-width: 220px; max-width: 320px; max-height: 320px; overflow-y: auto; padding: 4px; }
  .hl-skills-empty { display: flex; align-items: center; gap: 6px; padding: 6px 8px; color: var(--muted); font-size: 12px; }
  .hl-skills-load { display: flex; align-items: baseline; gap: 12px; padding: 4px 8px; font-size: 12.5px; }
  .hl-skills-load-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-skills-load-time { flex: none; color: var(--faint); font: 11.5px var(--mono); }
  .ws-chat { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr) auto; height: 100%; }
  .ws-messages-wrap { position: relative; min-height: 0; display: grid; grid-template-rows: minmax(0, 1fr); }
  .hl-session-title { font-size: 15px; max-width: 60ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-title-emoji { flex: none; font-size: 16px; line-height: 1; }
  .ws-chat-head { display: grid; gap: 2px; padding: 2px; border-bottom: 1px solid var(--border); }
  .hl-user-text { white-space: pre-wrap; }
  .hl-fold-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .hl-fold-toggle { flex: none; display: inline-flex; padding: 1px; color: inherit; opacity: .75; background: transparent; border: 0; cursor: pointer; }
  .hl-fold-toggle:hover { opacity: 1; }
  .hl-fold-preview { flex: 1; min-width: 0; padding: 0; text-align: left; font: inherit; font-size: 12px; color: var(--muted); background: transparent; border: 0; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .hl-fold-preview:hover { color: var(--text); }
  .hl-composer-wrap { display: grid; gap: 2px; }
  .hl-verbose { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; padding: 1px 6px; background: transparent; border: 1px solid transparent; color: var(--muted); font: 10.5px var(--mono); cursor: pointer; }
  .hl-verbose:hover { color: var(--text); border-color: var(--border-strong); }
  .hl-verbose.on { color: var(--primary); border-color: rgba(217, 164, 65, 0.35); }
  .hl-draft-note { padding: 8px 4px; }
  /* The queue sits right above the composer: it is the next thing the agent will do. */
  .hl-queue { border: 1px solid var(--border-strong); border-left: 2px solid var(--primary); background: #1d1a16; display: grid; }
  .hl-queue-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 5px 9px; border-bottom: 1px solid var(--border); font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .hl-queue-title { display: inline-flex; align-items: center; gap: 5px; color: var(--primary); }
  .hl-queue-item { display: flex; align-items: flex-start; gap: 8px; padding: 5px 9px; border-top: 1px solid rgba(214, 196, 172, 0.08); }
  .hl-queue-item:first-of-type { border-top: 0; }
  .hl-queue-text { flex: 1; min-width: 0; font: 12.5px/1.45 var(--chat); color: var(--text); white-space: pre-wrap; overflow: hidden; display: -webkit-box; line-clamp: 2; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .hl-queue-actions { display: inline-flex; align-items: center; gap: 4px; flex: none; }
  .hl-queue-send { color: var(--primary); border-color: rgba(217, 164, 65, 0.45); }
  .hl-queue-send:hover:not(:disabled) { background: rgba(217, 164, 65, 0.12); }
  .hl-queue-edit { flex: 1; min-width: 0; resize: vertical; background: #241f1b; color: var(--text); border: 1px solid var(--border-strong); font: 12.5px/1.45 var(--chat); padding: 5px 7px; }
  .hl-compaction { text-align: center; padding: 4px; }
  .hl-process { display: grid; gap: 6px; }
  .hl-process-head { display: flex; align-items: center; gap: 7px; width: 100%; padding: 3px 8px; background: transparent; border: 1px dashed var(--border); color: var(--muted); font: 11.5px var(--mono); text-align: left; cursor: pointer; }
  .hl-process-head:hover { border-color: var(--border-strong); color: var(--text); }
  .hl-process-label { text-transform: uppercase; letter-spacing: .08em; font-size: 10.5px; }
  .hl-process-sum { color: var(--faint); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-process-body { display: grid; gap: 6px; padding-left: 10px; border-left: 1px solid var(--border); }
  .ws-working { display: flex; align-items: center; gap: 7px; color: var(--muted); font: 11px var(--mono); text-transform: uppercase; letter-spacing: .06em; padding: 2px 4px; }
  .hl-next, .hl-links { border: 1px dashed var(--border-strong); padding: 9px 11px; display: grid; gap: 7px; background: #1d1a16; }
  .hl-next-label { font: 10.5px var(--mono); text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
  .hl-next-buttons { display: flex; gap: 7px; flex-wrap: wrap; }
  .hl-quote-btn {
    position: fixed; z-index: 60; transform: translate(-50%, -100%);
    display: inline-flex; align-items: center; gap: 6px;
    background: #2a2413; color: var(--accent); border: 1px solid var(--primary);
    font: 11.5px var(--mono); padding: 5px 9px; cursor: pointer; box-shadow: var(--shadow-pop);
  }
  .hl-quote-btn:hover { background: #38301a; }
  .hl-has-actions { position: relative; }
  .ws-msg-user.hl-has-actions { align-items: flex-start; gap: 4px; }
  .ws-msg-user.hl-has-actions .hl-msg-quote { order: -1; }
  .hl-msg-quote {
    opacity: 0; flex: none; align-self: flex-start; display: inline-flex; padding: 3px 5px;
    background: transparent; border: 1px solid transparent; color: var(--faint); cursor: pointer;
  }
  .hl-msg-copilot.hl-has-actions .hl-msg-quote { position: absolute; top: 0; right: 0; }
  .hl-has-actions:hover .hl-msg-quote, .hl-msg-quote:focus-visible { opacity: 1; }
  .hl-msg-quote:hover { color: var(--accent); border-color: var(--border-strong); background: #2a2413; }
  .hl-struck { text-decoration: line-through; }
  .hl-cancelled-actions { display: flex; gap: 6px; margin-top: 6px; }
  .hl-error-banner { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .ws-bubble-cancelled { opacity: .72; border-style: dashed; }
</style>
