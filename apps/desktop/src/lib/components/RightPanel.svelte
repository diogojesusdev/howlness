<script lang="ts">
/**
 * The side panel on the right of the chat: one panel, a tab per view. OpenSpec Overview (an OpenSpec workspace: the
 * same change drawn as a graph, the first tab and the default), All changes (every open change with what it waits for,
 * carrying the count of sessions that wait for the user) and Session artifacts (when this session has something for it:
 * its own artifacts or one opened here from a link), Sub-agents (every sub-agent of this session, to follow, stop and write
 * to; ADR-0085) and Running (its background commands, ADR-0054) are
 * the tabs of it, so one body shows at a time and a collapsed
 * panel is one strip instead of one strip per subject. The OpenSpec progress column (`ChangeProgressColumn`, later the
 * Overview's Summary) is deprecated in favour of the graph and no longer shown anywhere (ADR-0037).
 *
 * The panel exists only when there is something in it: no tab, no sidebar and no column (the chat takes the width
 * back; ADR-0049). Both bodies stay mounted (the inactive one is hidden), so switching tabs keeps the change overview
 * and the artifact reader as they were. Open state and the picked tab are remembered per workspace
 * (`lib/rightPanel.ts`); what the user asked to see is followed here: a publish that asks to be shown, a link to an artifact, a change that started waiting for an
 * answer.
 */
import type { RepoArtifact } from '@howlness/protocol';
import { untrack } from 'svelte';
import { markSeen, readSeen, unseenCount, writeSeen, type Seen } from '../artifactsSeen';
import { needsByChange } from '../openspec/needs';
import { panelTabs, readPanelState, resolveTab, writePanelState, type PanelTab } from '../rightPanel';
import { workRows } from '../runningWork';
import { sessionArtifactList } from '../sessionArtifacts';
import { scopeViewAllowed } from '../noWorkspace';
import { store } from '../store.svelte';
import { agentEntries } from '../subagentsPanel';
import { toolDisplayName, toolRowTitle } from '../toolText';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import SideDock from '../ui/SideDock.svelte';
import TabDockPanel from '../ui/TabDockPanel.svelte';
import ChangesBoard from '../openspec/ChangesBoard.svelte';
import ChangeGraphColumn from '../openspec/ChangeGraphColumn.svelte';
import RunningWork from './RunningWork.svelte';
import SessionArtifacts from './SessionArtifacts.svelte';
import SideChat from './SideChat.svelte';
import SubagentsPanel from './SubagentsPanel.svelte';

let { scopeId, openspec }: { scopeId: string; openspec: boolean } = $props();

/** The workspace as a plain value: an artifact read that lands after the panel moved to another workspace must not read
 *  the reactive prop of a component that is gone (Svelte calls that a stale derived). */
let currentScope = untrack(() => scopeId);
$effect(() => {
  currentScope = scopeId;
});

/** Read before the first paint: a workspace the user collapsed must not flash open, nor show the other tab. */
let panelScope: string | null = untrack(() => scopeId);
let open = $state(untrack(() => readPanelState(scopeId).open));
let picked = $state<PanelTab | null>(untrack(() => readPanelState(scopeId).tab));
let seen = $state<Seen>(untrack(() => readSeen(scopeId)));
/** An artifact of another session opened here (a link in the chat): listed on top of this session's own. */
let pinnedId = $state<string | null>(null);
/** The artifact the reader was asked to show; a new object each time, so asking for the same one again works. */
let reveal = $state<{ id: string } | null>(null);

const sessionId = $derived(store.sessionId);
/** "No workspace" has no Workspace artifacts tab to open from here. */
const internal = $derived(!!store.scope(scopeId)?.internal);
const list = $derived(sessionArtifactList({
  scopeId,
  sessionId,
  loadedScope: store.artifactsScope,
  artifacts: store.repoArtifacts,
  pinnedId,
}));
/** The artifacts tab is there only when this session has something in it. */
const hasArtifactsTab = $derived(list.length > 0);
/** The last tool each sub-agent of this session called, so its row says what it does now. */
let activity = $state<Record<string, string>>({});
$effect(() => store.onEvent((event) => {
  if (event.type !== 'tool.start' || !store.subagents.some((agent) => agent.childId === event.sessionId)) return;
  activity[event.sessionId] = `${toolDisplayName(event.name)} ${toolRowTitle(event.title, event.args)}`;
}));
const agents = $derived(agentEntries({
  infos: store.subagents,
  sessions: store.app?.sessions ?? [],
  timeline: store.timeline,
  activity,
  turnLive: (store.app?.sessions.find((session) => session.id === sessionId)?.state ?? 'idle') === 'running',
}));
const agentsLive = $derived(agents.filter((entry) => entry.live).length);
const agentsNeed = $derived(agents.filter((entry) => entry.needs).length);
const work = $derived(workRows(store.background));
const workLive = $derived(work.filter((row) => row.live).length);
let revealWork = $state<{ key: string } | null>(null);
let revealAgent = $state<{ key: string } | null>(null);
/** The side chat of the open session: a discardable conversation beside it (ADR-0058). */
const sideChat = $derived(sessionId ? store.sideSessions[sessionId] ?? null : null);
const tabs = $derived(panelTabs({ openspec, artifacts: hasArtifactsTab, side: !!sideChat, subagents: agents.length > 0, running: work.length > 0 }));
const active = $derived(resolveTab(tabs, picked));
const needs = $derived(needsByChange(store.sessionIndex.all, scopeId, store.sessionIndex, store.sessionId));
const needsTotal = $derived([...needs.values()].reduce((sum, count) => sum + count, 0));
const unseen = $derived(unseenCount(list, seen));

