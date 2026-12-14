<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { api } from '../api';
import { openExternal } from '../shell';
import { nextAction, shipRequest } from '../sourceControl';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import PrComments from './PrComments.svelte';
import Spinner from './Spinner.svelte';
import UncommittedChanges from './UncommittedChanges.svelte';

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
      <IconButton size="md" icon="open-explorer" label={`Open ${repo.path} in the file explorer`} busy={opening === 'folder'} disabled={opening !== null} onclick={() => openIn('folder')} />
      <IconButton size="md" icon="open-vscode" label={`Open ${repo.path} in VS Code`} busy={opening === 'vscode'} disabled={opening !== null} onclick={() => openIn('vscode')} />
      <Button onclick={() => openExternal(repo.pr ? repo.pr.url : '#')} disabled={!repo.pr} title={repo.pr ? 'Open the pull request on the host' : 'This branch has no pull request'}>
        <Icon name="git-pull-request" size={13} />{repo.pr ? `PR #${repo.pr.number}` : 'no PR'}
      </Button>
      <Button class={` ${busy ? 'is-busy' : ''}`} disabled={busy || !request?.enabled} onclick={ship} title={request?.why ?? 'Start a session in this checkout that commits, pushes and updates the PR'}>
        {#if busy}<Spinner size={11} />{:else}<Icon name="upload" size={13} />{/if}
        {request?.label ?? 'Commit & push'}
      </Button>
    {/if}
  </header>
  {#if repo && showComments}
    <nav class="scm-subtabs" aria-label="Repo views">
      <Tab selected={tab === 'changes'} onclick={() => (tab = 'changes')}>Changes</Tab>
      <Tab selected={tab === 'comments'} onclick={() => (tab = 'comments')}>
        Review comments{openCount !== null ? ` (${openCount} open)` : ''}
      </Tab>
    </nav>
  {/if}
  <div class="scm-col-body">
    {#if !repo}
      <p class="ws-faint small">{note ?? 'Nothing checked out for this repo yet.'}</p>
    {:else}
      {#if tab === 'changes' || !showComments}
        {#if next}
          <p class="hl-git-next small"><Chip tone={next.tone}>Next: {next.label}</Chip>
            {#if request && !request.enabled && request.why}<span class="ws-faint">{request.why}</span>{/if}</p>
        {/if}
        <div class="hl-chips">
          <Chip title="Local branch"><Icon name="git-branch" size={11} />{repo.branch ?? 'detached'}</Chip>
          {#if repo.behind > 0}<Chip tone="warn"><Icon name="arrow-down" size={11} />{repo.behind} behind</Chip>{/if}
          {#if repo.ahead > 0}<Chip tone="info"><Icon name="arrow-up" size={11} />{repo.ahead} ahead</Chip>{/if}
          {#if repo.changed > 0}<Chip tone="info"><Icon name="circle-dot" size={11} />{repo.changed} uncommitted</Chip>{/if}
          {#if repo.detached}<Chip tone="warn">detached</Chip>{/if}
          {#if repo.pr}
            <Chip tone="info"><Icon name="git-pull-request" size={11} />PR #{repo.pr.number} · {repo.pr.state}{repo.pr.draft ? ' · draft' : ''}</Chip>
          {/if}
        </div>
        {#if repo.pr?.checks}
          {@const c = repo.pr.checks}
          <div class="scm-checks" role="group" aria-label="Pull request checks">
            <span class="scm-checks-label">Checks</span>
            <Chip tone="ok" title="Checks that passed"><Icon name="check" size={11} />{c.passing} passed</Chip>
            <Chip tone="err" title="Checks that failed"><Icon name="x" size={11} />{c.failing} failed</Chip>
            <Chip title="Checks still running or waiting"><Icon name="clock" size={11} />{c.pending} pending</Chip>
          </div>
        {/if}
        {#if repo.error}<div class="banner banner-error small">{repo.error}</div>{/if}
        {#if !repo.error && repo.changed > 0}
          <UncommittedChanges {scopeId} {checkout} signal={`${repo.changed}|${repo.ahead}|${repo.branch}`} />
        {/if}
      {/if}
      {#if showComments && !repo.error}
        <div hidden={tab !== 'comments'}>
          <PrComments {scopeId} checkout={repo} checkoutKey={checkout} bind:openCount {onOpenSession} />
        </div>
      {/if}
    {/if}
  </div>
</section>
