<script lang="ts">
/** The pull requests being reviewed, and the ways to bring one in: a link, a Jira key, or one that waits for you. */
import type { PullRequest, RepoSuggestion, RepoSuggestions, Review, ReviewJiraImport, ReviewSuggestion, ReviewSuggestions } from '@howlness/protocol';
import { onMount } from 'svelte';
import { api } from '../../api';
import { jiraUrl } from '../../chips';
import { githubNames } from '../../githubNames.svelte';
import { desk, errorText } from '../../review/desk.svelte';
import { plainTitle, reviewStatus } from '../../review/model';
import { groupReviewsByJira } from '../../reviewJira';
import { openExternal } from '../../shell';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import CollapseToggle from '../../ui/CollapseToggle.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Input from '../../ui/Input.svelte';
import Menu from '../../ui/Menu.svelte';
import MenuItem from '../../ui/MenuItem.svelte';
import Select from '../../ui/Select.svelte';
import Icon from '../Icon.svelte';
import Spinner from '../Spinner.svelte';
import ReviewFiles from './ReviewFiles.svelte';

let { onCollapse }: { onCollapse: () => void } = $props();

let text = $state('');
let busy = $state(false);
/** What the last add did, when there is more to say than the new row. */
let note = $state<{ text: string; error?: boolean }[]>([]);
let suggestions = $state<ReviewSuggestions | null>(null);
let suggestError = $state<string | null>(null);
let openMenu = $state<string | null>(null);
let field = $state<HTMLInputElement | null>(null);

const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);
const groups = $derived(groupReviewsByJira(store.reviews));
const listed = $derived(new Set(store.reviews.map((review) => `${review.host}/${review.repo}#${review.number}`.toLowerCase())));
const waiting = $derived((suggestions?.items ?? []).filter((item) => !listed.has(`${item.host}/${item.repo}#${item.number}`.toLowerCase())));
const requested = $derived(waiting.filter((item) => item.reason === 'requested'));
const mine = $derived(waiting.filter((item) => item.reason === 'mine'));
const adding = $derived(desk.adding);
const showAdd = $derived(adding || store.reviews.length === 0);
const isLink = $derived(/\/pull\/\d+/.test(text));
const isJira = $derived(!isLink && /[A-Za-z][A-Za-z0-9]+-\d+/.test(text));

onMount(() => { void suggest(false); });

async function suggest(fresh: boolean): Promise<void> {
  try {
    suggestions = await api.get<ReviewSuggestions>(`/api/reviews/suggested${fresh ? '?fresh=1' : ''}`);
    suggestError = null;
  } catch (error) {
    suggestError = errorText(error);
  }
}

function toggleAdd(): void {
  desk.adding = !desk.adding;
  note = [];
  if (desk.adding) {
    void suggest(true);
    setTimeout(() => field?.focus(), 0);
  }
}

/** One line for the outcome of a Jira search: found, added, already listed, nothing found. */
function jiraSummary(result: ReviewJiraImport): string {
  const added = result.added.length;
  const there = result.alreadyPresent.length;
  const count = (value: number) => `${value} pull request${value === 1 ? '' : 's'}`;
  if (!added && !there) return `No open pull requests found for ${result.key}.`;
  if (!added) return there === 1 ? `The pull request for ${result.key} is already in the list.` : `All ${there} pull requests for ${result.key} are already in the list.`;
  return there ? `Added ${count(added)} for ${result.key}; ${there} already in the list.` : `Added ${count(added)} for ${result.key}.`;
}

async function run(work: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  note = [];
  try { await work(); } catch (error) { note = [{ text: errorText(error), error: true }]; } finally { busy = false; }
}

const add = () => run(async () => {
  const value = text.trim();
  if (!value) return;
  if (isLink) {
    const review = await store.addReview({ url: value });
    text = '';
    desk.adding = false;
    desk.open(review.id);
  } else if (isJira) {
    const result = await store.addReviewsFromJira(value);
    note = [{ text: jiraSummary(result) }, ...result.notes.map((item) => ({ text: item, error: true }))];
    const first = result.added[0] ?? result.alreadyPresent[0];
    if (first) desk.open(first.id);
    if (result.added.length) text = '';
  } else note = [{ text: 'Paste a link to a pull request, or a Jira link or key.', error: true }];
});