const needsBadge = $derived(needsTotal > 0
  ? { text: String(needsTotal), title: `${needsTotal} session${needsTotal === 1 ? '' : 's'} wait for your answer`, tone: 'warn' }
  : undefined);
/** What the artifacts tab has for the user: how many are new, else how many there are. */
const artifactsBadge = $derived(list.length > 0
  ? (unseen > 0
    ? { text: String(unseen), title: `${unseen} published or changed since you last opened ${unseen === 1 ? 'it' : 'them'}`, tone: 'accent' }
    : { text: String(list.length), title: `${list.length} published in this session` })
  : undefined);

/** A side chat that waits for an answer says so on its tab, as a session in the list does. */
const sideBadge = $derived(sideChat?.state === 'needs' ? { text: '1', title: 'The side chat waits for your answer', tone: 'warn' } : undefined);

// Another workspace has its own panel: its own open state, its own tab, its own seen marks.
$effect(() => {
  const id = scopeId;
  if (id === panelScope) return;
  panelScope = id;
  const state = readPanelState(id);
  open = state.open;
  picked = state.tab;
  seen = readSeen(id);
  pinnedId = null;
  reveal = null;
});

function remember(): void {
  writePanelState(scopeId, { open, tab: picked });
}

function setOpen(next: boolean): void {
  open = next;
  remember();
}

function pick(id: string): void {
  picked = id as PanelTab;
  remember();
}

/** Shows a tab and opens the panel for it: what an event about this workspace does, never a background one. */
function show(id: PanelTab): void {
  picked = id;
  open = true;
  remember();
}

/** A publish_artifact or a link asked for an artifact in this panel: show its tab, opened, with it in the reader. */
$effect(() => {
  const wanted = store.pendingArtifact;
  if (!wanted?.panel) return;
  if (store.artifactsScope !== scopeId) return;
  if (!store.repoArtifacts.some((artifact) => artifact.id === wanted.id)) return;
  store.pendingArtifact = null;
  pinnedId = wanted.id;
  reveal = { id: wanted.id };
  show('artifacts');
});

/** A side chat was just started for this session (or its tab was asked for): show it, opened. */
$effect(() => {
  const wanted = store.pendingSide;
  if (!wanted || wanted !== store.sessionId || !store.sideSessions[wanted]) return;
  store.pendingSide = null;
  show('side');
});

/** A notification in the chat asked to see the command it is about. */
$effect(() => {
  const wanted = store.pendingWork;
  if (!wanted) return;
  store.pendingWork = null;
  if (!work.some((row) => row.key === wanted.key)) return;
  revealWork = wanted;
  show('running');
});

/** A sub-agent in the log was clicked: show the Sub-agents tab with that one opened (ADR-0085). */
$effect(() => {
  const wanted = store.pendingSubagent;
  if (!wanted) return;
  store.pendingSubagent = null;
  if (agents.some((entry) => entry.key === wanted.key)) {
    revealAgent = wanted;
    show('subagents');
    return;
  }
  // Its row is not in this session's list (a history that was cleared): its own session is where it is.
  if (wanted.key.startsWith('agent:')) void store.selectSession(wanted.key.slice('agent:'.length));
});

// A session asked to focus an artifact while the user was on another session, another workspace or another tab: it
// waited for them (lib/artifactFocus.ts), and now that they are here the panel opens on it exactly as a publish does —
// one path, not two. One-shot; dropped when the artifact is gone before they came back.
$effect(() => {
  const id = store.sessionId;
  const wanted = store.waitingFocus(id);
  if (!id || !wanted) return;
  // This workspace's collection is not the loaded one yet: keep waiting for it.
  if (store.artifactsScope !== scopeId) return;
  store.dropFocus(id);
  if (!store.repoArtifacts.some((artifact) => artifact.id === wanted)) return;
  pinnedId = wanted;
  reveal = { id: wanted };
  show('artifacts');
});

// A change that just started waiting for the user is what this workspace is about: bring All changes forward. What
// already waited when the workspace opened is not an event — it is on the tab's badge, and the panel keeps the open
// state the user left it in. So the first look at a workspace (and a load before the session list has arrived) only
// sets the baseline.
let needingFor: string | null = null;
let needing = new Set<string>();
$effect(() => {
  const id = scopeId;
  if (!store.app) return;
  const changes = [...needs.keys()];
  const before = needing;
  const first = id !== needingFor;
  needingFor = id;
  needing = new Set(changes);
  if (first || !openspec) return;
  if (!changes.some((change) => !before.has(change))) return;
  // All changes shows it with the way to answer, and the Overview may be about another change: leave the reader there.
  if (open && (active === 'changes' || active === 'graph')) return;
  show('changes');
});

