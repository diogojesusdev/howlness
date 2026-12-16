<script lang="ts">
import type { PullRequest, RelatedPr, RelatedPrState, RelatedPrs } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import RepoPicker from '../components/RepoPicker.svelte';
import Spinner from '../components/Spinner.svelte';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import { openExternal } from '../shell';
import { addRelatedPr, fetchOpenPrs, fetchRelatedPrs, onOpenSpecChanged, removeRelatedPr } from './openspec.svelte';
import { lastSeen, remember } from './lastSeen';
import { mergeRelatedPrs, parsePrNumber, relatedChips, relatedKey } from './relatedPrs';

/**
 * The Related PRs section of the OpenSpec progress column, under Code: the other pull requests this change depends on
 * (a library or API PR that must merge first). Each row is one line (repo#number and title, a link) with its status
 * chips under it: approvals against what the base branch requires, how far its branch is behind the base, and merged,
 * closed or draft. The user adds one with the repo picker (then a pick of the repo's open PRs, or a number); an agent
 * adds and removes its own with `openspec_related_pr_add/remove` and the list follows through `openspec.changed`.
 *
 * Read on mount and by the refresh button, drawn from the last copy while it loads, and a failed read keeps what was
 * known (`mergeRelatedPrs`) with a small hint instead of emptying the rows.
 */
let { scopeId, change }: { scopeId: string; change: string } = $props();

const cacheKey = (id: string, name: string) => `related-prs\n${id}\n${name}`;
// svelte-ignore state_referenced_locally
let data = $state<RelatedPrs | null>(lastSeen<RelatedPrs>(cacheKey(scopeId, change)));
let error = $state<string | null>(null);
let loading = $state(false);
let busy = $state<string | null>(null);
let shown: string | null = null;

/** One read at a time wins: an older answer arriving late must not overwrite a newer one. */
let readSeq = 0;
async function load(name: string, fresh = false): Promise<void> {
  const seq = ++readSeq;
  loading = true;
  try {
    const next = await fetchRelatedPrs(scopeId, name, fresh);
    if (name !== shown || seq !== readSeq) return;
    data = remember(cacheKey(scopeId, name), { ...next, prs: mergeRelatedPrs(data?.prs ?? null, next.prs) });
    error = null;
  } catch (failure) {
    if (name === shown && seq === readSeq) error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    if (seq === readSeq) loading = false;
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  shown = name;
  data = lastSeen<RelatedPrs>(cacheKey(id, name));
  error = null;
  void load(name);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void load(name); }, 300);
  return () => {
    if (shown === name) shown = null;
    stop();
  };
});

const prs = $derived(data?.prs ?? []);

// Adding: the repo first (the same picker as Code's +), then one of its open PRs or a number.
let step = $state<'closed' | 'repo' | 'pr'>('closed');
let picked = $state<{ host: string; repo: string } | null>(null);
let openPrs = $state<PullRequest[] | null>(null);
let openError = $state<string | null>(null);
let numberText = $state('');
let formError = $state<string | null>(null);
let openSeq = 0;

function close(): void {
  step = 'closed';
  picked = null;
  openPrs = null;
  openError = null;
  numberText = '';
  formError = null;
}

async function pickRepo(target: { kind: string; host?: string; repo?: string }): Promise<void> {
  if (target.kind !== 'repo' || !target.host || !target.repo) return;
  picked = { host: target.host, repo: target.repo };
  step = 'pr';
  openPrs = null;
  openError = null;
  formError = null;
  const seq = ++openSeq;
  try {
    const list = await fetchOpenPrs(scopeId, target.host, target.repo);
    if (seq === openSeq) openPrs = list;
  } catch (failure) {
    if (seq === openSeq) openError = failure instanceof Error ? failure.message : String(failure);
  }
}

/** Tracks one PR; the engine reads it first, so a number that is not a PR of that repo says so here. */
async function track(number: number | null): Promise<void> {
  if (!picked || busy) return;
  if (number === null) {
    formError = 'Type a pull request number, or pick one from the list.';
    return;
  }
  busy = 'add';
  formError = null;
  try {
    const next = await addRelatedPr(scopeId, change, { host: picked.host, repo: picked.repo, number });
    if (change === shown) data = remember(cacheKey(scopeId, change), next);
    close();
  } catch (failure) {
    formError = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy = null;
  }
}

