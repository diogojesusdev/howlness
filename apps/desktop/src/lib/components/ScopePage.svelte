<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Card from '../ui/Card.svelte';
import Button from '../ui/Button.svelte';
import type { ChangeGitColumn, OpenSpecOverview, ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { untrack } from 'svelte';
import { api } from '../api';
import { store } from '../store.svelte';
import { fmtSpent, fmtUsd, spentTitle } from '../format';
import { openExternal } from '../shell';
import ChatView from './ChatView.svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import ChangeProgressColumn from '../openspec/ChangeProgressColumn.svelte';
import QuestionLog from '../openspec/QuestionLog.svelte';
import StoreVersion from '../openspec/StoreVersion.svelte';
import { archiveEarlier, fetchOverview, onOpenSpecChanged } from '../openspec/openspec.svelte';
import { pickedChange } from '../openspec/changePick';
import { lastSeen, remember } from '../openspec/lastSeen';
import { progressView } from '../openspec/progress.svelte';
import SessionOpenSpec from '../openspec/SessionOpenSpec.svelte';
import SuggestedPrompts from '../openspec/SuggestedPrompts.svelte';
import SessionArtifacts from './SessionArtifacts.svelte';
import SideDock from '../ui/SideDock.svelte';
import RunControl from './RunControl.svelte';
import RunDialog from './RunDialog.svelte';
import OpenSpecTag from './OpenSpecTag.svelte';
import Spinner from './Spinner.svelte';
import Lazy from './Lazy.svelte';
import BranchPicker from './BranchPicker.svelte';
import WorkspaceStageSettings from '../openspec/WorkspaceStageSettings.svelte';
import { screens } from '../screens';
import { sourceColumns, sourceWarnings } from '../sourceControl';
import { terminals } from '../terminals.svelte';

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
const run = $derived(store.scopeId ? store.runFor(store.scopeId) : null);
const sessions = $derived(store.scopeSessions.filter((session) => !session.archivedAt));
const needing = $derived(sessions.filter((session) => session.state === 'needs' && !session.questionFor));
const agentsWorking = $derived(sessions.reduce((sum, session) => sum + (session.subagentsRunning ?? 0), 0));
const spent = $derived(store.spend(scope?.id ?? null));
const clone = $derived(scope?.kind === 'repo' ? scope.clone ?? null : null);
let retrying = $state(false);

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
  const totals = {
    trees: git.filter((item) => item.sessionId).length,
    dirty: git.filter((item) => item.changed > 0).length,
    toPush: git.filter((item) => item.ahead > 0 || item.unpublished).length,
    failing: git.filter((item) => (item.pr?.checks?.failing ?? 0) > 0).length,
    noPr: git.filter((item) => !item.pr && item.branch && item.branch !== item.defaultBranch).length,
    repos: git.length,
  };
  const first = git.find((item) => !item.sessionId) ?? git[0] ?? null;
  return { totals, first };
});

/** The checkout the open session works in (its own worktree), shown nested under the folder's branch. */
const sessionTree = $derived.by(() => {
  const id = store.sessionId;
  if (!git || !id) return null;
  return git.find((item) => item.sessionId === id && !item.error) ?? null;
});
const treeName = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path;

/** Only the id: the store replaces the scope object on every state push, which must not restart the polling. */
const scopeKey = $derived(scope?.id ?? null);

async function loadChangeGit(id: string, change: string, isCurrent: () => boolean, force = false) {
  const endpoint = `/api/scopes/${id}/openspec/changes/${encodeURIComponent(change)}/git`;
  try {
    if (force) api.invalidateReads(endpoint);
    const data = await api.cachedGet<{ columns: ChangeGitColumn[] }>(endpoint, 10_000);
    if (!isCurrent()) return;
    changeGit = remember(`source-git\n${id}\n${change}`, data.columns);
    changeGitError = null;
  } catch (error) {
    if (isCurrent()) changeGitError = error instanceof Error ? error.message : String(error);
  }
}