const addSuggested = (item: { host: string; repo: string; number: number }) => run(async () => {
  const review = await store.addReview({ host: item.host, repo: item.repo, number: item.number });
  desk.adding = false;
  desk.open(review.id);
});

// ---------- browsing a repository ----------
let browsing = $state(false);
let repoQuery = $state('');
let repos = $state<RepoSuggestion[]>([]);
let repo = $state<RepoSuggestion | null>(null);
let pulls = $state<PullRequest[] | null>(null);
let browseNote = $state<string | null>(null);
let searching = $state(false);

$effect(() => {
  if (!browsing) return;
  const query = repoQuery;
  let live = true;
  searching = true;
  const timer = setTimeout(async () => {
    try {
      const result = await api.get<RepoSuggestions>(`/api/repos?${new URLSearchParams({ q: query })}`);
      if (live) { repos = result.repos; browseNote = result.note; }
    } catch (error) {
      if (live) { repos = []; browseNote = errorText(error); }
    } finally {
      if (live) searching = false;
    }
  }, 250);
  return () => { live = false; clearTimeout(timer); };
});

$effect(() => {
  const chosen = repo;
  if (!browsing || !chosen) return;
  let live = true;
  pulls = null;
  void api.get<PullRequest[]>(`/api/review-pull-requests?${new URLSearchParams({ host: chosen.host, repo: chosen.repo })}`)
    .then((result) => { if (live) pulls = result; })
    .catch((error) => { if (live) { pulls = []; browseNote = errorText(error); } });
  return () => { live = false; };
});

const repoOptions = $derived((repo && !repos.some((item) => item.host === repo?.host && item.repo === repo?.repo) ? [repo, ...repos] : repos)
  .map((item) => ({ value: `${item.host}/${item.repo}`, label: item.repo, hint: item.host })));

function menuFor(event: MouseEvent, id: string): void {
  event.stopPropagation();
  openMenu = openMenu === id ? null : id;
}
</script>

<svelte:window onclick={() => (openMenu = null)} />

