<script lang="ts">
import type { ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { api } from '../api';
import { openExternal } from '../shell';
import { nextAction, shipRequest } from '../sourceControl';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import PrComments from './PrComments.svelte';
import Spinner from './Spinner.svelte';

/** One repo of the Source control tab: its branch, status, ship button and pull request comments. */
let {
  name,
  scopeId,
  checkout,
  repo,
  note = null,
  currentScopeId,
  onRefresh,
  onOpenSession,
}: {
  name: string;
  /** The scope the repo belongs to (PR comment routes and new sessions go there). */
  scopeId: string;
  /** The checkout key of the PR comment routes: `clone`, a session id or `dir:<folder>`. */
  checkout: string;
  repo: ScopeGitRepo | null;
  note?: string | null;
  currentScopeId: string;
  onRefresh: () => Promise<void>;
  onOpenSession: (sessionId: string) => void;
} = $props();

let busy = $state(false);
let tab = $state<'changes' | 'comments'>('changes');
let openCount = $state<number | null>(null);
let opening = $state<'folder' | 'vscode' | null>(null);

async function openIn(target: 'folder' | 'vscode') {
  if (!repo) return;
  opening = target;
  try {
    await store.openIn(target, repo.path, scopeId);
  } finally {
    opening = null;
  }
}

const ownerBusy = $derived(!!repo?.sessionId && store.session(repo.sessionId)?.state === 'running');
const request = $derived(repo ? shipRequest(repo, { busy: ownerBusy }) : null);
const showComments = $derived(!!repo && !repo.error && !!repo.pr && repo.pr.state.toUpperCase() === 'OPEN');
const next = $derived(repo ? nextAction(repo) : null);

async function ship() {
  if (!repo || !request?.enabled) return;
  busy = true;
  try {
    if (repo.sessionId) {
      await api.post(`/api/sessions/${repo.sessionId}/message`, { text: request.prompt });
      onOpenSession(repo.sessionId);
    } else if (scopeId === currentScopeId && checkout === 'clone') {
      await store.createSession({ prompt: request.prompt, title: request.label });
      await onRefresh();
    } else {
      const created = await api.post<SessionSummary>(`/api/scopes/${scopeId}/sessions`, { prompt: request.prompt, title: `${request.label} · ${name}`, cwd: repo.path });
      await store.refreshState();
      onOpenSession(created.id);
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}
</script>

<section class="scm-col">
  <header class="scm-col-head">
    <h2 title={repo?.path ?? name}><Icon name="git-branch" size={13} />{name}</h2>
    {#if repo}
      <button type="button" class="ws-btn-small" title={`Open ${repo.path} in the file explorer`} disabled={opening !== null} onclick={() => openIn('folder')}>
        {#if opening === 'folder'}<Spinner size={11} />{:else}<Icon name="open-explorer" size={13} />{/if}Explorer
      </button>
      <button type="button" class="ws-btn-small" title={`Open ${repo.path} in VS Code`} disabled={opening !== null} onclick={() => openIn('vscode')}>
        {#if opening === 'vscode'}<Spinner size={11} />{:else}<Icon name="open-vscode" size={13} />{/if}VS Code
      </button>
      <button type="button" class="ws-btn-small" onclick={() => openExternal(repo.pr ? repo.pr.url : '#')} disabled={!repo.pr}
        title={repo.pr ? 'Open the pull request on the host' : 'This branch has no pull request'}>
        <Icon name="git-pull-request" size={13} />{repo.pr ? `PR #${repo.pr.number}` : 'no PR'}
      </button>
      <button type="button" class="ws-btn-small" class:is-busy={busy} disabled={busy || !request?.enabled} onclick={ship}
        title={request?.why ?? 'Start a session in this checkout that commits, pushes and updates the PR'}>
        {#if busy}<Spinner size={11} />{:else}<Icon name="upload" size={13} />{/if}
        {request?.label ?? 'Commit & push'}
      </button>
    {/if}
  </header>
  {#if repo && showComments}
    <nav class="scm-subtabs" aria-label="Repo views">
      <button type="button" class="ws-tab" class:active={tab === 'changes'} onclick={() => (tab = 'changes')}>Changes</button>
      <button type="button" class="ws-tab" class:active={tab === 'comments'} onclick={() => (tab = 'comments')}>
        Review comments{openCount !== null ? ` (${openCount} open)` : ''}
      </button>
    </nav>
  {/if}
  <div class="scm-col-body">
    {#if !repo}
      <p class="ws-faint small">{note ?? 'Nothing checked out for this repo yet.'}</p>
    {:else}
      {#if tab === 'changes' || !showComments}
        {#if next}
          <p class="hl-git-next small"><span class="hl-chip {next.tone}">Next: {next.label}</span>
            {#if request && !request.enabled && request.why}<span class="ws-faint">{request.why}</span>{/if}</p>
        {/if}
        <div class="hl-chips">
          <span class="hl-chip" title="Local branch"><Icon name="git-branch" size={11} />{repo.branch ?? 'detached'}</span>
          {#if repo.behind > 0}<span class="hl-chip warn"><Icon name="arrow-down" size={11} />{repo.behind} behind</span>{/if}
          {#if repo.ahead > 0}<span class="hl-chip info"><Icon name="arrow-up" size={11} />{repo.ahead} ahead</span>{/if}
          {#if repo.changed > 0}<span class="hl-chip info"><Icon name="circle-dot" size={11} />{repo.changed} uncommitted</span>{/if}
          {#if repo.detached}<span class="hl-chip warn">detached</span>{/if}
          {#if repo.pr}
            <span class="hl-chip info"><Icon name="git-pull-request" size={11} />PR #{repo.pr.number} · {repo.pr.state}{repo.pr.draft ? ' · draft' : ''}</span>
          {/if}
        </div>
        {#if repo.pr?.checks}
          {@const c = repo.pr.checks}
          <div class="scm-checks" role="group" aria-label="Pull request checks">
            <span class="scm-checks-label">Checks</span>
            <span class="hl-chip ok" title="Checks that passed"><Icon name="check" size={11} />{c.passing} passed</span>
            <span class="hl-chip err" title="Checks that failed"><Icon name="x" size={11} />{c.failing} failed</span>
            <span class="hl-chip" title="Checks still running or waiting"><Icon name="clock" size={11} />{c.pending} pending</span>
          </div>
        {/if}
        {#if repo.error}<div class="banner banner-error small">{repo.error}</div>{/if}
      {/if}
      {#if showComments && !repo.error}
        <div hidden={tab !== 'comments'}>
          <PrComments {scopeId} checkout={repo} checkoutKey={checkout} bind:openCount {onOpenSession} />
        </div>
      {/if}
    {/if}
  </div>
</section>
