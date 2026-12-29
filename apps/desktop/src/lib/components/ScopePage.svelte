<script lang="ts">
import { inFileManager } from '../platform';
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { ChangeGitColumn, OpenSpecOverview, ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { untrack } from 'svelte';
import { api } from '../api';
import { store } from '../store.svelte';
import { fmtUsd } from '../format';
import { openExternal } from '../shell';
import ChatView from './ChatView.svelte';
import Icon from './Icon.svelte';
import Card from '../ui/Card.svelte';
import IconButton from '../ui/IconButton.svelte';
import QuestionLog from '../openspec/QuestionLog.svelte';
import StoreVersion from '../openspec/StoreVersion.svelte';
import { fetchOverview, fetchVersions, onOpenSpecChanged } from '../openspec/openspec.svelte';
import { lastSeen, remember } from '../openspec/lastSeen';
import { progressView } from '../openspec/progress.svelte';
import SessionOpenSpec from '../openspec/SessionOpenSpec.svelte';
import RightPanel from './RightPanel.svelte';
import { isFirstStart } from '../openspec/firstStart';
import RunControl from './RunControl.svelte';
import RunDialog from './RunDialog.svelte';
import OpenSpecTag from './OpenSpecTag.svelte';
import Spinner from './Spinner.svelte';
import Lazy from './Lazy.svelte';
import BranchPicker from './BranchPicker.svelte';
import ChangePicker from './ChangePicker.svelte';
import { newChange } from '../openspec/newChange.svelte';
import { screens } from '../screens';
import { changeGitPath, scopeGitPath, sourceChangeId, sourceColumns, sourceWarnings } from '../sourceControl';
import { changeJiraLink } from '../openspec/changeLinks';
import { terminals } from '../terminals.svelte';
import { overflowView, type OverflowTab } from '../tabOverflow';
import MenuButton from '../ui/MenuButton.svelte';
import MenuItem from '../ui/MenuItem.svelte';
import { scopeRepoWeb } from '../scopeRepo';
import { scopeViewAllowed, scopeViewFor } from '../noWorkspace';
import type { IconName } from '../icons';

let git = $state<ScopeGitRepo[] | null>(null);
let changeGit = $state<ChangeGitColumn[] | null>(null);
let changeGitError = $state<string | null>(null);
let sourceOverview = $state<OpenSpecOverview | null>(null);
let sourceOverviewError = $state<string | null>(null);
let openError = $state<string | null>(null);
let pathCopied = $state(false);
/** Copies the workspace's full path; the path itself says "Copied" for a moment. */
async function copyPath(path: string) {
  try {
    await navigator.clipboard?.writeText(path);
    pathCopied = true;
    setTimeout(() => (pathCopied = false), 1200);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}
let openingIn = $state<'folder' | 'vscode' | null>(null);

const scope = $derived(store.activeScope);
/** "No workspace": the app's private folder, which has no repo, files or terminal to show (`lib/noWorkspace.ts`). */
const internal = $derived(!!scope?.internal);
const run = $derived(store.scopeId ? store.runFor(store.scopeId) : null);
const sessions = $derived(store.scopeSessions.filter((session) => !session.archivedAt));
const needing = $derived(sessions.filter((session) => session.state === 'needs' && !session.questionFor));
const agentsWorking = $derived(sessions.reduce((sum, session) => sum + (session.subagentsRunning ?? 0), 0));
const spent = $derived(store.spend(scope?.id ?? null));
const clone = $derived(scope?.kind === 'repo' ? scope.clone ?? null : null);
let retrying = $state(false);
/** The header's own width: wide enough, the views sit beside the name instead of on a row of their own. */
let mainWidth = $state(0);
/** An OpenSpec header also carries its change picker, so it needs more. When something extra still does not fit, the row wraps. */
const oneRow = $derived(mainWidth >= (store.activeScope?.openspec ? 1360 : 1080));

async function retryClone() {
  const id = scope?.id;
  if (!id) return;
  retrying = true;
  try {
    await api.post(`/api/scopes/${encodeURIComponent(id)}/clone`, {});
  } catch {
    // The scope's own clone state reports the failure.
  } finally {
    retrying = false;
  }
}

// The clone just finished: read the git overview now instead of at the next 10 s poll.
let lastCloneState: string | null = null;
$effect(() => {
  const state = clone?.state ?? null;
  const was = lastCloneState;
  lastCloneState = state;
  if (state === 'ready' && was && was !== 'ready') void loadGit(true);
});

const overview = $derived.by(() => {
  if (!git) return null;
  const first = git.find((item) => !item.sessionId) ?? git[0] ?? null;
  return { repos: git.length, first };
});
/** The branch this header names. Until git was read, the open session's own counts as named, so its chip does not flash and shift the header. */
const workspaceBranch = $derived((git || internal ? overview?.first?.branch : store.activeSession?.branch) ?? null);
/** The workspace's repository page: a repo scope's own repo, or a folder's GitHub-style `origin` from the git read. */
const repoWeb = $derived(scopeRepoWeb(scope, overview?.first ?? null));

/** The checkout the open session works in (its own worktree), shown nested under the folder's branch. */
const sessionTree = $derived.by(() => {
  const id = store.sessionId;
  if (!git || !id) return null;
  return git.find((item) => item.sessionId === id && !item.error) ?? null;
});
const treeName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path;

/** Only the id: the store replaces the scope object on every state push, which must not restart the polling. */
const scopeKey = $derived(scope?.id ?? null);

async function loadChangeGit(id: string, change: string, isCurrent: () => boolean, fresh = false) {
  const polled = changeGitPath(id, change);
  try {
    // A fresh read (Refresh, or opening the Source control view) asks the engine to fetch origin before it reads; the
    // polled read stays on the plain path and its cache, and the engine fetches in the background on its own.
    if (fresh) api.invalidateReads(polled);
    const data = fresh
      ? await api.get<{ columns: ChangeGitColumn[] }>(changeGitPath(id, change, true))
      : await api.cachedGet<{ columns: ChangeGitColumn[] }>(polled, 10_000);
    if (fresh) api.invalidateReads(polled);
    if (!isCurrent()) return;
    changeGit = remember(`source-git\n${id}\n${change}`, data.columns);
    changeGitError = null;
  } catch (error) {
    if (isCurrent()) changeGitError = error instanceof Error ? error.message : String(error);
  }
}

async function loadGit(fresh = false) {
  const id = untrack(() => scopeKey);
  if (!id) return;
  const polled = scopeGitPath(id);
  try {
    // As in loadChangeGit: fresh fetches origin first (awaited by the engine), a poll uses the plain read and its cache.
    if (fresh) api.invalidateReads(polled);
    const data = fresh
      ? await api.get<{ repos: ScopeGitRepo[] }>(scopeGitPath(id, true))
      : await api.cachedGet<{ repos: ScopeGitRepo[] }>(polled, 10_000);
    if (fresh) api.invalidateReads(polled);
    if (id === untrack(() => scopeKey)) git = data.repos;
  } catch {
    // A failed poll keeps what is shown; only a first read that fails shows an empty list.
    if (id === untrack(() => scopeKey) && git === null) git = [];
  }
}

// Only a different folder empties the list: coming back to the tab keeps what is shown and refreshes it in place.
$effect(() => {
  scopeKey;
  untrack(() => { git = null; });
});

$effect(() => {
  const id = scopeKey;
  const change = sourceChange;
  changeGit = id && change ? lastSeen<ChangeGitColumn[]>(`source-git\n${id}\n${change}`) : null;
  changeGitError = null;
  // "No workspace" has no git to poll.
  if (!id || store.tab !== 'workspace' || internal) return;
  let live = true;
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  const refresh = async () => {
    // Each poll spawns several git processes per repo. Skip it while the window
    // is hidden in the tray, and never let polls pile up on each other.
    if (document.hidden || inFlight) return;
    inFlight = true;
    try {
      await Promise.all([loadGit(), change && loadChangeGit(id, change, () => live)]);
    } finally {
      inFlight = false;
    }
  };
  const start = () => {
    if (!timer) timer = setInterval(() => void refresh(), 10_000);
  };
  const stop = () => {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  };
  const onVisibility = () => {
    if (document.hidden) {
      stop();
    } else {
      start();
      void refresh();
    }
  };
  void refresh();
  start();
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    live = false;
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
  };
});

async function openIn(target: 'folder' | 'vscode') {
  openError = null;
  openingIn = target;
  try {
    await store.openIn(target);
  } catch (error) {
    openError = error instanceof Error ? error.message : String(error);
  } finally {
    openingIn = null;
  }
}

// The run dialog is where a workspace starts: the header keeps only its state.
let runDialog = $state(false);

async function stopRun() {
  try {
    await store.stopRun();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
}

function openSession(id: string) {
  store.scopeView = 'sessions';
  void store.selectSession(id);
}

// The header's run state comes with /api/state: while something is starting, catch up on its own.
$effect(() => {
  if (run?.state !== 'starting') return;
  let inFlight = false;
  const timer = setInterval(async () => {
    if (document.hidden || inFlight) return;
    inFlight = true;
    try {
      await store.refreshState();
    } finally {
      inFlight = false;
    }
  }, 2500);
  return () => clearInterval(timer);
});

const tab = $derived(scopeViewFor(store.scopeView, internal));
// A view this scope does not have ("No workspace" has only some) opens Sessions: a restored view, a link, a shortcut.
$effect(() => {
  if (!scopeViewAllowed(store.scopeView, internal)) store.scopeView = 'sessions';
});
// A restored or linked Terminal view where the tab is not offered (Linux) opens the sessions instead.
$effect(() => {
  if (tab === 'terminal' && !store.terminalAvailable) store.scopeView = 'sessions';
});
const artifactCount = $derived(scope && store.artifactsScope === scope.id ? store.repoArtifacts.length : 0);
$effect(() => {
  if (scope?.id) void store.loadArtifacts(scope.id);
});
// The Memory tab's badge: how many notes this folder's memory holds, read without opening the tab.
const memoryCount = $derived(scope && store.memoryScope === scope.id ? store.memoryCount : 0);
$effect(() => {
  const id = scope?.id;
  if (id) untrack(() => void store.loadMemoryCount(id));
});
// OpenSpec folders: the change the OpenSpec Overview column shows, and the step whose questions replace the chat.
const current = $derived(scope?.openspec && progressView.current?.scopeId === scope.id ? progressView.current.change : null);
const openSpecScope = $derived(scope?.openspec ? scope.id : null);
/** Bumped after a checkout moved the folder's branch: the changes on disk may belong to another branch now. */
let overviewReload = $state(0);
let shownOverviewScope: string | null = null;
$effect(() => {
  const id = openSpecScope;
  void overviewReload;
  if (shownOverviewScope !== id) {
    shownOverviewScope = id;
    sourceOverview = id ? lastSeen<OpenSpecOverview>(`overview\n${id}`) : null;
    sourceOverviewError = null;
  }
  if (!id) return;
  let live = true;
  const load = () => void fetchOverview(id).then((next) => {
    if (live) {
      sourceOverview = remember(`overview\n${id}`, next);
      sourceOverviewError = null;
    }
  }, (error) => {
    if (live) sourceOverviewError = error instanceof Error ? error.message : String(error);
  });
  load();
  const stop = onOpenSpecChanged(id, load, 250);
  return () => { live = false; stop(); };
});
const sourceChange = $derived(openSpecScope
  ? sourceChangeId(current?.id ?? null, progressView.pick(openSpecScope), sourceOverview?.changes ?? null, sourceOverview?.archived ?? [])
  : null);
const sourceChangeLabel = $derived(sourceChange
  ? sourceOverview?.changes.find((change) => change.id === sourceChange)?.name
    ?? sourceOverview?.archived.find((change) => change.id === sourceChange)?.name
    ?? sourceChange
  : null);
/** The picked change's Jira issue (the change name carries its key), when a Jira site is set in Settings. */
const jiraLink = $derived(changeJiraLink(sourceChangeLabel, store.app?.settings.jiraBaseUrl ?? null));
const columns = $derived(sourceColumns(scopeKey ?? '', git, sourceChange ? changeGit : null));
const warnings = $derived(sourceWarnings(columns));
const sourceLoading = $derived(sourceChange && !changeGitError ? changeGit === null : git === null);

async function refreshSource() {
  const id = scopeKey;
  const change = sourceChange;
  await Promise.all([loadGit(true), id && change && loadChangeGit(id, change, () => id === scopeKey && change === sourceChange, true)]);
}

// Opening the Source control view fetches the remotes before it reads, so ahead/behind show what is on origin even
// before the engine's 2-minute background fetch. Plain polling stays on the plain reads.
let sourceOpenedFor: string | null = null;
$effect(() => {
  if (tab !== 'source') {
    sourceOpenedFor = null;
    return;
  }
  const id = scopeKey;
  if (!id || sourceOpenedFor === id) return;
  sourceOpenedFor = id;
  void refreshSource();
});

const qa = $derived(scope && progressView.openQa?.scopeId === scope.id ? progressView.openQa : null);
// Opening another session (or a draft) closes the questions modal: the reader moved on.
let qaSession: string | null | undefined;
$effect(() => {
  const key = store.draft ? 'draft' : store.sessionId;
  if (qaSession !== undefined && key !== qaSession) progressView.qa = null;
  qaSession = key;
});
// The Terminal tab's count: its shells keep running when the tab is closed, so the badge says they are there.
const terminalCount = $derived(scope && !internal ? terminals.list(scope.id).length : 0);
$effect(() => {
  const id = scope?.id;
  if (id && !internal) untrack(() => void terminals.load(id).catch(() => undefined));
});
// A tab only OpenSpec folders have falls back to Sessions elsewhere.
$effect(() => {
  if ((tab === 'retro' || tab === 'validate') && scope && !scope.openspec) store.scopeView = 'sessions';
});
// "No workspace" has no capabilities of its own: its sessions follow Configure. Capabilities moved into Workspace
// settings; the old tab name (a canvas link, a saved view) lands there.
$effect(() => {
  if (tab === 'capabilities' && scope) {
    store.scopeSettingsSub = 'skills';
    store.scopeView = 'settings';
  }
});
/** How many capabilities this workspace switched for itself: the Capabilities tab's badge. */
const capabilityBadge = $derived(scope ? store.app?.capabilityOverrides?.[scope.id] ?? 0 : 0);

// An OpenSpec update (the folder's skills are older than the CLI) is shown as a badge on the Workspace settings tab, where the
// update control lives now. StoreVersion reports changes (an update, a check) back through `onavailable`.
let updateAvailable = $state(false);
$effect(() => {
  const id = openSpecScope;
  updateAvailable = false;
  if (!id) return;
  let live = true;
  fetchVersions(id).then((versions) => { if (live) updateAvailable = versions.behind; }, () => undefined);
  return () => { live = false; };
});

type View = typeof store.scopeView;
interface ExtraTab extends OverflowTab {
  id: View;
  label: string;
  /** A shorter name for the one-row header, where width is tight. */
  short?: string;
  icon: IconName;
  description?: string;
  badges: { text: string; title: string; tone: string }[];
}
const count = (n: number, title: string): ExtraTab['badges'] => (n > 0 ? [{ text: String(n), title, tone: '' }] : []);
const extraTabs = $derived.by((): ExtraTab[] => {
  const list: ExtraTab[] = [];
  const add = (tab: Omit<ExtraTab, 'badge'>) => list.push({ ...tab, badge: tab.badges.length > 0 });
  // The change carries the result as a badge; this is the full report behind it.
  if (scope?.openspec) add({ id: 'validate', label: 'OpenSpec validate', icon: 'list-checks', description: 'Runs openspec validate and openspec doctor for this workspace', badges: [] });
  if (scope?.openspec) add({ id: 'retro', label: 'Retro', icon: 'clock', description: 'Questions, decisions and corrections of the change', badges: [] });
  add({ id: 'notes', label: 'My notes', description: 'Your own notes; sessions only see what you quote', icon: 'square-pen', badges: [] });
  add({ id: 'memory', label: 'Memory', icon: 'memory', description: 'What every session of this folder is shown when it opens', badges: count(memoryCount, 'Notes in memory') });
  add({
    id: 'settings', label: 'Workspace settings', icon: 'sliders',
    description: scope?.openspec ? 'Per-stage models, the OpenSpec version, and the capabilities this workspace\'s sessions may use' : 'What sessions in this workspace may use, and what it switched for itself against the app-wide settings',
    badges: [
      ...count(capabilityBadge, 'Capabilities this workspace switched for itself'),
      ...(scope?.openspec && updateAvailable ? [{ text: '↑', title: 'An OpenSpec update is available', tone: 'warn' }] : []),
    ],
  });
  return list.filter((item) => scopeViewAllowed(item.id, internal));
});
/** The labelled views, in the order Ctrl+1 to Ctrl+5 pick them (`store.pickMainView`). */
const allMainTabs = $derived.by((): ExtraTab[] => {
  const list: ExtraTab[] = [
    { id: 'sessions', label: 'Sessions', icon: 'messages', badges: count(needing.length, 'Questions for you').map((badge) => ({ ...badge, tone: 'warn' })) },
    { id: 'source', label: 'Source control', icon: 'git-branch', description: warnings.length ? warnings.map((warning) => warning.label).join(', ') : undefined, badges: [] },
    scope?.openspec
      ? { id: 'artifacts', label: 'OpenSpec artifacts', icon: 'files', description: 'The open change and what the branch changed, marked against its base', badges: [] }
      : { id: 'artifacts', label: 'Files', icon: 'files', description: 'Browse and edit the files', badges: [] },
    { id: 'repoArtifacts', label: 'Workspace artifacts', short: 'Artifacts', icon: 'artifact', description: 'Designs, mockups, prototypes and reports the sessions made, kept by howlness outside the repo', badges: count(artifactCount, 'Artifacts') },
    ...(store.terminalAvailable ? [{ id: 'terminal' as const, label: 'Terminal', icon: 'terminal' as const, description: 'Interactive shells in this folder (Ctrl+Shift+` for a new one)', badges: count(terminalCount, 'Open shells') }] : []),
  ];
  return list.filter((item) => scopeViewAllowed(item.id, internal));
});
/** Nobody worked here yet: one message box, and every other view waits in More (ADR-0077). */
const firstStart = $derived(isFirstStart({
  openspec: !!scope?.openspec && openSpecScope === scope.id,
  changes: sourceOverview ? { open: sourceOverview.changes.length, archived: sourceOverview.archived.length } : null,
  sessions: store.scopeSessions,
}));
const mainTabs = $derived(firstStart ? allMainTabs.filter((item) => item.id === 'sessions') : allMainTabs);
const moreTabs = $derived(firstStart ? [...allMainTabs.filter((item) => item.id !== 'sessions').map((item) => ({ ...item, badge: false })), ...extraTabs] : extraTabs);
const tabsView = $derived(overflowView(moreTabs, tab));
// The box is the Workspace Master's own composer, so a workspace opened with no session gets its Workspace Master.
let startedLeadFor: string | null = null;
$effect(() => {
  const id = scope?.id;
  if (!firstStart || !id || startedLeadFor === id || store.draft || store.activeSession || tab !== 'sessions') return;
  startedLeadFor = id;
  void store.openWorkspaceMaster(id).catch(() => undefined);
});
</script>

<div class="hz-main" bind:clientWidth={mainWidth}>
  {#snippet openspecHead(session: SessionSummary)}<SessionOpenSpec {session} />{/snippet}
  <div class="hz-head" class:hz-one={oneRow} class:hz-slim={mainWidth > 0 && mainWidth <= 620}>
    <!-- Kind and path live in the icon and its tooltips, so the name row stays one short line. -->
    <span class="ws-key hz-kind" title={scope?.kind === 'repo' ? 'A repo' : scope?.internal ? 'No workspace' : 'A folder'}>
      <Icon name={scope?.kind === 'repo' ? 'worktree' : scope?.internal ? 'circle-dashed' : 'folder'} size={17} stroke={1.8} />
    </span>
    <h2 class="hz-name" title={scope?.path ?? undefined}>{scope?.internal ? 'No workspace' : scope?.label}</h2>
    {#if scope?.openspec}
      <OpenSpecTag info={scope.openspec} size={12} quiet />
    {/if}
    {#if !internal}
    <span class="hz-git">
      {#if scope?.kind === 'repo'}
        {#if clone?.state === 'cloning'}
          <span class="ws-faint small" title="The repo is being cloned into the app's own copy"><Spinner size={11} /> Cloning…</span>
        {:else if clone?.state === 'failed'}
          <span class="small hz-clone-err" title={clone.error}>Clone failed: {clone.error}</span>
          <Button size="sm" action="refresh" quiet busy={retrying} disabled={retrying} onclick={() => void retryClone()}>Retry</Button>
        {:else if overview && overview.repos > 0}
          {#if overview.first && !overview.first.error}
            <BranchPicker scopeId={scope!.id} branch={overview.first.branch} onchanged={() => void loadGit(true)} onOpenSession={openSession} />
          {/if}
        {:else}
          <span class="ws-faint small" title="Source control">Nothing checked out yet: new sessions run in the app's clone.</span>
        {/if}
      {:else if overview?.first}
        {@const item = overview.first}
        {#if item.error}
          {#if /not a git/i.test(item.error)}
            <span class="ws-faint small">Not a git repo</span>
          {:else}
            <Chip tone="err" title="Source control"><Icon name="circle-alert" size={12} />git error</Chip>
          {/if}
        {:else}
          <BranchPicker scopeId={scope!.id} branch={item.branch} onchanged={() => void loadGit(true)} onOpenSession={openSession} />
          <!-- Git status (behind, ahead, changes, PR) is on the Source control tab; only where this session works stays. -->
          {#if sessionTree}
            <Chip tone="accent" class="hz-tree" title={`This session works in its own worktree: ${sessionTree.path}`}><Icon name="worktree" size={12} />{treeName(sessionTree.path)}</Chip>
          {/if}
        {/if}
      {:else if git || internal}
        <span class="ws-faint small">Not a git repo</span>
      {/if}
    </span>
    {/if}
    {#if scope?.openspec && !firstStart}
      <!-- The change the OpenSpec views show, after the branch picker: picking one switches the view and, for an
           active change, its branch when the checkout is on another one. -->
      <ChangePicker scopeId={scope.id} changes={sourceOverview?.changes ?? null} archived={sourceOverview?.archived ?? []} current={sourceChange}
        onchanged={() => { void loadGit(true); overviewReload += 1; }} onOpenSession={openSession} />
      <!-- What the rail's Change row used to offer (and the rail's + menu still offers as New change, through the
           same flow): the Workspace Master opens with a prompt to edit, so a change starts with a sentence and no set-up step. -->
      <Button size="sm" icon="plus" quiet class="hz-new-change" title="Start a new OpenSpec change: the Workspace Master opens with a prompt to edit"
        onclick={() => newChange.open(scope?.id)}>New change…</Button>
    {/if}
    <!-- The views people use all day are named; the rest are in More, where the one that is open shows as a tab too. A pane
         too narrow for the names shows the icons, whose names are on hover and focus (data-label). -->
    <nav class="ws-tabs hz-tabs" aria-label="Scope views">
      {#each mainTabs as item, index (item.id)}
        <Tab class="hz-tab" selected={tab === item.id} aria-label={item.label} data-label={item.label} aria-description={item.description} aria-keyshortcuts={`Control+${index + 1}`} onclick={() => store.pickScopeView(item.id)}>
          <Icon name={item.icon} size={15} /><span class="hz-tab-name">{(oneRow && 'short' in item ? item.short : null) ?? item.label}</span>
          {#if item.id === 'source'}
            {#each warnings as warning (warning.icon)}
              <span class="scm-warning" class:ci={warning.tone === 'err'} data-tip={warning.label} aria-hidden="true"><Icon name={warning.icon} size={11} /></span>
            {/each}
          {/if}
          {#each item.badges as badge (badge.title)}<span class={`ws-tab-badge ${badge.tone}`.trim()} data-tip={badge.title}>{badge.text}</span>{/each}
        </Tab>
      {/each}
      {#each tabsView.visible as extra (extra.id)}
        <Tab class="hz-tab" selected aria-label={extra.label} data-label={extra.label} aria-description={extra.description}>
          <Icon name={extra.icon} size={15} /><span class="hz-tab-name">{extra.label}</span>
        </Tab>
      {/each}
      <span class="hz-tabs-more">
        <MenuButton text="More" class="hz-more" label={tabsView.dot ? 'More views (something needs a look)' : 'More views'}>
          {#each moreTabs as extra (extra.id)}
            <MenuItem title={extra.description} aria-current={tab === extra.id ? 'page' : undefined} onclick={() => store.pickScopeView(extra.id)}>
              <Icon name={extra.icon} size={14} /><span class="hz-more-name">{extra.label}</span><span class="grow"></span>
              {#each extra.badges as badge (badge.title)}<span class={`ws-tab-badge ${badge.tone}`.trim()} aria-label={badge.title}>{badge.text}</span>{/each}
            </MenuItem>
          {/each}
        </MenuButton>
        {#if tabsView.dot}<span class="hz-more-dot" aria-hidden="true"></span>{/if}
      </span>
    </nav>
    <span class="hz-state">
      <!-- An OpenSpec workspace runs per code repo (Code, in the progress column), not as one workspace. -->
      {#if !scope?.openspec && !internal}
        <RunControl {run} onDialog={() => (runDialog = true)} onStop={stopRun} onOpen={openSession} />
      {/if}
      {#if needing.length > 0}
        <button type="button" class="ws-tag warn ws-tag-button" title="Open the question" onclick={() => openSession(needing[0]!.id)}>
          <Icon name="message-circle-question" size={13} />{needing.length} question{needing.length === 1 ? '' : 's'} for you
        </button>
      {/if}
      {#if agentsWorking > 0}
        <Chip variant="tag" class="ws-sa-tag" title="Sub-agents running right now"><Icon name="git-fork" size={13} /> {agentsWorking} sub-agent{agentsWorking === 1 ? '' : 's'} working</Chip>
      {/if}
      {#if openError}<span class="ws-err small" role="alert">{openError}</span>{/if}
    </span>
    <span class="hz-right">
      {#if spent > 0}<span class="hz-credits" title="Estimated spend of this scope">{fmtUsd(spent)}</span>{/if}
      <span class="hz-open">
        {#if scope?.path && !internal}
          <IconButton quiet size="md" icon={pathCopied ? 'check' : 'copy'} label={pathCopied ? 'Path copied' : `Copy the path ${scope.path}`} onclick={() => copyPath(scope.path!)} />
        {/if}
        {#if !internal}
          <IconButton quiet size="md" icon="open-explorer" label={scope?.path ? `Open ${scope.path} ${inFileManager()}` : `Open the folder ${inFileManager()}`} busy={openingIn === 'folder'} disabled={openingIn !== null} onclick={() => openIn('folder')} />
          <IconButton quiet size="md" action="open-vscode" label="Open the folder in VS Code" busy={openingIn === 'vscode'} disabled={openingIn !== null} onclick={() => openIn('vscode')} />
        {/if}        {#if jiraLink}
          <IconButton quiet size="md" icon={jiraLink.icon} label={jiraLink.label} title={jiraLink.title} onclick={() => openExternal(jiraLink.url)} />
        {/if}
        {#if repoWeb}
          <IconButton quiet size="md" icon="github" label={repoWeb.label} onclick={() => openExternal(repoWeb.url)} />
        {/if}
      </span>
    </span>
  </div>



  <div class="ws-panes">
    {#if tab === 'sessions'}
      <div class="hz-sessions-row">
      <div class="ws-main hz-chat-pane">
        {#if store.reviewChat}
          <!-- That session is open beside its pull request in PR Reviews: one chat at a time. -->
        {:else if store.draft}
          <ChatView draft />
        {:else if store.activeSession}
          {#if scope?.openspec}<ChatView head={openspecHead} {workspaceBranch} {firstStart} />{:else}<ChatView {workspaceBranch} />{/if}
        {:else}
          <!-- A workspace with no session to open says so, in the app's empty-pane card (`hl-empty`): nothing is
               loading, so nothing spins. Starting one is the rail's and the header's job (`+ New session` in the
               workspace row, `New change…`), so the card carries no buttons. -->
          <div class="ws-chat ws-chat-empty">
            <Card variant="empty">
              <h2>No session yet</h2>
              <p>Start one with <strong>+ New session</strong> in the workspace row on the left{scope?.openspec ? ', or a new change with New change… above' : ''}.</p>
            </Card>
          </div>
        {/if}
      </div>
      {#if scope && !firstStart}
        <RightPanel scopeId={scope.id} openspec={!!scope.openspec} />
      {/if}
      </div>
    {:else if tab === 'source'}
      <Lazy load={screens.source} props={{ columns, change: changeGit?.length ? sourceChangeLabel : null, loading: sourceLoading, error: changeGitError ?? sourceOverviewError, onRefresh: refreshSource, onOpenSession: openSession }} />
    {:else if tab === 'retro' && scope?.openspec}
      <Lazy load={screens.retro} props={{ scopeId: scope.id }} />
    {:else if tab === 'validate' && scope?.openspec}
      <Lazy load={screens.validate} props={{ scopeId: scope.id, change: sourceChangeLabel }} />
    {:else if tab === 'terminal' && store.terminalAvailable}
      <Lazy load={screens.terminal} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'repoArtifacts'}
      <Lazy load={screens.repoArtifacts} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'notes'}
      <Lazy load={screens.notes} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'memory'}
      <Lazy load={screens.memory} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'settings'}
      <Lazy load={screens.workspaceSettings} props={{ scopeId: scope?.id ?? '', onavailable: (available: boolean) => (updateAvailable = available) }} />
    {:else}
      <Lazy load={screens.artifacts} props={{ scopeId: scope?.id ?? '', isOpenspec: !!scope?.openspec, change: scope?.openspec ? (current?.id ?? progressView.pick(scope.id)) : null,
        onOpenChange: (id: string) => { if (scope) progressView.choose(scope.id, id); store.scopeView = 'sessions'; } }} />
    {/if}
  </div>
</div>

{#if runDialog && scope}
  <RunDialog scopeId={scope.id} label={scope.label} {run} onClose={() => (runDialog = false)} />
{/if}

<!-- The Clarify questions and answers open over the page, never in place of the chat: the session stays readable
     behind the modal, and closing it brings the reader back to the same conversation. -->
{#if qa}
  <QuestionLog questions={qa.questions} onClose={() => (progressView.qa = null)} />
{/if}

<style>
  .scm-warning { display: inline-flex; color: var(--warn); }
  /* The views are part of the header: a row of their own in a narrow pane, beside the name and branch in a wide one. */
  .hz-head { border-bottom: 1px solid var(--hairline); }
  .hz-head > .hz-tabs { order: 10; flex: 1 1 100%; min-width: 0; margin: 0 -8px; border-bottom: 0; }
  .hz-head.hz-one { padding-top: 0; }
  .hz-head.hz-one > .hz-tabs { order: 0; flex: 0 0 auto; margin: 0 0 0 8px; padding: 0; }
  .hz-head.hz-one > :global(.hz-tabs .hz-tab) { padding: 8px 6px; }
  .hz-head.hz-one .hz-name { max-width: 24ch; }
  /* A narrow pane keeps the icons; the names stay on hover and focus (`data-label`). */
  .hz-head.hz-slim > :global(.hz-tabs .hz-tab-name) { display: none; }
  .scm-warning.ci { color: color-mix(in srgb, var(--error) 75%, var(--text)); }
  .hz-clone-err { color: var(--error); min-width: 0; max-width: 60ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The workspace's folder, said once here: a session header used to repeat it under every session. It is the flexible
     part of the header row: it takes the room that is left (at least a stub, at most 72 characters) and is ellipsized
     there, while the name, the chips and the open buttons keep the width they need. */
  /* The workspace's kind is its glyph alone, in the accent colour: no filled square. */
  .ws-key.hz-kind { padding: 0 2px; background: transparent; color: var(--accent); }
  /* The workspace header is borderless chrome: its tags and chips keep their colours and their heights, with no
     outline at rest; the interactive ones (pickers, buttons, the question tag) keep the box on keyboard focus. */
  .hz-head :global(.hl-chip.err),
  .hz-head :global(.hl-chip.hz-tree),
  .hz-head :global(.ws-sa-tag),
  .hz-head :global(.ws-tag.ws-tag-button) { border-color: transparent; }
  /* The branch is shown whole; it is cut only when it alone is wider than the header. */
  :global(.hz-branch) { max-width: 100%; min-width: 0; }
  .hz-main { height: 100%; }
  /* Workspace settings: a subtab row over the active section. */
  .ws-panes { min-height: 0; }
  /* A workspace with no session to open: the app's empty-pane card in the middle of the pane. The pane's one row
     takes the height the chat would, so the card sits in the middle and never at the top. */
  .ws-chat-empty { grid-template-rows: minmax(0, 1fr); place-items: center; padding: 20px; }
  /* The chat, and on its right the side panel when it has something to show (an OpenSpec workspace, or artifacts). */
  .hz-sessions-row { display: flex; min-width: 0; min-height: 0; height: 100%; }
  .hz-sessions-row > .hz-chat-pane { flex: 1; min-width: 0; overflow-x: clip; }
  /* At very narrow widths the progress column goes above the chat instead of squeezing it. */
  @media (max-width: 700px) {
    /* Stacked, the side panel keeps a usable height above the chat (SideDock); when the window is too short (a zoomed
       panel) the row scrolls so both stay reachable instead of one being squeezed away. */
    .hz-sessions-row { flex-direction: column; overflow-y: auto; overflow-x: hidden; }
    /* The chat keeps room for some of the conversation above its composer; the side panel gives way down to its floor. */
    /* A very short window keeps the smaller floor, so a pinned question and its buttons still fit. */
    .hz-sessions-row > .hz-chat-pane { flex: 1 1 clamp(200px, 36vh, 250px); min-height: clamp(200px, 36vh, 250px); }
  }
</style>