{#snippet row(review: Review)}
  {@const current = review.id === desk.review?.id}
  {@const status = reviewStatus(review, current ? store.drafts : [])}
  {@const listed = desk.listed.includes(review.id)}
  <div class="rv-pull" class:listed class:on={current}>
  <div class="rv-row" class:on={current} data-review={review.id}>
    <button type="button" class="rv-row-main" aria-current={current ? 'true' : undefined} data-tip={`${review.title}\n${review.repo} #${review.number}`} onclick={() => desk.open(review.id)}>
      <span class="rv-row-title">{plainTitle(review.title)}</span>
      <span class="rv-row-sub"><span class="rv-cut">{review.repo.split('/').pop()} #{review.number}</span><span class={`rv-state ${status.tone}`}>{#if status.tone === 'live'}<Spinner size={10} />{/if}{status.text}</span></span>
    </button>
    <span class="rv-row-more" class:open={openMenu === review.id}>
      <IconButton bare size="sm" icon="more" label={`More for ${review.repo} #${review.number}`} expanded={openMenu === review.id} busy={!!desk.busy[`remove:${review.id}`]} onclick={(event: MouseEvent) => menuFor(event, review.id)} />
      {#if openMenu === review.id}
        <Menu lift preferDown>
          <MenuItem onclick={() => openExternal(review.url)}><Icon name="github" size={13} />Open on GitHub</MenuItem>
          <MenuItem danger title="Takes it off this list with its AI reviews. Nothing changes on GitHub." onclick={() => void desk.remove(review)}><Icon name="trash" size={13} />Remove from the list</MenuItem>
        </Menu>
      {/if}
    </span>
  </div>
  {#if listed}<ReviewFiles {review} />{/if}
  </div>
{/snippet}

{#snippet suggestion(item: ReviewSuggestion)}
  <button type="button" class="rv-row-main rv-suggested" disabled={busy} data-tip={`Add ${item.repo} #${item.number}\n${item.title}`} onclick={() => void addSuggested(item)}>
    <span class="rv-row-title">{plainTitle(item.title)}</span>
    <span class="rv-row-sub"><span class="rv-cut">{item.repo.split('/').pop()} #{item.number}{item.reason === 'requested' && item.author ? ` · ${githubNames.label(item.host, item.author)}` : ''}</span>{#if item.draft}<span class="rv-state">Draft</span>{/if}</span>
  </button>
{/snippet}

<div class="rv-pane-head">
  <h2><CollapseToggle variant="title" side="left" collapsed={false} label="reviews panel" title="PR Reviews" onToggle={onCollapse} /></h2>
  <span class="grow"></span>
  {#if store.reviews.length}<IconButton quiet size="sm" icon={adding ? 'x' : 'plus'} label={adding ? 'Close' : 'Add a pull request'} expanded={adding} onclick={toggleAdd} />{/if}
  <CollapseToggle quiet side="left" collapsed={false} label="reviews panel" onToggle={onCollapse} />
</div>

<div class="rv-inbox">
  {#if showAdd}
    <form class="rv-add" aria-label="Add a pull request" onsubmit={(event) => { event.preventDefault(); void add(); }}>
      <div class="rv-add-field">
        <Input bind:value={text} bind:el={field} placeholder="Pull request link or Jira key" aria-label="Pull request link or Jira key" spellcheck="false" oninput={() => (note = [])} />
        <Button size="md" type="submit" {busy} disabled={!text.trim()}>{isJira ? 'Find' : 'Add'}</Button>
      </div>
      {#each note as item, index (index)}<p class="rv-note" class:err={item.error} role={item.error ? 'alert' : 'status'}>{item.text}</p>{/each}
      <button type="button" class="rv-more" aria-expanded={browsing} onclick={() => (browsing = !browsing)}><Icon name={browsing ? 'chevron-down' : 'chevron-right'} size={12} />Browse a repository</button>
      {#if browsing}
        <Select options={repoOptions} value={repo ? `${repo.host}/${repo.repo}` : ''} placeholder="Search repositories" searchPlaceholder="Search repositories…" ariaLabel="Repository"
          emptyLabel={searching ? 'Searching…' : 'No repositories found'} onsearch={(value) => (repoQuery = value)}
          onchange={(value) => { repo = repos.find((item) => `${item.host}/${item.repo}` === value) ?? null; }} />
        {#if browseNote}<p class="rv-note" role="status">{browseNote}</p>{/if}
        {#if repo && !pulls}<p class="rv-note"><Spinner size={11} /> Reading its pull requests…</p>
        {:else if repo && pulls && !pulls.length}<p class="rv-note">No open pull requests.</p>
        {:else if repo && pulls}
          {#each pulls as item (item.number)}
            <button type="button" class="rv-row-main rv-suggested" disabled={busy} onclick={() => void addSuggested({ host: repo!.host, repo: repo!.repo, number: item.number })}>
              <span class="rv-row-title">{item.title}</span><span class="rv-row-sub"><span class="rv-cut">#{item.number}</span>{#if item.draft}<span class="rv-state">Draft</span>{/if}</span>
            </button>
          {/each}
        {/if}
      {/if}
      {#if requested.length}<h3 class="rv-label">Waiting for your review</h3>{#each requested as item (item.url)}{@render suggestion(item)}{/each}{/if}
      {#if mine.length}<h3 class="rv-label">Your pull requests</h3>{#each mine as item (item.url)}{@render suggestion(item)}{/each}{/if}
      {#if !suggestions && !suggestError}<p class="rv-note"><Spinner size={11} /> Looking for pull requests that wait for you…</p>{/if}
      {#each [...(suggestError ? [suggestError] : []), ...(suggestions?.notes ?? [])] as item (item)}<p class="rv-note">{item}</p>{/each}
    </form>
    {#if store.reviews.length}<h3 class="rv-label">In review</h3>{/if}
  {/if}
  {#each groups.groups as group (group.key)}
    <div role="group" aria-label={`${group.key} pull requests`}>
      {#if jiraUrl(group.key, { jiraBase })}
        <button type="button" class="rv-label rv-jira" aria-label={`Open Jira issue ${group.key}`} data-tip={`Open ${group.key} on Jira in your browser`} onclick={() => { const url = jiraUrl(group.key, { jiraBase }); if (url) void openExternal(url); }}><Icon name="jira" size={11} />{group.key}</button>
      {:else}<h3 class="rv-label rv-jira"><Icon name="jira" size={11} />{group.key}</h3>{/if}
      {#each group.reviews as review (review.id)}{@render row(review)}{/each}
    </div>
  {/each}
  {#each groups.ungrouped as review (review.id)}{@render row(review)}{/each}
</div>
