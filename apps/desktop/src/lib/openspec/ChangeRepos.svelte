<script lang="ts">
import type { ChangeRepos, TargetRepo } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import PrChip from './PrChip.svelte';
import { addTargetScope, fetchRepos, onOpenSpecChanged, prepareRepos } from './openspec.svelte';

/**
 * The code repos of a change, right in the panel: the change's branch, each
 * repo with where its checkout for the change stands (on the branch, no
 * worktree yet, not a howlness repo or folder) and its pull request, plus
 * Prepare for the missing worktrees and "Add" for repos howlness does not
 * know. The common single-repo case shows one row: this folder.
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
</script>

{#if repos}
  <section class="os-repos" aria-label="Repos">
    <div class="os-repos-head">
      <span class="os-step-label">Repos</span>
      <span class="hl-chip os-repos-branch" title={repos.branchSource === 'clarify' ? 'The branch clarify.md records' : 'No branch in clarify.md yet: the default for the change'}>
        <Icon name="git-branch" size={11} />{repos.branch}
      </span>
      {#if repos.store.pr && !repos.repos.some((target) => target.self)}<PrChip pr={repos.store.pr} label="The change's OpenSpec files" />{/if}
      <span class="grow"></span>
      {#if repos.missing > 0}
        <button type="button" class="ws-btn-tiny" disabled={!!busy} onclick={() => void prepare()}
          title={`Create the change's worktree${repos.missing === 1 ? '' : 's'} on ${repos.branch} (the repos' own checkouts are left alone)`}>
          {#if busy === 'prepare'}<Spinner size={10} />{:else}<Icon name="plus" size={11} />{/if}
          Prepare {repos.missing} worktree{repos.missing === 1 ? '' : 's'}
        </button>
      {/if}
    </div>
    <ul class="os-repo-list">
      {#each repos.repos as target (target.name)}
        {@const mark = status(target, repos.branch)}
        <li class="os-repo" data-state={target.state} title={tooltip(target, repos.branch)}>
          <Icon name={target.self ? 'folder' : 'git-branch'} size={12} />
          <span class="os-repo-name">{target.self ? 'this folder' : (target.repo ?? target.name)}</span>
          <span class={`os-repo-state ${mark.cls}`}>{repos.decided || !target.self ? mark.text : 'until the proposal names the repos'}</span>
          <span class="grow"></span>
          {#if target.pr}<PrChip pr={target.pr} label={target.self ? 'This folder' : (target.repo ?? target.name)} />{/if}
          {#if target.state === 'no-scope' && target.suggest}
            <button type="button" class="ws-btn-tiny" disabled={!!busy} onclick={() => void add(target)}
              title={target.suggest.kind === 'folder' ? `Add ${target.suggest.path} as a folder` : `Add ${target.suggest.host}/${target.suggest.repo} (cloned on first use)`}>
              {#if busy === target.name}<Spinner size={10} />{:else}<Icon name="plus" size={11} />{/if}Add
            </button>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}

<style>
  .os-repos { display: flex; flex-direction: column; gap: 4px; }
  .os-repos-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .os-repos-branch { max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
  .os-repo-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
  .os-repo { display: flex; align-items: center; gap: 6px; font-size: 12px; min-height: 22px; color: var(--muted); }
  .os-repo-name { font-family: var(--mono); color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .os-repo-state { font-size: 11.5px; white-space: nowrap; }
  .os-repo-state.ok { color: var(--ok); }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
</style>
