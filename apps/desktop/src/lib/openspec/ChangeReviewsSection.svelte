<script lang="ts">
import type { ChangePrComments, ChangePrCommentsEntry, ChangeReviewDoc, ChangeReviews } from '@howlness/protocol';
import { fmtClock } from '../format';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import PrChip from './PrChip.svelte';
import TextOverlay from './TextOverlay.svelte';
import { fetchPrComments, fetchReview, fetchReviews, triagePrComments } from './envApi';
import { onOpenSpecChanged } from './openspec.svelte';
import './parity-env.css';

/**
 * The change's code reviews and the review comments of its pull requests,
 * right in the panel (Phase 5.5, MAI's CodeReviewDoc and ReviewComments):
 * one document per repo that the Code review stage wrote to `{review folder}`,
 * opened in an overlay and marked out of date when that repo's code changed
 * after it (the Checks strip's rule); and per pull request of the change, its
 * open review comments with Triage, which starts the read-only
 * `pr-comment-triage` session tagged with the change. Replies and resolving
 * stay in the Source control tab.
 */
let { scopeId, change }: { scopeId: string; change: string } = $props();

const POLL_MS = 15_000;
/** GitHub is asked through gh: less often than the local files. */
const PR_POLL_MS = 60_000;

let reviews = $state<ChangeReviews | null>(null);
let prs = $state<ChangePrComments | null>(null);
let prError = $state<string | null>(null);
let busy = $state<string | null>(null);
let open = $state<string | null>(null);
let doc = $state<{ title: string; subtitle: string; text: string; loading: boolean; error: string | null } | null>(null);
let shown: string | null = null;

async function loadReviews(name: string) {
  try {
    const next = await fetchReviews(scopeId, name);
    if (name === shown) reviews = next;
  } catch {
    // An unreadable folder just shows nothing.
  }
}

async function loadPrs(name: string) {
  try {
    const next = await fetchPrComments(scopeId, name);
    if (name !== shown) return;
    prs = next;
    prError = null;
  } catch (failure) {
    if (name === shown) prError = failure instanceof Error ? failure.message : String(failure);
  }
}

$effect(() => {
  const name = change;
  const id = scopeId;
  shown = name;
  reviews = null;
  prs = null;
  prError = null;
  open = null;
  void loadReviews(name);
  void loadPrs(name);
  const timer = setInterval(() => { if (!document.hidden) void loadReviews(name); }, POLL_MS);
  const prTimer = setInterval(() => { if (!document.hidden) void loadPrs(name); }, PR_POLL_MS);
  const stop = onOpenSpecChanged(id, (changed) => { if (!changed || changed === name) void loadReviews(name); }, 400);
  return () => {
    if (shown === name) shown = null;
    clearInterval(timer);
    clearInterval(prTimer);
    stop();
  };
});

async function openReview(review: ChangeReviewDoc) {
  const name = change;
  doc = { title: review.name, subtitle: name, text: '', loading: true, error: null };
  try {
    const result = await fetchReview(scopeId, name, review.name);
    if (doc?.title === review.name) doc = { ...doc, text: result.text, loading: false };
  } catch (failure) {
    if (doc?.title === review.name) doc = { ...doc, loading: false, error: failure instanceof Error ? failure.message : String(failure) };
  }
}

async function triage(entry: ChangePrCommentsEntry) {
  if (busy) return;
  busy = entry.name;
  try {
    const session = await triagePrComments(scopeId, change, entry.name);
    store.upsertSession(session);
    await store.openSession(scopeId, session.id);
  } catch (failure) {
    store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    busy = null;
  }
}

const reviewTip = (review: ChangeReviewDoc) => review.stale
  ? `Out of date: ${review.sources.join(', ') || 'the code'} changed after this review (${new Date(review.changedAt ?? review.at).toLocaleString()}). Run Code review again.`
  : `Written ${new Date(review.at).toLocaleString()} by Code review`;
