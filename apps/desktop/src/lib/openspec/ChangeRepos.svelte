<script lang="ts">
import type { ChangeRepos, TargetRepo } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import PrChip from './PrChip.svelte';
import { api } from '../api';
import { addTargetScope, fetchRepos, onOpenSpecChanged, prepareRepos } from './openspec.svelte';

/**
 * The code repos of a change, the top of MAI Workstation's Code block: the
 * change's branch, then per repo its short name with VS Code and folder
 * buttons (its checkout for the change) and its pull request, and a line
 * saying where that checkout stands (on the branch, no worktree yet, not a
 * howlness repo or folder). Prepare creates the missing worktrees and "Add"
 * adds a repo howlness does not know. One repo of its own: this folder.
 */
let { scopeId, change }: { scopeId: string; change: string } = $props();

/** Branches move and pull requests open outside the app: look again now and then. */
const POLL_MS = 15_000;

let repos = $state<ChangeRepos | null>(null);
let error = $state<string | null>(null);
let busy = $state<string | null>(null);
let shown: string | null = null;

async function load(name: string): Promise<void> {
  try {
    const next = await fetchRepos(scopeId, name);
    if (name !== shown) return;
    repos = next;
    error = null;
  } catch (failure) {
    if (name === shown) error = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  shown = name;
  repos = null;
  void load(name);
  const timer = setInterval(() => { if (!document.hidden) void load(name); }, POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(name); }, 300);
  return () => {
    if (shown === name) shown = null;
    clearInterval(timer);
    stop();
  };
});

async function prepare() {
  if (!repos || busy) return;
  busy = 'prepare';
  try {
    const result = await prepareRepos(scopeId, change);
    if (change === shown) repos = result.repos;
    const failed = result.results.filter((item) => item.action === 'failed');
    if (failed.length) store.toast('error', failed.map((item) => `${item.name}: ${item.note}`).join('\n'));
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

async function add(target: TargetRepo) {
  if (!target.suggest || busy) return;
  busy = target.name;
  try {
    await addTargetScope(target.suggest);
    await load(change);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

function status(target: TargetRepo, branch: string): { text: string; cls: string } {
  switch (target.state) {
    case 'missing': return { text: 'no worktree yet', cls: 'warn' };
    case 'no-scope': return { text: 'not in howlness', cls: 'warn' };
    case 'error': return { text: target.note ?? 'not usable', cls: 'err' };
    default: {
      const dirty = target.changed ? ` · ${target.changed} uncommitted` : '';
      if (target.current === branch) return { text: `on the branch${dirty}`, cls: 'ok' };
      return { text: `${target.current ? `on ${target.current}` : 'no branch'}${dirty}`, cls: target.self ? '' : 'warn' };
    }
  }
}

function tooltip(target: TargetRepo, branch: string): string {
  const lines = [target.self ? `This folder is the code repo (${target.dir})` : `${target.repo ?? target.name}${target.scopeLabel ? ` · howlness: ${target.scopeLabel}` : ''}`];
  if (target.dir && !target.self) lines.push(`Checkout for this change: ${target.dir}`);
  else if (target.worktree && target.state === 'missing') lines.push(`Prepare creates ${target.worktree} on ${branch}`);
  if (target.note) lines.push(target.note);
  lines.push(`Named in ${target.source === 'store' ? 'no file: the store itself' : target.source === 'repos' ? 'REPOS.md' : target.source === 'routing' ? 'ROUTING.md' : `${target.source}.md`}`);
  return lines.join('\n');
}

/** MAI's short names: the prefix every repo name shares is dropped (`equipment-planning-ui` → `planning-ui`). */
const shortNames = $derived.by(() => {
  const names = (repos?.repos ?? []).filter((target) => !target.self).map((target) => (target.repo ?? target.name).split('/').pop() ?? target.name);
  const words = names.map((name) => name.split('-'));
  let shared = 0;
  if (words.length > 1) {
    while (words.every((parts) => parts.length > shared + 1 && parts[shared] === words[0]![shared])) shared += 1;
  }
  return new Map(names.map((name, index) => [name, words[index]!.slice(shared).join('-')]));
});
const nameOf = (target: TargetRepo) => {
  if (target.self) return 'this folder';
  const last = (target.repo ?? target.name).split('/').pop() ?? target.name;
  return shortNames.get(last) ?? last;
};

async function open(target: TargetRepo, where: 'folder' | 'vscode') {
  try {
    await api.post(`/api/scopes/${scopeId}/openspec/changes/${encodeURIComponent(change)}/repos/open`, { name: target.name, target: where });
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  }
}
</script>

{#if repos}
  <section class="os-repos" aria-label="Repos">
    <div class="ws-env-head">
      <span class="hl-chip os-repos-branch" title={repos.branchSource === 'clarify' ? `The branch clarify.md records: ${repos.branch}` : `No branch in clarify.md yet: the default for the change (${repos.branch})`}>
        <Icon name="git-branch" size={11} />{repos.branch}
      </span>
      {#if repos.store.pr && !repos.repos.some((target) => target.self)}<PrChip pr={repos.store.pr} label="The change's OpenSpec files" />{/if}
      {#if repos.missing > 0}
        <button type="button" class="ws-action-bubble ws-tool-bubble" disabled={!!busy} onclick={() => void prepare()}
          title={`Create the change's worktree${repos.missing === 1 ? '' : 's'} on ${repos.branch} (the repos' own checkouts are left alone)`}>
          {#if busy === 'prepare'}<Spinner size={10} />{:else}⚙{/if} Prepare {repos.missing} repo{repos.missing === 1 ? '' : 's'}
        </button>
      {/if}
    </div>
    {#each repos.repos as target (target.name)}
      {@const mark = status(target, repos.branch)}
      <div class="os-repo" data-state={target.state} title={tooltip(target, repos.branch)}>
        <div class="ws-env-repo">
          <span class="ws-env-repo-name">{nameOf(target)}</span>
          <span class="ws-env-repo-actions">
            <button type="button" class="icon-btn" disabled={!target.dir && !target.self} title={`Open ${nameOf(target)} in VS Code`} aria-label={`Open ${nameOf(target)} in VS Code`} onclick={() => void open(target, 'vscode')}><Icon name="code" size={13} /></button>
            <button type="button" class="icon-btn" disabled={!target.dir && !target.self} title={`Open the folder of ${nameOf(target)}`} aria-label={`Open the folder of ${nameOf(target)}`} onclick={() => void open(target, 'folder')}><Icon name="folder" size={13} /></button>
            {#if target.pr}<PrChip pr={target.pr} label={nameOf(target)} />{/if}
          </span>
        </div>
        <div class="os-repo-line">
          <span class={`os-repo-state ${mark.cls}`}>{repos.decided || !target.self ? mark.text : 'until the proposal names the repos'}</span>
          {#if target.state === 'no-scope' && target.suggest}
            <button type="button" class="ws-btn-tiny" disabled={!!busy} onclick={() => void add(target)}
              title={target.suggest.kind === 'folder' ? `Add ${target.suggest.path} as a folder` : `Add ${target.suggest.host}/${target.suggest.repo} (cloned on first use)`}>
              {#if busy === target.name}<Spinner size={10} />{:else}+{/if} Add
            </button>
          {/if}
        </div>
      </div>
    {/each}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}

<style>
  .os-repos { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .os-repos .ws-env-head { min-width: 0; }
  .os-repos-branch { max-width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-repo { display: grid; gap: 1px; min-width: 0; padding-left: 8px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-repo-line { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; color: var(--faint); }
  .os-repo-state { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-repo-state.ok { color: var(--ok); }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
</style>
