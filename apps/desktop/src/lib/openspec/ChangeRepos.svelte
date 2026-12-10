<script lang="ts">
import type { ChangeRepos, StageAction, TargetRepo } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import PrChip from './PrChip.svelte';
import { api } from '../api';
import { ChangeEnv, ChangePrs } from './codeState.svelte';
import EnvBar from './EnvBar.svelte';
import EnvLines from './EnvLines.svelte';
import PrLine from './PrLine.svelte';
import { addTargetScope, fetchRepos, onOpenSpecChanged, prepareRepos } from './openspec.svelte';
import { groupEnv, prAttention, prEntryOf } from './repoGroups';
import './parity-env.css';

/**
 * The Code row of the Change progress column, per repo: the change's branch,
 * then per repo its short name with VS Code and folder buttons (its checkout
 * for the change) and its pull request, a line saying where that checkout
 * stands (on the branch, no worktree yet, not a howlness repo or folder), its
 * environment services (local and feature, `EnvLines`) and, only when there
 * is something to do, one line about its pull request (`PrLine`). Prepare
 * creates the missing worktrees and "Add" adds a repo howlness does not know.
 * One repo of its own: this folder. The env-wide buttons and the services of
 * no repo come last (`EnvBar`).
 */
let { scopeId, change, featureEnv = null }: { scopeId: string; change: string; featureEnv?: StageAction | null } = $props();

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

const env = new ChangeEnv();
/** Local or Feature env: which environment's rows the Code section shows (remembered per change). */
const modeKey = (name: string) => `howlness.openspec.env-mode.${scopeId}.${name}`;
let mode = $state<'local' | 'feature'>('local');
$effect(() => { mode = localStorage.getItem(modeKey(change)) === 'feature' ? 'feature' : 'local'; });
function pickMode(next: 'local' | 'feature') {
  mode = next;
  localStorage.setItem(modeKey(change), next);
}
const prs = new ChangePrs();
$effect(() => env.attach(scopeId, change));
$effect(() => prs.attach(scopeId, change));