function seenNow(artifact: RepoArtifact): void {
  seen = markSeen(seen, artifact, store.repoArtifacts);
  writeSeen(currentScope, seen);
}
</script>

{#snippet maximize()}
  <IconButton quiet icon="maximize-2" label="Open the Workspace artifacts tab (everything this workspace's sessions published)" onclick={() => (store.scopeView = 'repoArtifacts')} />
{/snippet}
<!-- Collapsed, one strip says what the whole panel has for the user: what needs an answer, and what is new. -->
{#snippet edge()}
  <span class="rp-edge">
    {#if needsTotal > 0}<Chip variant="count" tone="warn" title={`${needsTotal} session${needsTotal === 1 ? '' : 's'} in this workspace wait for your answer`}>{needsTotal}</Chip>{/if}
    {#if list.length > 0}
      <span class="rp-count" title={`${list.length} artifact${list.length === 1 ? '' : 's'} published in this session${unseen ? `, ${unseen} new` : ''}`}>{list.length}</span>
      {#if unseen > 0}<span class="rp-dot" aria-label={`${unseen} new`}></span>{/if}
    {/if}
    {#if workLive > 0}<span class="rp-count" data-tip={`${workLive} running in the background`}>{workLive}</span>{/if}
    {#if agentsNeed > 0}<Chip variant="count" tone="warn" title={`${agentsNeed} sub-agent${agentsNeed === 1 ? '' : 's'} wait for your answer`}>{agentsNeed}</Chip>
    {:else if agentsLive > 0}<span class="rp-count" data-tip={`${agentsLive} sub-agent${agentsLive === 1 ? '' : 's'} working`}>{agentsLive}</span>{/if}
  </span>
{/snippet}
{#snippet body(tabId: string)}
  {#if tabId === 'graph'}
    <ChangeGraphColumn {scopeId} visible={open && active === 'graph'} />
  {:else if tabId === 'changes'}
    <ChangesBoard {scopeId} visible={open && active === 'changes'} onShowChange={() => pick('graph')} />
  {:else if tabId === 'side'}
    {#if store.sessionId}{#key store.sessionId}<SideChat parentId={store.sessionId} />{/key}{/if}
  {:else if tabId === 'subagents'}
    <SubagentsPanel entries={agents} reveal={revealAgent} visible={open && active === 'subagents'} />
  {:else if tabId === 'running'}
    <RunningWork rows={work} reveal={revealWork} visible={open && active === 'running'} />
  {:else}
    <SessionArtifacts {scopeId} {list} {seen} {reveal} visible={open && active === 'artifacts'} onSeen={seenNow} />
  {/if}
{/snippet}

{#if active}
  <SideDock>
    <TabDockPanel id="right-panel" active={active} onPick={pick} {open} onToggle={setOpen} ariaLabel="Side panel"
      tabs={[
        ...(tabs.includes('changes') ? [{ id: 'changes', title: 'All changes', badge: needsBadge }] : []),
        ...(tabs.includes('graph') ? [{ id: 'graph', title: 'OpenSpec Overview' }] : []),
        ...(tabs.includes('artifacts') ? [{ id: 'artifacts', title: 'Session artifacts', icon: 'artifact' as const, badge: artifactsBadge, actions: scopeViewAllowed('repoArtifacts', internal) ? maximize : undefined }] : []),
        ...(tabs.includes('side') ? [{ id: 'side', title: 'Side chat', icon: 'message-square' as const, badge: sideBadge }] : []),
        ...(tabs.includes('subagents') ? [{ id: 'subagents', title: 'Sub-agents', icon: 'git-fork' as const, badge: agentsNeed > 0
          ? { text: String(agentsNeed), title: `${agentsNeed} sub-agent${agentsNeed === 1 ? '' : 's'} wait for your answer`, tone: 'warn' }
          : agentsLive > 0 ? { text: String(agentsLive), title: `${agentsLive} working now` } : undefined }] : []),
        ...(tabs.includes('running') ? [{ id: 'running', title: 'Running', icon: 'terminal' as const, badge: workLive > 0 ? { text: String(workLive), title: `${workLive} running now` } : undefined }] : []),
      ]}
      {edge} {body} />
  </SideDock>
{/if}

<style>
  /* The strip is 34px wide: its signals stack under the vertical name. */
  .rp-edge { display: flex; flex-direction: column; align-items: center; gap: 5px; }
  .rp-count { font: var(--type-micro) var(--mono); color: var(--muted); border: 1px solid var(--border-strong); padding: 0 4px; line-height: 14px; }
  .rp-dot { display: inline-block; width: 7px; height: 7px; background: var(--primary); flex: none; }
</style>