const where = (item: { path: string | null; line: number | null; kind: string }) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'conversation');
const withComments = $derived(prs?.prs ?? []);
</script>

{#if reviews && reviews.reviews.length}
  <section class="os-reviews" aria-label="Code reviews">
    <div class="os-env-head">
      <span class="os-step-label">Code reviews</span>
      <span class="grow"></span>
      <span class="ws-faint small" title={reviews.folder}>{reviews.reviews.length} file{reviews.reviews.length === 1 ? '' : 's'}</span>
    </div>
    <ul class="os-env-list">
      {#each reviews.reviews as review (review.name)}
        <li>
          <button type="button" class="os-review-doc" class:stale={review.stale} title={reviewTip(review)} onclick={() => void openReview(review)}>
            <Icon name="file-text" size={11} />
            <span class="os-env-name">{review.repo}</span>
            <span class={`os-check-mark ${review.stale ? 'stale' : 'fresh'}`} aria-label={review.stale ? 'out of date' : 'up to date'}>{review.stale ? '↻' : '✓'}</span>
            <span class={`os-check-state ${review.stale ? 'stale' : 'fresh'}`}>{review.stale ? 'out of date' : fmtClock(review.at)}</span>
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if withComments.length}
  <section class="os-prc" aria-label="PR comments">
    <div class="os-env-head">
      <span class="os-step-label">PR comments</span>
      <span class="grow"></span>
      <button type="button" class="ws-btn-tiny ws-btn-icon" title="Read the comments from GitHub again" aria-label="Reload the PR comments" onclick={() => void loadPrs(change)}>
        <Icon name="rotate-cw" size={11} />
      </button>
    </div>
    {#each withComments as entry (entry.name)}
      {@const items = entry.comments?.items.filter((item) => !item.handledBy) ?? []}
      <div class="os-prc-pr">
        <div class="os-prc-row">
          {#if entry.pr}<PrChip pr={entry.pr} label={entry.store ? 'This folder' : (entry.repo ?? entry.name)} />{/if}
          <span class="os-env-name">{entry.store ? 'this folder' : (entry.repo ?? entry.name)}</span>
          {#if entry.comments}
            <button type="button" class="os-prc-count" aria-expanded={open === entry.name} onclick={() => (open = open === entry.name ? null : entry.name)}
              title="Show the comments not handled on GitHub yet">
              {entry.open} open
            </button>
          {/if}
          <span class="grow"></span>
          {#if entry.comments && entry.open > 0}
            <button type="button" class="ws-btn-tiny" disabled={!!busy} aria-label={`Triage the comments of ${entry.store ? 'this folder' : (entry.repo ?? entry.name)}`}
              title="Start a read-only session that triages the open comments with the pr-comment-triage skill" onclick={() => void triage(entry)}>
              {#if busy === entry.name}<Spinner size={10} />{:else}<Icon name="message-square" size={11} />{/if}Triage
            </button>
          {/if}
        </div>
        {#if entry.error}<div class="ws-faint small">{entry.error}</div>{/if}
        {#if open === entry.name && entry.comments}
          <ul class="os-prc-list">
            {#each items as item (item.id)}
              <li class="os-prc-item">
                <span class="os-prc-where">#{item.n} · {where(item)}{item.outdated ? ' · outdated' : ''} · {item.author}</span>
                <span class="os-prc-body">{item.body.length > 240 ? `${item.body.slice(0, 240)}…` : item.body}</span>
              </li>
            {:else}
              <li class="ws-faint small">Every comment is handled on GitHub.</li>
            {/each}
          </ul>
        {/if}
      </div>
    {/each}
  </section>
{:else if prError}
  <div class="ws-faint small" title={prError}>PR comments: {prError}</div>
{/if}

{#if doc}
  <TextOverlay title={doc.title} subtitle={doc.subtitle} text={doc.text} loading={doc.loading} error={doc.error} onClose={() => (doc = null)} />
{/if}