/** Hidden until the Local env stage wrote something (or the Feature env stage is on for this folder). */
const envShown = $derived(!!env.env && (env.env.manifest || !!env.env.error || env.env.runbook || !!featureEnv));
/** The store's own repo when it is not one of the change's targets: its services and its PR go under "this folder". */
const STORE = '\u0000store';
const storeTarget = $derived.by((): TargetRepo | null => {
  if (!repos || repos.repos.some((target) => target.self) || !repos.store.repo) return null;
  return {
    name: STORE, self: false, source: 'store', scopeId: null, scopeLabel: null, host: repos.store.host, repo: repos.store.repo, dir: null,
    worktree: null, state: 'ready', current: repos.store.current, changed: 0, note: null, suggest: null, pr: repos.store.pr,
  };
});
const groups = $derived(groupEnv([...(repos?.repos ?? []), ...(storeTarget ? [storeTarget] : [])], envShown ? env.env!.services : [], envShown ? env.env!.links : []));
/** Per environment: how many services, and one dot for all of them (all running, some, none). */
const kinds = $derived.by(() => {
  const services = envShown ? env.env!.services : [];
  const of = (remote: boolean) => services.filter((service) => !!service.remote === remote);
  const health = (list: typeof services) => (list.length === 0 ? '' : list.every((s) => s.status === 'running') ? 'running' : list.some((s) => s.status === 'running' || s.status === 'unhealthy' || s.status === 'starting') ? 'unhealthy' : 'stopped');
  return { local: { count: of(false).length, health: health(of(false)) }, feature: { count: of(true).length, health: health(of(true)) } };
});
const storeGroup = $derived(groups.byRepo.get(STORE) ?? null);
const entries = $derived(prs.prs?.prs ?? []);
const storeEntry = $derived(entries.find((entry) => entry.store) ?? null);
const storeShown = $derived(!!storeGroup || !!prAttention(repos?.store.pr ?? null, storeEntry));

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
    {#if envShown}
      <div class="os-envtabs" role="tablist" aria-label="Environment">
        {#each [['local', 'Local'], ['feature', 'Feature env']] as [key, label] (key)}
          {@const k = kinds[key as 'local' | 'feature']}
          <button type="button" role="tab" class="os-envtab" class:on={mode === key} class:feature={key === 'feature'} aria-selected={mode === key} onclick={() => pickMode(key as 'local' | 'feature')}
            title={key === 'local' ? 'Services running on this machine' : 'The feature-branch deployment in the cluster'}>
            {#if k.health}<span class={`os-env-dot ${k.health}`} aria-hidden="true"></span>{/if}{label}{#if k.count}<span class="os-envtab-count">{k.count}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}
    {#each repos.repos as target (target.name)}
      {@const mark = status(target, repos.branch)}
      <div class="os-repo" data-state={target.state}>
        <div class="ws-env-repo" title={tooltip(target, repos.branch)}>
          <span class="ws-env-repo-name">{nameOf(target)}</span>
          <span class="ws-env-repo-actions">
            <button type="button" class="icon-btn" disabled={!target.dir && !target.self} title={`Open ${nameOf(target)} in VS Code`} aria-label={`Open ${nameOf(target)} in VS Code`} onclick={() => void open(target, 'vscode')}><Icon name="code" size={13} /></button>
            <button type="button" class="icon-btn" disabled={!target.dir && !target.self} title={`Open the folder of ${nameOf(target)}`} aria-label={`Open the folder of ${nameOf(target)}`} onclick={() => void open(target, 'folder')}><Icon name="folder" size={13} /></button>
            {#if target.pr}<PrChip pr={target.pr} label={nameOf(target)} />{/if}
          </span>
        </div>
        <div class="os-repo-line" title={tooltip(target, repos.branch)}>
          <span class={`os-repo-state ${mark.cls}`}>{repos.decided || !target.self ? mark.text : 'until the proposal names the repos'}</span>
          {#if target.state === 'no-scope' && target.suggest}
            <button type="button" class="ws-btn-tiny" disabled={!!busy} onclick={() => void add(target)}
              title={target.suggest.kind === 'folder' ? `Add ${target.suggest.path} as a folder` : `Add ${target.suggest.host}/${target.suggest.repo} (cloned on first use)`}>
              {#if busy === target.name}<Spinner size={10} />{:else}+{/if} Add
            </button>
          {/if}
        </div>
        {#if envShown}
          {@const group = groups.byRepo.get(target.name)}
          {#if group}<EnvLines {env} {group} {featureEnv} {mode} />{/if}
        {/if}
        <PrLine pr={target.pr} entry={prEntryOf(target, entries)} {prs} label={nameOf(target)} />
      </div>
    {/each}
    {#if !repos.repos.some((target) => target.self)}
      {#if storeShown}
        <div class="os-repo">
          <div class="ws-env-repo" title="This folder: the change's OpenSpec files"><span class="ws-env-repo-name">this folder</span></div>
          {#if storeGroup}<EnvLines {env} group={storeGroup} {featureEnv} {mode} />{/if}
          <PrLine pr={repos.store.pr} entry={storeEntry} {prs} label="this folder" />
        </div>
      {/if}
    {/if}
  </section>
{:else if error}
  <div class="os-banner err small" role="alert">Repos: {error}</div>
{/if}

{#if envShown || (env.error && !env.env)}
  <EnvBar {env} other={groups.other} {featureEnv} {mode} />
{/if}
{#if prs.error && !prs.prs}
  <div class="ws-faint small os-prs-error" title={prs.error}>PR comments: {prs.error}</div>
{/if}

<style>
  .os-repos { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .os-repos .ws-env-head { min-width: 0; }
  .os-repos-branch { max-width: 100%; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-repo { display: grid; gap: 1px; min-width: 0; padding-left: 6px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-repo-line { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; color: var(--faint); }
  .os-repo-state { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-repo-state.ok { color: var(--ok); }
  .os-repo-state.warn { color: var(--warn); }
  .os-repo-state.err { color: var(--error); white-space: normal; }
  .os-envtabs { display: flex; gap: 2px; padding: 2px; border: 1px solid var(--border-strong); background: rgba(0, 0, 0, 0.18); }
  .os-envtab { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 2px 8px; font: inherit; font-size: 11.5px; font-weight: 600; color: var(--muted); background: transparent; border: 1px solid transparent; cursor: pointer; }
  .os-envtab:hover { color: var(--text); }
  .os-envtab.on { color: var(--text); background: rgba(217, 164, 65, 0.16); border-color: rgba(217, 164, 65, 0.5); }
  .os-envtab.feature.on { background: rgba(127, 180, 255, 0.14); border-color: rgba(127, 180, 255, 0.5); }
  .os-envtab-count { min-width: 14px; padding: 0 4px; font-size: 10px; text-align: center; border-radius: 999px; background: rgba(214, 196, 172, 0.15); color: var(--muted); }
</style>
