<script lang="ts">
import type { ScopeGitRepo } from '@howlness/protocol';
import { api } from '../api';
import { readSize, writeSize } from '../layout';
import { store } from '../store.svelte';
import { openExternal } from '../shell';
import { nextAction, shipRequest } from '../sourceControl';
import Icon from './Icon.svelte';
import PrComments from './PrComments.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import Spinner from './Spinner.svelte';

let {
  scopeId,
  repos,
  onRefresh,
  onOpenSession,
}: {
  scopeId: string;
  repos: ScopeGitRepo[] | null;
  onRefresh: () => Promise<void>;
  onOpenSession: (sessionId: string) => void;
} = $props();

let selected = $state<string | null>(null);
let busy = $state(false);
let refreshing = $state(false);
let splitWidth = $state(readSize('source', 300, 200, 520));

const list = $derived((repos ?? []).filter((item) => !(item.error && /not a git/i.test(item.error))));
const notGit = $derived((repos ?? []).length > 0 && list.length === 0);
const current = $derived(list.find((item) => (item.sessionId ?? 'clone') === selected) ?? list[0] ?? null);

$effect(() => {
  if (selected === null && current) selected = current.sessionId ?? 'clone';
});

async function refresh() {
  refreshing = true;
  try {
    await onRefresh();
  } finally {
    refreshing = false;
  }
}

async function ship() {
  if (!current || !request?.enabled) return;
  busy = true;
  try {
    const owner = current.sessionId;
    if (owner) {
      await api.post(`/api/sessions/${owner}/message`, { text: request.prompt });
      onOpenSession(owner);
    } else {
      await store.createSession({ prompt: request.prompt, title: request.label });
      await onRefresh();
    }
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
  }
}

async function removeWorktree() {
  if (!current?.sessionId) return;
  if (!window.confirm('Remove this worktree from disk? Only allowed when nothing is uncommitted and every commit is on the remote. The branch and the chat stay.')) return;
  busy = true;
  try {
    if (await store.removeWorktree(current.sessionId)) {
      selected = null;
      await onRefresh();
    }
  } finally {
    busy = false;
  }
}

const ownerBusy = $derived(!!current?.sessionId && store.session(current.sessionId)?.state === 'running');
const request = $derived(current ? shipRequest(current, { busy: ownerBusy }) : null);
const next = $derived(current ? nextAction(current) : null);

const statusChip = (item: ScopeGitRepo) => {
  if (item.error) return { text: 'git error', tone: 'err', icon: 'circle-alert' as const };
  if (item.changed > 0) return { text: `${item.changed} uncommitted`, tone: 'info', icon: 'circle-dot' as const };
  if (item.ahead > 0) return { text: `${item.ahead} to push`, tone: 'info', icon: 'arrow-up' as const };
  if (item.unpublished && item.branch !== item.defaultBranch) return { text: 'no remote branch', tone: 'warn', icon: 'circle-slash' as const };
  if (item.pr) return { text: `PR #${item.pr.number}`, tone: 'info', icon: 'git-pull-request' as const };
  return { text: 'in sync', tone: 'ok', icon: 'check' as const };
};
</script>