async function loadGit(force = false) {
  const id = untrack(() => scopeKey);
  if (!id) return;
  try {
    if (force) api.invalidateReads(`/api/scopes/${id}/git`);
    const data = await api.cachedGet<{ repos: ScopeGitRepo[] }>(`/api/scopes/${id}/git`, 10_000);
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
  if (!id || store.tab !== 'workspace') return;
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

// Finished sessions that are no longer part of the conversation are put away (Archived), on every tab of the folder,
// as MAI's Sessions tab did.
$effect(() => {
  if (scope?.openspec) void archiveEarlier(scope.id);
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

function newSession() {
  store.newSessionDraft();
}

async function openOrchestrator() {
  if (!scope) return;
  try {
    await store.openOrchestrator(scope.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  }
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

const tab = $derived(store.scopeView);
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
/** The session's Artifacts tab: only for a session whose backend can publish them. */
const showArtifacts = $derived(!store.draft && !!store.activeSession && store.chat?.capabilities?.artifacts === true);

// OpenSpec folders: the change the OpenSpec progress column shows, and the step whose questions replace the chat.
const current = $derived(scope?.openspec && progressView.current?.scopeId === scope.id ? progressView.current.change : null);
const openSpecScope = $derived(scope?.openspec ? scope.id : null);
$effect(() => {
  const id = openSpecScope;
  sourceOverview = id ? lastSeen<OpenSpecOverview>(`overview\n${id}`) : null;
  sourceOverviewError = null;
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
const sourceChange = $derived(openSpecScope ? (
  current?.id ?? (sourceOverview
    ? pickedChange(progressView.pick(openSpecScope), sourceOverview.changes, sourceOverview.archived)
    : progressView.pick(openSpecScope))
) : null);
const columns = $derived(sourceColumns(scopeKey ?? '', git, sourceChange ? changeGit : null));
const warnings = $derived(sourceWarnings(columns));
const sourceLoading = $derived(sourceChange && !changeGitError ? changeGit === null : git === null);

async function refreshSource() {
  const id = scopeKey;
  const change = sourceChange;
  await Promise.all([loadGit(true), id && change && loadChangeGit(id, change, () => id === scopeKey && change === sourceChange, true)]);
}

const qa = $derived(scope && progressView.qa?.scopeId === scope.id ? progressView.qa : null);
// Opening a session (or a draft) brings the chat back, as in MAI.
let qaSession: string | null | undefined;
$effect(() => {
  const key = store.draft ? 'draft' : store.sessionId;
  if (qaSession !== undefined && key !== qaSession) progressView.qa = null;
  qaSession = key;
});
// The Terminal tab's count: its shells keep running when the tab is closed, so the badge says they are there.
const terminalCount = $derived(scope ? terminals.list(scope.id).length : 0);
$effect(() => {
  const id = scope?.id;
  if (id) untrack(() => void terminals.load(id).catch(() => undefined));
});
// A tab only OpenSpec folders have falls back to Sessions elsewhere.
$effect(() => {
  if (tab === 'retro' && scope && !scope.openspec) store.scopeView = 'sessions';
});
// "No workspace" has no capabilities of its own: its sessions follow Configure.
$effect(() => {
  if ((tab === 'capabilities' || tab === 'settings') && scope?.internal) store.scopeView = 'sessions';
  // Capabilities moved into Workspace settings; the old tab name (a canvas link, a saved view) lands there.
  if (tab === 'capabilities' && scope && !scope.internal) {
    store.scopeSettingsSub = 'capabilities';
    store.scopeView = 'settings';
  }
});
/** How many capabilities this workspace switched for itself: the Capabilities tab's badge. */
/** The subtab Workspace settings shows: a workspace without OpenSpec has only Capabilities. */
const settingsSub = $derived(scope?.openspec ? store.scopeSettingsSub : 'capabilities');
const capabilityBadge = $derived(scope ? store.app?.capabilityOverrides?.[scope.id] ?? 0 : 0);
</script>

<div class="hz-main">
  {#snippet openspecHead(session: SessionSummary)}<SessionOpenSpec {session} />{/snippet}
  {#snippet openspecSuggestions(session: SessionSummary, sendPrompt: (text: string) => Promise<void>)}<SuggestedPrompts {session} onSend={sendPrompt} />{/snippet}
  <div class="hz-head">
    <!-- Kind and path live in the icon and its tooltips, so the name row stays one short line. -->
    <span class="ws-key hz-kind" title={scope?.kind === 'repo' ? 'A repo' : scope?.internal ? 'No workspace' : 'A folder'}>
      <Icon name={scope?.kind === 'repo' ? 'git-branch' : scope?.internal ? 'circle-dashed' : 'folder'} size={13} />
    </span>
    <h2 class="hz-name" title={scope?.path ?? undefined}>{scope?.internal ? 'No workspace' : scope?.label}</h2>
    {#if scope?.openspec}<OpenSpecTag info={scope.openspec} size={12} />{/if}
    {#if scope?.path}
      <IconButton icon={pathCopied ? 'check' : 'copy'} label={pathCopied ? 'Path copied' : `Copy the path ${scope.path}`} onclick={() => copyPath(scope.path!)} />
    {/if}
    {#if scope?.openspec}
      {#if current}
        <Chip variant="tag" tone="accent" title={`OpenSpec change ${current.id}: ${current.label}`}>{current.label}{current.tasks ? ` ${current.tasks.done}/${current.tasks.total}` : ''}</Chip>
      {/if}
      <StoreVersion scopeId={scope.id} compact />
    {/if}
    <span class="hz-state">
      <RunControl {run} onDialog={() => (runDialog = true)} onStop={stopRun} onOpen={openSession} />
      {#if needing.length > 0}
        <button type="button" class="ws-tag warn ws-tag-button" title="Open the question" onclick={() => openSession(needing[0]!.id)}>
          <Icon name="message-circle-question" size={13} />{needing.length} question{needing.length === 1 ? '' : 's'} for you
        </button>
      {/if}
      {#if agentsWorking > 0}
        <Chip variant="tag" class="ws-sa-tag" title="Sub-agents running right now"><Icon name="git-fork" size={13} /> {agentsWorking} sub-agent{agentsWorking === 1 ? '' : 's'} working</Chip>
      {/if}
      <span class="hz-gitsep" aria-hidden="true"></span>
      {#if scope?.kind === 'repo'}
        {#if clone?.state === 'cloning'}
          <span class="ws-faint small" title="The repo is being cloned into the app's own copy"><Spinner size={11} /> Cloning…</span>
        {:else if clone?.state === 'failed'}
          <span class="small hz-clone-err" title={clone.error}>Clone failed: {clone.error}</span>
          <Button size="sm" icon="rotate-cw" busy={retrying} disabled={retrying} onclick={() => void retryClone()}>Retry</Button>
        {:else if overview && overview.totals.repos > 0}
          {#if overview.first && !overview.first.error}
            <BranchPicker scopeId={scope!.id} branch={overview.first.branch} onchanged={() => void loadGit(true)} onOpenSession={openSession} />
          {/if}
          {#if overview.totals.trees > 0}<Chip title="Worktrees checked out"><Icon name="git-branch" size={12} />{overview.totals.trees} worktree{overview.totals.trees === 1 ? '' : 's'}</Chip>{/if}
          {#if overview.totals.dirty > 0}<Chip tone="info" title="Checkouts with uncommitted changes"><Icon name="circle-dot" size={12} />{overview.totals.dirty} with changes</Chip>{/if}
          {#if overview.totals.toPush > 0}<Chip tone="info" title="Checkouts with commits to push"><Icon name="arrow-up" size={12} />{overview.totals.toPush} to push</Chip>{/if}
          {#if overview.totals.noPr > 0}<Chip tone="warn" title="Branches without a pull request"><Icon name="git-pull-request" size={12} />{overview.totals.noPr} without a PR</Chip>{/if}
          {#if overview.totals.failing > 0}<Chip tone="err" title="Pull requests with failing checks"><Icon name="x" size={12} />{overview.totals.failing} failing</Chip>{/if}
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
          {#if item.unpublished}<Chip tone="warn" title="This branch is not on the remote yet"><Icon name="upload" size={12} />local</Chip>{/if}
          {#if item.behind > 0}<Chip tone="warn" title={`${item.behind} commit${item.behind === 1 ? '' : 's'} to pull`}><Icon name="arrow-down" size={12} />{item.behind}</Chip>{/if}
          {#if item.ahead > 0}<Chip tone="info" title={`${item.ahead} commit${item.ahead === 1 ? '' : 's'} to push`}><Icon name="arrow-up" size={12} />{item.ahead}</Chip>{/if}
          {#if item.changed > 0}<Chip tone="info" title={`${item.changed} uncommitted change${item.changed === 1 ? '' : 's'}`}><Icon name="circle-dot" size={12} />{item.changed}</Chip>{/if}
          {#if item.pr}
            <button type="button" class="hl-chip info" title={item.pr.title} onclick={() => openExternal(item.pr!.url)}>
              <Icon name="git-pull-request" size={12} />PR #{item.pr.number}{item.pr.draft ? ' · draft' : ''}<Icon name="arrow-up-right" size={11} />
            </button>
          {/if}
          {#if sessionTree}
            <span class="hz-tree" title={`This session works in its own worktree: ${sessionTree.path}`}>
              <Icon name="nested-under" size={14} class="hz-tree-arm" />
              <Chip tone="accent" title={sessionTree.path}><Icon name="worktree" size={12} />{treeName(sessionTree.path)}</Chip>
              <Chip title="Worktree branch"><Icon name="git-branch" size={12} />{sessionTree.branch ?? 'detached'}</Chip>
              {#if sessionTree.ahead > 0}<Chip tone="info" title="Commits to push"><Icon name="arrow-up" size={12} />{sessionTree.ahead}</Chip>{/if}
              {#if sessionTree.changed > 0}<Chip tone="info" title="Uncommitted changes in the worktree"><Icon name="circle-dot" size={12} />{sessionTree.changed}</Chip>{/if}
            </span>
          {/if}
        {/if}
      {:else}
        <span class="ws-faint small">Not a git repo</span>
      {/if}
      {#if current?.spent && fmtSpent(current.spent)}
        <Chip tone="accent" class="hz-spent" title={spentTitle(current.spent)}><Icon name="coins" size={12} />{fmtSpent(current.spent)}</Chip>
      {/if}
      {#if openError}<span class="ws-err small" role="alert">{openError}</span>{/if}
    </span>
    <span class="hz-right">
      {#if spent > 0}<span class="hz-credits" title="Estimated spend of this scope">{fmtUsd(spent)}</span>{/if}
      <span class="hz-open">
        <IconButton size="md" icon="open-explorer" label={scope?.path ? `Open ${scope.path} in the file explorer` : 'Open the folder in the file explorer'} busy={openingIn === 'folder'} disabled={openingIn !== null} onclick={() => openIn('folder')} />
        <IconButton size="md" icon="open-vscode" label="Open the folder in VS Code" busy={openingIn === 'vscode'} disabled={openingIn !== null} onclick={() => openIn('vscode')} />
        {#if scope?.kind === 'repo' && scope.host && scope.repo}
          <IconButton size="md" icon="external-link" label={`Open ${scope.host}/${scope.repo} on the web`} onclick={() => openExternal(`https://${scope.host}/${scope.repo}`)} />
        {/if}
      </span>
    </span>
  </div>

  <nav class="ws-tabs" aria-label="Scope views">
    <Tab selected={tab === 'sessions'} onclick={() => (store.scopeView = 'sessions')}>
      <Icon name="messages" size={14} />Sessions
      {#if needing.length > 0}<span class="ws-tab-badge warn" title="Questions for you">{needing.length}</span>{/if}
    </Tab>
    <Tab selected={tab === 'source'} aria-description={warnings.length ? warnings.map((warning) => warning.label).join(', ') : undefined} onclick={() => (store.scopeView = 'source')}>
      <Icon name="git-branch" size={14} />Source control
      {#each warnings as warning (warning.icon)}
        <span class="scm-warning" class:ci={warning.tone === 'err'} title={warning.label} aria-hidden="true">
          <Icon name={warning.icon} size={13} />
        </span>
      {/each}
    </Tab>
    <Tab selected={tab === 'artifacts'} title={scope?.openspec ? 'OpenSpec artifacts: the open change and what the branch changed, marked against its base' : 'Browse and edit the files'} onclick={() => (store.scopeView = 'artifacts')}>
      <Icon name="files" size={14} />{scope?.openspec ? 'OpenSpec artifacts' : 'Files'}
    </Tab>
    {#if scope?.openspec}
      <Tab selected={tab === 'retro'} title="Questions, decisions and corrections of the change" onclick={() => (store.scopeView = 'retro')}>
        <Icon name="clock" size={14} />Retro
      </Tab>
    {/if}
    <Tab selected={tab === 'repoArtifacts'} title="Designs, mockups, prototypes and reports the sessions made, kept by howlness outside the repo" onclick={() => (store.scopeView = 'repoArtifacts')}>
      <Icon name="artifact" size={14} />Artifacts
      {#if artifactCount > 0}<span class="ws-tab-badge">{artifactCount}</span>{/if}
    </Tab>
    <Tab selected={tab === 'notes'} onclick={() => (store.scopeView = 'notes')}>
      <Icon name="square-pen" size={14} />My Notes
    </Tab>
    {#if store.terminalAvailable}
      <Tab selected={tab === 'terminal'} title="Interactive shells in this folder (Ctrl+Shift+` for a new one)" onclick={() => (store.scopeView = 'terminal')}>
        <Icon name="terminal" size={14} />Terminal
        {#if terminalCount > 0}<span class="ws-tab-badge">{terminalCount}</span>{/if}
      </Tab>
    {/if}
    <Tab selected={tab === 'memory'} onclick={() => (store.scopeView = 'memory')} title="What every session of this folder is shown when it opens">
      <Icon name="sparkles" size={14} />Memory
      {#if memoryCount > 0}<span class="ws-tab-badge">{memoryCount}</span>{/if}
    </Tab>
    {#if !scope?.internal}
      <Tab selected={tab === 'settings'} title={scope?.openspec ? 'Per-stage models of this workspace, and the capabilities its sessions may use' : 'What sessions in this workspace may use, and what it switched for itself against Configure'} onclick={() => (store.scopeView = 'settings')}>
        <Icon name="sliders" size={14} />Workspace settings
        {#if capabilityBadge > 0}<span class="ws-tab-badge" title="Capabilities this workspace switched for itself">{capabilityBadge}</span>{/if}
      </Tab>
    {/if}
  </nav>

  <div class="ws-panes">
    {#if tab === 'sessions'}
      <div class="hz-sessions-row">
      <div class="ws-main hz-chat-pane">
        {#if qa}
          <QuestionLog scopeId={qa.scopeId} change={qa.change} step={qa.step} onClose={() => (progressView.qa = null)} />
        {:else if store.draft}
          <ChatView draft />
        {:else if store.activeSession}
          {#if scope?.openspec}<ChatView head={openspecHead} beforeComposer={openspecSuggestions} />{:else}<ChatView />{/if}
        {:else}
          <div class="ws-chat ws-chat-empty">
            <div class="hl-empty" style="height:auto">
              <Card variant="empty">
                <h2>{scope?.internal ? 'No workspace' : scope?.label}</h2>
                <p>No session selected. Start one with <strong>New session</strong>, or pick one from the list on the left.</p>
                <div class="hl-keys">
                  <Button variant="primary" onclick={() => newSession()}>
                    <Icon name="plus" size={14} />New session
                  </Button>
                  <!-- A session with no workspace has nothing to orchestrate: no Orchestrator button here. -->
                  {#if !scope?.internal}
                    <Button onclick={() => void openOrchestrator()}>
                      <Icon name="workflow" size={14} />Orchestrator
                    </Button>
                  {/if}
                </div>
              </Card>
            </div>
          </div>
        {/if}
      </div>
      {#if showArtifacts || scope?.openspec}
        <SideDock>
          {#if scope?.openspec}<ChangeProgressColumn scopeId={scope.id} />{/if}
          {#if showArtifacts}<SessionArtifacts />{/if}
        </SideDock>
      {/if}
      </div>
    {:else if tab === 'source'}
      <Lazy load={screens.source} props={{ columns, change: changeGit?.length ? sourceChange : null, loading: sourceLoading, error: changeGitError ?? sourceOverviewError, onRefresh: refreshSource, onOpenSession: openSession }} />
    {:else if tab === 'retro' && scope?.openspec}
      <Lazy load={screens.retro} props={{ scopeId: scope.id }} />
    {:else if tab === 'terminal' && store.terminalAvailable}
      <Lazy load={screens.terminal} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'repoArtifacts'}
      <Lazy load={screens.repoArtifacts} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'notes'}
      <Lazy load={screens.notes} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'memory'}
      <Lazy load={screens.memory} props={{ scopeId: scope?.id ?? '' }} />
    {:else if tab === 'settings' && !scope?.internal}
      <div class="hz-settings">
        {#if scope?.openspec}
          <div class="ws-seg hz-settings-nav" role="group" aria-label="Workspace settings sections">
            <button type="button" aria-pressed={settingsSub === 'stages'} onclick={() => (store.scopeSettingsSub = 'stages')}>OpenSpec stages</button>
            <button type="button" aria-pressed={settingsSub === 'capabilities'} onclick={() => (store.scopeSettingsSub = 'capabilities')}>Capabilities{#if capabilityBadge > 0} <span class="ws-tab-badge">{capabilityBadge}</span>{/if}</button>
          </div>
        {/if}
        {#if scope?.openspec && settingsSub === 'stages'}
          <div class="hz-settings-body"><WorkspaceStageSettings scopeId={scope.id} /></div>
        {:else}
          <Lazy load={screens.capabilities} props={{ scopeId: scope?.id ?? '' }} />
        {/if}
      </div>
    {:else}
      <Lazy load={screens.artifacts} props={{ scopeId: scope?.id ?? '', isOpenspec: !!scope?.openspec, change: scope?.openspec ? (current?.id ?? progressView.pick(scope.id)) : null,
        onOpenChange: (id: string) => { if (scope) progressView.choose(scope.id, id); store.scopeView = 'sessions'; } }} />
    {/if}
  </div>
</div>

{#if runDialog && scope}
  <RunDialog scopeId={scope.id} label={scope.label} {run} onClose={() => (runDialog = false)} />
{/if}

<style>
  .scm-warning { display: inline-flex; color: var(--warn); }
  .scm-warning.ci { color: color-mix(in srgb, var(--error) 75%, var(--text)); }
  .hz-clone-err { color: var(--error); min-width: 0; max-width: 60ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The workspace's folder, said once here: a session header used to repeat it under every session. It is the flexible
     part of the header row: it takes the room that is left (at least a stub, at most 72 characters) and is ellipsized
     there, while the name, the chips and the open buttons keep the width they need. */
  .hz-kind { padding: 3px 5px; }
  /* The branch is shown whole; it is cut only when it alone is wider than the header. */
  :global(.hz-branch) { max-width: 100%; min-width: 0; }
  .hz-main { height: 100%; }
  /* Workspace settings: a subtab row over the active section. */
  .hz-settings { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; }
  .hz-settings-nav { align-self: flex-start; margin: 12px 16px 0; }
  .hz-settings-body { padding: 12px 16px; overflow: auto; min-height: 0; }
  .ws-panes { min-height: 0; }
  /* The chat, and in an OpenSpec folder the OpenSpec progress column on its right. */
  .hz-sessions-row { display: flex; min-width: 0; min-height: 0; height: 100%; }
  .hz-sessions-row > .hz-chat-pane { flex: 1; min-width: 0; overflow-x: clip; }
  /* At very narrow widths the progress column goes above the chat instead of squeezing it. */
  @media (max-width: 700px) {
    .hz-sessions-row { flex-direction: column; }
    }
</style>
