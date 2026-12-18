<script lang="ts">
import Chip from '../ui/Chip.svelte';
import Tab from '../ui/Tab.svelte';
import Button from '../ui/Button.svelte';
import type { PullRequest, ScopeGitRepo, SessionSummary } from '@howlness/protocol';
import { api } from '../api';
import { openExternal } from '../shell';
import { nextAction, rewriteRequest, userLabel } from '../sourceControl';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import PrComments from './PrComments.svelte';
import Spinner from './Spinner.svelte';
import UncommittedChanges from './UncommittedChanges.svelte';

/** One repo of the Source control tab: its branch, status, rewrite-the-PR-description button and pull request comments. */
let {
  name,
  displayName,
  remoteRepo,
  scopeId,
  checkout,
  repo,
  pr,
  note = null,
  onChanged,
  onCommentsChanged,
  onOpenSession,
}: {
  name: string;
  displayName: string;
  remoteRepo?: string | null;
  /** Asks the tab to read the checkout's state again (after a discard changed its uncommitted files). */
  onChanged: () => Promise<void>;
  /** The scope the repo belongs to (PR comment routes and new sessions go there). */
  scopeId: string;
  /** The checkout key of the PR comment routes: `clone`, a session id or `dir:<folder>`. */
  checkout: string;
  repo: ScopeGitRepo | null;
  pr: PullRequest | null;
  note?: string | null;
  onCommentsChanged: () => Promise<void>;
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

const request = $derived(repo ? rewriteRequest(repo) : null);
const requestTitle = $derived(request?.why
  ?? ['Start a new session that rewrites the PR title and description with the pr-description skill; it does not commit or push.',
    ...(request?.warnings.length ? [`Not on the PR yet: ${request.warnings.join(', ')}.`] : [])].join('\n'));
const showComments = $derived(!!repo && !repo.error && !!repo.pr && repo.pr.state.toUpperCase() === 'OPEN');
const next = $derived(repo ? nextAction(repo) : null);
const headingTitle = $derived([...new Set([name, remoteRepo, repo?.path].filter(Boolean))].join('\n'));

async function rewrite() {
  if (!repo || !request?.enabled) return;
  busy = true;
  try {
    const created = await api.post<SessionSummary>(`/api/scopes/${scopeId}/sessions`, {
      prompt: request.prompt,
      title: `${request.label} · ${name}`,
      cwd: repo.path,
      skills: [request.skill],
    });
    await store.refreshState();
    onOpenSession(created.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}
</script>

<section class="scm-col">
  <header class="scm-col-head">
    <h2 title={headingTitle}><Icon name="git-branch" size={13} /><span class="scm-name">{displayName}</span></h2>
    {#if repo}
      <IconButton size="md" icon="open-explorer" label={`Open ${repo.path} in the file explorer`} busy={opening === 'folder'} disabled={opening !== null} onclick={() => openIn('folder')} />
      <IconButton size="md" icon="open-vscode" label={`Open ${repo.path} in VS Code`} busy={opening === 'vscode'} disabled={opening !== null} onclick={() => openIn('vscode')} />
    {/if}
    {#if pr || repo}
      <Button onclick={() => { if (pr) openExternal(pr.url); }} disabled={!pr} title={pr ? 'Open the pull request on the host' : 'This branch has no pull request'}>
        <Icon name="git-pull-request" size={13} />{pr ? `PR #${pr.number}` : 'no PR'}
      </Button>
    {/if}
    {#if pr?.conflict}
      <!-- In the header, not in a sub-tab: a conflict is what stops this PR from merging, and the user may never open
           the comments tab to find out. -->
      <Chip tone="err" title="Merging this pull request conflicts with its base branch: pull the base into the branch and resolve the conflicts">
        <Icon name="triangle-alert" size={13} />Conflicts
      </Chip>
    {/if}
    {#if repo}
      <Button class={busy ? 'is-busy' : ''} disabled={busy || !request?.enabled} onclick={rewrite} title={requestTitle}>
        {#if busy}<Spinner size={11} />{:else if request?.enabled && request.warnings.length}<Icon name="triangle-alert" size={13} />{:else}<Icon name="pencil" size={13} />{/if}
        <Icon name="sparkles" size={13} />Rewrite PR with AI
      </Button>
    {/if}
  </header>
  {#if pr}
    <div class="scm-approvals" role="group" aria-label={`Approvals for PR #${pr.number}`}>
      <span class="scm-approval-count" class:approved={!!pr.approvers?.length}>
        <Icon name="circle-check" size={13} />
        {pr.approvers ? `${pr.approvers.length} ${pr.approvers.length === 1 ? 'approval' : 'approvals'}` : 'Approvals unavailable'}
      </span>
      {#if pr.approvers?.length}
        <ul aria-label="Approved by">
          {#each pr.approvers as person (person.login)}
            <li title={`@${person.login}`}>{userLabel(`@${person.login}`, person.name)}</li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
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
            <Chip tone={c.failing > 0 ? 'err' : undefined} class="scm-failing" title="Checks that failed"><Icon name="x" size={11} />{c.failing} failed</Chip>
            <Chip title="Checks still running or waiting"><Icon name="clock" size={11} />{c.pending} pending</Chip>
          </div>
        {/if}
        {#if repo.error}<div class="banner banner-error small">{repo.error}</div>{/if}
        {#if !repo.error && repo.changed > 0}
          <UncommittedChanges {scopeId} {checkout} signal={`${repo.changed}|${repo.ahead}|${repo.branch}`} name={displayName} {onChanged} />
        {/if}
      {/if}
      {#if showComments && !repo.error}
        <div hidden={tab !== 'comments'}>
          <PrComments {scopeId} checkout={repo} checkoutKey={checkout} bind:openCount {onCommentsChanged} {onOpenSession} />
        </div>
      {/if}
    {/if}
  </div>
</section>

<style>
  .scm-name { overflow: hidden; text-overflow: ellipsis; text-transform: none; }
  .scm-approvals { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; padding: 6px; border-bottom: 1px solid var(--border); font-size: 12.5px; }
  .scm-approval-count { display: inline-flex; align-items: center; gap: 4px; color: var(--muted); font-weight: 600; }
  .scm-approval-count.approved { color: var(--text); }
  .scm-approval-count.approved :global(svg) { color: var(--ok); }
  .scm-approvals ul { display: flex; flex-wrap: wrap; gap: 2px 8px; min-width: 0; margin: 0; padding: 0; list-style: none; }
  .scm-approvals li { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
  .scm-approvals li:not(:last-child)::after { content: ','; }
  .scm-checks :global(.scm-failing.err) { color: color-mix(in srgb, var(--error) 65%, var(--text)); }
</style>
