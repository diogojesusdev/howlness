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

const ownerBusy = $derived(!!repo?.sessionId && store.session(repo.sessionId)?.state === 'running');
const request = $derived(repo ? shipRequest(repo, { busy: ownerBusy }) : null);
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
    <h2 title={name}><Icon name="git-branch" size={13} />{name}</h2>
    {#if repo}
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
  <div class="scm-col-body">
    {#if !repo}
      <p class="ws-faint small">{note ?? 'Nothing checked out for this repo yet.'}</p>
    {:else}
      <p class="hl-git-path" title={repo.path}>{repo.path}</p>
      {#if next}
        <p class="hl-git-next small"><span class="hl-chip {next.tone}">Next: {next.label}</span>
          {#if request && !request.enabled && request.why}<span class="ws-faint">{request.why}</span>{/if}</p>
      {/if}
      <div class="hl-chips">
        <span class="hl-chip"><Icon name="git-branch" size={11} />{repo.branch ?? 'detached'}</span>
        {#if repo.upstream}<span class="hl-chip"><Icon name="arrow-up" size={11} />{repo.upstream}</span>{/if}
        {#if repo.behind > 0}<span class="hl-chip warn"><Icon name="arrow-down" size={11} />{repo.behind} behind</span>{/if}
        {#if repo.ahead > 0}<span class="hl-chip info"><Icon name="arrow-up" size={11} />{repo.ahead} ahead</span>{/if}
        {#if repo.changed > 0}<span class="hl-chip info"><Icon name="circle-dot" size={11} />{repo.changed} uncommitted</span>{/if}
        {#if repo.detached}<span class="hl-chip warn">detached</span>{/if}
        {#if repo.pr}
          <span class="hl-chip info"><Icon name="git-pull-request" size={11} />PR #{repo.pr.number} · {repo.pr.state}{repo.pr.draft ? ' · draft' : ''}</span>
          {#if repo.pr.checks}
            <span class="hl-chip ok"><Icon name="check" size={11} />{repo.pr.checks.passing}</span>
            <span class="hl-chip err"><Icon name="x" size={11} />{repo.pr.checks.failing}</span>
            <span class="hl-chip"><Icon name="clock" size={11} />{repo.pr.checks.pending}</span>
          {/if}
        {/if}
      </div>
      {#if repo.error}
        <div class="banner banner-error small">{repo.error}</div>
      {:else if repo.pr && repo.pr.state.toUpperCase() === 'OPEN'}
        <PrComments {scopeId} checkout={repo} checkoutKey={checkout} {onOpenSession} />
      {/if}
    {/if}
  </div>
</section>