<div class="hl-split" style={`height:100%;--split-rail:${splitWidth}px`}>
  <div class="hl-split-rail">
    {#if notGit}
      <p class="ws-faint small">This folder is not a git repository. <code>git init</code> in it, then refresh.</p>
    {:else if list.length === 0}
      <p class="ws-faint small">Nothing checked out yet. Start a session to create the app's clone or a worktree.</p>
    {/if}
    {#each list as item (item.sessionId ?? 'clone')}
      {@const chip = statusChip(item)}
      <button type="button" class="hl-git-card" class:on={(item.sessionId ?? 'clone') === (current?.sessionId ?? 'clone')}
        onclick={() => (selected = item.sessionId ?? 'clone')}>
        <span class="hl-git-name"><Icon name={item.sessionId ? 'git-branch' : 'layers'} size={12} />{item.sessionId ? 'worktree' : 'clone'} · {item.branch ?? 'detached'}</span>
        <span class="hl-git-path" title={item.path}>{item.path}</span>
        <span class="hl-chips">
          <span class="hl-chip {chip.tone}"><Icon name={chip.icon} size={11} />{chip.text}</span>
          {#if item.pr?.draft}<span class="hl-chip">draft PR</span>{/if}
        </span>
      </button>
    {/each}
    <button type="button" class="ws-btn-small" class:is-busy={refreshing} disabled={refreshing || busy} onclick={refresh}>
      {#if refreshing}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
      Refresh
    </button>
  </div>
  <ResizeHandle class="hl-split-div" value={splitWidth} min={200} max={520} label="Resize the checkouts panel"
    onchange={(value) => { splitWidth = value; writeSize('source', value); }} />
  <div class="hl-split-main">
    {#if current}
      <div class="hl-row" style="justify-content:space-between">
        <h2 style="font-size:14px">{current.branch ?? 'detached HEAD'}</h2>
        <div class="hl-row">
          <button type="button" class="ws-btn-small" onclick={() => openExternal(current.pr ? current.pr.url : '#')} disabled={!current.pr}
            title={current.pr ? 'Open the pull request on the host' : 'This branch has no pull request'}>
            <Icon name="git-pull-request" size={13} />{current.pr ? `PR #${current.pr.number}` : 'no PR'}
          </button>
          <button type="button" class="ws-btn-small" class:is-busy={busy} disabled={busy || !request?.enabled} onclick={ship}
            title={request?.why ?? (current.sessionId ? 'Ask the session that owns this worktree to commit, push and update the PR' : 'Start a session in this checkout that commits, pushes and updates the PR')}>
            {#if busy}<Spinner size={11} />{:else}<Icon name="upload" size={13} />{/if}
            {request?.label ?? 'Commit & push'}
          </button>
          {#if current.sessionId}
            <button type="button" class="ws-btn-small" onclick={() => onOpenSession(current.sessionId!)}>
              <Icon name="message-square" size={13} />Open session
            </button>
            <button type="button" class="ws-btn-small ws-btn-danger" class:is-busy={busy} disabled={busy} onclick={removeWorktree} title="Remove the worktree from disk">
              {#if busy}<Spinner size={11} />{:else}<Icon name="trash" size={13} />{/if}
              Worktree
            </button>
          {/if}
        </div>
      </div>
      <p class="hl-git-path" style="margin:4px 0 10px">{current.path}</p>
      {#if next}
        <p class="hl-git-next small"><span class="hl-chip {next.tone}">Next: {next.label}</span>
          {#if request && !request.enabled && request.why}<span class="ws-faint">{request.why}</span>{/if}</p>
      {/if}

      <div class="hl-chips" style="margin-bottom:10px">
        <span class="hl-chip"><Icon name="git-branch" size={11} />{current.branch ?? 'detached'}</span>
        {#if current.upstream}<span class="hl-chip"><Icon name="arrow-up" size={11} />{current.upstream}</span>{/if}
        {#if current.behind > 0}<span class="hl-chip warn"><Icon name="arrow-down" size={11} />{current.behind} behind</span>{/if}
        {#if current.ahead > 0}<span class="hl-chip info"><Icon name="arrow-up" size={11} />{current.ahead} ahead</span>{/if}
        {#if current.changed > 0}<span class="hl-chip info"><Icon name="circle-dot" size={11} />{current.changed} uncommitted</span>{/if}
        {#if current.detached}<span class="hl-chip warn">detached</span>{/if}
        {#if current.pr}
          <span class="hl-chip info"><Icon name="git-pull-request" size={11} />PR #{current.pr.number} · {current.pr.state}{current.pr.draft ? ' · draft' : ''}</span>
          {#if current.pr.checks}
            <span class="hl-chip ok"><Icon name="check" size={11} />{current.pr.checks.passing}</span>
            <span class="hl-chip err"><Icon name="x" size={11} />{current.pr.checks.failing}</span>
            <span class="hl-chip"><Icon name="clock" size={11} />{current.pr.checks.pending}</span>
          {/if}
        {/if}
      </div>

      {#if current.error}
        <div class="banner banner-error small">{current.error}</div>
      {:else}
        <p class="ws-faint small">Commits, pushes and pull requests are done by the agent in its session; this tab only posts the replies you send and the threads you resolve. The push guard in the app's clone refuses force pushes and default-branch pushes.</p>
        {#if current.pr && current.pr.state.toUpperCase() === 'OPEN'}
          <PrComments {scopeId} checkout={current} {onOpenSession} />
        {/if}
      {/if}
    {:else}
      <p class="ws-faint small">Select a checkout.</p>
    {/if}
  </div>
</div>