async function remove(pr: RelatedPr): Promise<void> {
  if (busy) return;
  busy = `remove:${relatedKey(pr)}`;
  try {
    const next = await removeRelatedPr(scopeId, change, pr);
    if (change === shown) data = remember(cacheKey(scopeId, change), next);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

async function refresh(): Promise<void> {
  await load(change, true);
}

const shortRef = (pr: RelatedPr) => `${pr.repo.split('/').pop() ?? pr.repo}#${pr.number}`;
const iconOf = (pr: RelatedPrState) => (pr.state === 'MERGED' ? 'git-merge' : pr.state === 'CLOSED' ? 'circle-x' : 'git-pull-request');
const toneOf = (pr: RelatedPrState) => (pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.state === 'OPEN' ? 'open' : 'unknown');
const rowTitle = (pr: RelatedPrState) => `${pr.host}/${pr.repo}#${pr.number}${pr.title ? ` · ${pr.title}` : ''}${pr.base ? `\nInto ${pr.base}` : ''}\nOpen it on GitHub`;
</script>

<section class="os-related" aria-label="Related pull requests">
  <div class="os-code-head">
    <span class="ws-row-label os-code-label">Related PRs{#if loading && !prs.length} <Spinner size={9} />{/if}</span>
    <span class="grow"></span>
    {#if prs.length}
      <IconButton quiet icon="rotate-cw" size="sm" label="Read these pull requests again" busy={loading} onclick={() => void refresh()} />
    {/if}
    <IconButton quiet icon="plus" size="sm" label="Track a pull request this change depends on" expanded={step !== 'closed'} disabled={!!busy}
      onclick={() => (step === 'closed' ? (step = 'repo') : close())} />
  </div>

  {#if step === 'repo'}
    <RepoPicker repoOnly submitLabel="Next" repoHint="The repo of the pull request this change depends on." onCancel={close} onAdd={pickRepo} />
  {:else if step === 'pr' && picked}
    <form class="os-rpr-form" aria-label="Pick a pull request" onsubmit={(event) => { event.preventDefault(); void track(parsePrNumber(numberText)); }}>
      <div class="os-rpr-form-head">
        <span class="os-rpr-picked" title={`${picked.host}/${picked.repo}`}>{picked.repo}</span>
        <span class="grow"></span>
        <Button variant="ghost" size="sm" onclick={() => (step = 'repo')} title="Pick another repo">Change repo</Button>
        <IconButton quiet size="sm" icon="x" label="Cancel: close without tracking" onclick={close} />
      </div>
      {#if openPrs === null && !openError}
        <p class="ws-faint small"><Spinner size={10} /> Reading its open pull requests…</p>
      {:else if openError}
        <p class="ws-faint small" role="status" title={openError}>Could not list its open pull requests ({openError}). Type the number instead.</p>
      {:else if openPrs && openPrs.length}
        <ul class="os-rpr-open" aria-label="Open pull requests">
          {#each openPrs.slice(0, 30) as item (item.number)}
            <li>
              <Button variant="ghost" size="sm" class="os-rpr-open-row" disabled={!!busy} title={item.title} onclick={() => void track(item.number)}>
                <span class="os-rpr-num">#{item.number}</span><span class="os-rpr-open-title">{item.title}</span>{#if item.draft}<span class="ws-faint">draft</span>{/if}
              </Button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="ws-faint small">No open pull request in this repo. Type a number to track a merged or closed one.</p>
      {/if}
      <div class="os-rpr-number">
        <Input class="os-rpr-input" value={numberText} placeholder="Number or link, for example 123" aria-label="Pull request number" spellcheck="false"
          oninput={(event) => { numberText = event.currentTarget.value; formError = null; }} />
        <Button type="submit" variant="primary" size="sm" icon="plus" busy={busy === 'add'} disabled={!!busy || !numberText.trim()}>Track</Button>
      </div>
      {#if formError}<p class="os-rpr-error small" role="alert" title={formError}><Icon name="circle-alert" size={11} />{formError}</p>{/if}
    </form>
  {/if}

  {#if prs.length}
    <div class="os-rpr-list">
      {#each prs as pr (relatedKey(pr))}
        {@const chips = relatedChips(pr)}
        <div class="os-rpr" data-state={toneOf(pr)}>
          <div class="os-rpr-head">
            <Icon name={iconOf(pr)} size={12} />
            <a class="os-rpr-link" href={pr.url} target="_blank" rel="noreferrer" title={rowTitle(pr)}
              onclick={(event) => { event.preventDefault(); void openExternal(pr.url); }}>
              <span class="os-rpr-ref">{shortRef(pr)}</span>{#if pr.title}<span class="os-rpr-title">{pr.title}</span>{/if}
            </a>
            {#if pr.agent}<span class="os-rpr-agent" title="Added by an agent: it keeps this list in step with what the change needs">auto</span>{/if}
            <IconButton quiet size="sm" class="os-rpr-remove" icon="trash" label={`Stop tracking ${shortRef(pr)}`} busy={busy === `remove:${relatedKey(pr)}`} disabled={!!busy} onclick={() => void remove(pr)} />
          </div>
          {#if chips.length || pr.error}
            <div class="os-rpr-chips">
              {#each chips as chip (chip.id)}
                <Chip tone={chip.tone} title={chip.title}>{#if chip.icon}<Icon name={chip.icon} size={10} />{/if}{chip.text}</Chip>
              {/each}
              {#if pr.error}
                <span class="os-rpr-error small" title={pr.error}><Icon name="triangle-alert" size={10} />{pr.state ? 'Could not refresh' : 'Could not read'}: {pr.error}</span>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {:else if step === 'closed'}
    {#if error && !data}
      <div class="os-banner err small" role="alert">Related PRs: {error}</div>
    {:else if data}
      <p class="ws-faint small os-rpr-hint">Other pull requests this change depends on show here, with their approvals and whether they are merged.</p>
    {/if}
  {/if}
  {#if error && prs.length}
    <p class="os-rpr-error small" role="status" title={error}><Icon name="triangle-alert" size={10} />Could not refresh: {error}</p>
  {/if}
</section>

<style>
  .os-related { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; margin-top: 8px; }
  .os-rpr-hint { margin: 0; }
  .os-rpr-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 5px; min-width: 0; }
  .os-rpr { display: grid; gap: 3px; min-width: 0; padding-left: 6px; border-left: 2px solid rgba(143, 184, 232, 0.35); }
  .os-rpr[data-state='merged'] { border-left-color: var(--ok); }
  .os-rpr[data-state='closed'] { border-left-color: var(--error); }
  .os-rpr-head { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 11px; }
  .os-rpr-link { display: flex; align-items: baseline; gap: 6px; flex: 1 1 auto; min-width: 0; color: var(--text); text-decoration: none; }
  .os-rpr-link:hover .os-rpr-ref { text-decoration: underline; }
  .os-rpr-ref { flex: none; font-weight: 600; }
  .os-rpr-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .os-rpr-agent { flex: none; padding: 0 4px; font-size: 10px; border: 1px solid var(--border); color: var(--muted); }
  .os-rpr-head :global(.os-rpr-remove) { flex: none; }
  .os-rpr-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; padding-left: 18px; }
  .os-rpr-chips :global(.hl-chip) { display: inline-flex; align-items: center; gap: 3px; }
  .os-rpr-error { display: inline-flex; align-items: center; gap: 4px; min-width: 0; overflow-wrap: anywhere; color: var(--warn); }
  .os-rpr-form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; padding: 6px; border: 1px solid var(--border); }
  .os-rpr-form-head { display: flex; align-items: center; gap: 4px; min-width: 0; font-size: 11px; }
  .os-rpr-picked { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .os-rpr-open { display: grid; gap: 1px; max-height: 150px; margin: 0; padding: 0; overflow-y: auto; list-style: none; }
  .os-rpr-open :global(.os-rpr-open-row) { display: flex; align-items: baseline; justify-content: flex-start; gap: 6px; width: 100%; min-width: 0; text-align: left; }
  .os-rpr-num { flex: none; color: var(--muted); }
  .os-rpr-open-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .os-rpr-number { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .os-rpr-number :global(.os-rpr-input) { flex: 1 1 auto; min-width: 0; }
</style>
