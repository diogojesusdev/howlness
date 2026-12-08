<script lang="ts">
import type { DiffFile, Finding, Review } from '@howlness/protocol';
import { api } from '../api';
import { fmtTime } from '../format';
import { readSize, writeSize } from '../layout';
import { openExternal } from '../shell';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Markdown from './Markdown.svelte';
import ResizeHandle from './ResizeHandle.svelte';
import SearchSelect from './SearchSelect.svelte';
import Spinner from './Spinner.svelte';

let selectedId = $state<string | null>(null);
let adding = $state(false);
let splitWidth = $state(readSize('reviews', 300, 220, 520));
let passUrl = $state('');
let passScope = $state<string>('');
let busy = $state<string | null>(null);
let files = $state<DiffFile[]>([]);
let openFile = $state<string | null>(null);
let submitBody = $state('');
let submitEvent = $state<'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES'>('COMMENT');
/** The finding whose line comment is being drafted. */
let drafting = $state<string | null>(null);
/** The draft being removed. */
let removingDraft = $state<string | null>(null);

const reviews = $derived(store.reviews);
const selected = $derived(reviews.find((review) => review.id === selectedId) ?? reviews[0] ?? null);
const scope = $derived(store.app?.scopes.find((item) => item.id === selected?.scopeId) ?? null);
const scopeOptions = $derived((store.app?.scopes ?? []).map((item) => ({
  value: item.id,
  label: item.label,
  hint: item.kind,
  keywords: `${item.kind} ${item.host ?? ''} ${item.repo ?? ''} ${item.path}`,
})));
const latestRun = $derived(selected?.runs[0] ?? null);
const findings = $derived(latestRun?.findings ?? []);

$effect(() => {
  void store.loadReviews();
});

$effect(() => {
  const review = selected;
  if (!review) return;
  selectedId = review.id;
  if (!passScope) passScope = review.scopeId;
  void loadReview(review.id);
});

async function loadReview(id: string) {
  files = [];
  openFile = null;
  busy = 'load';
  try {
    const [diff, drafts] = await Promise.all([
      api.get<{ files: DiffFile[] }>(`/api/reviews/${id}/diff`).catch(() => ({ files: [] })),
      store.loadReviewDrafts(id),
    ]);
    files = diff.files;
    if (files[0]) openFile = files[0].path;
    void drafts;
  } finally {
    busy = null;
  }
}

async function addReview() {
  if (!passUrl.trim() || !passScope) return;
  busy = 'add';
  try {
    const review = await store.addReview({ scopeId: passScope, url: passUrl.trim() } as never);
    passUrl = '';
    adding = false;
    selectedId = review.id;
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function start(kind: 'single' | 'complex') {
  if (!selected) return;
  busy = 'start';
  try {
    await store.startReview(selected.id, kind);
    store.toast('info', `Review started (${kind}). Its sessions appear in the Harness sidebar under the scope.`);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

async function draft(finding: Finding) {
  if (!selected) return;
  const body = `${finding.problem}${finding.fix ? `\n\nSuggestion: ${finding.fix}` : ''}`;
  drafting = finding.id;
  try {
    await store.addDraft(selected.id, { path: finding.file, line: finding.line ?? 1, body, findingId: finding.id });
    store.toast('info', 'Comment drafted');
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    drafting = null;
  }
}

async function removeDraft(id: string) {
  if (!selected) return;
  removingDraft = id;
  try {
    await store.removeDraft(selected.id, id);
  } finally {
    removingDraft = null;
  }
}

async function submit() {
  if (!selected) return;
  if (!window.confirm(`Submit ${store.drafts.length} line comment(s) as one ${submitEvent} review?`)) return;
  busy = 'submit';
  try {
    await store.submitReview(selected.id, submitEvent, submitBody);
    submitBody = '';
    store.toast('info', 'Review posted to GitHub');
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    busy = null;
  }
}

function sevClass(severity: string) {
  return severity;
}
</script>

<div class="hl-view" style={`grid-template-columns:clamp(220px, ${splitWidth}px, 45%) 1px minmax(0,1fr)`}>
  <aside class="hl-split-rail" style="overflow:auto">
    <div class="hl-row" style="justify-content:space-between">
      <h2 style="font-size:14px">PR Reviews</h2>
      <button type="button" class="ws-btn-new" class:on={adding} aria-pressed={adding}
        onclick={() => { adding = !adding; if (!passScope) passScope = store.scopeId ?? store.app?.scopes[0]?.id ?? ''; }}>
        <Icon name={adding ? 'x' : 'plus'} size={13} />{adding ? 'Close' : 'Add'}
      </button>
    </div>

    {#if adding}
      <form class="ws-group" onsubmit={(event) => { event.preventDefault(); void addReview(); }} style="padding:9px">
        <div class="hl-field"><span>Scope</span>
          <SearchSelect options={scopeOptions} value={passScope} placeholder="Choose a scope"
            searchPlaceholder="Filter scopes…" ariaLabel="Scope" onchange={(next) => (passScope = next)} />
        </div>
        <label class="hl-field"><span>Pull request link</span>
          <input bind:value={passUrl} placeholder="https://host/owner/name/pull/12" spellcheck="false" />
        </label>
        <div class="hl-row">
          <button type="submit" class="ws-btn-send" class:is-busy={busy === 'add'} disabled={busy === 'add' || !passUrl.trim()}>
            {#if busy === 'add'}<Spinner size={13} />{:else}<Icon name="plus" size={14} />{/if}
            {busy === 'add' ? 'Adding…' : 'Add'}
          </button>
          <button type="button" class="ws-btn-small" onclick={() => (adding = false)}>
            <Icon name="x" size={13} />Cancel
          </button>
        </div>
      </form>
    {/if}

    {#each reviews as review (review.id)}
      {@const run = review.runs[0]}
      {@const loadingThis = busy === 'load' && review.id === selected?.id}
      <button type="button" class="hl-git-card" class:on={review.id === selected?.id} onclick={() => (selectedId = review.id)}>
        <span class="hl-git-name">
          {#if loadingThis}<Spinner size={11} />{:else}<Icon name="git-pull-request" size={12} />{/if}
          {review.repo}#{review.number}
        </span>
        <span class="hl-git-path">{review.title}</span>
        <span class="hl-chips">
          {#if run}
            <span class="hl-chip {run.state === 'done' ? 'ok' : run.state === 'error' ? 'err' : 'info'}">
              {#if run.state === 'running'}<Spinner size={10} />{:else if run.state === 'done'}<Icon name="check" size={11} />{:else if run.state === 'error'}<Icon name="x" size={11} />{/if}
              {run.state === 'done' ? (run.verdict ?? run.findings?.length ? `${run.findings?.length ?? 0} findings` : 'reviewed') : run.state}
            </span>
            <span class="hl-chip">{run.kind}</span>
          {:else}
            <span class="hl-chip">not reviewed</span>
          {/if}
        </span>
      </button>
    {/each}
    {#if reviews.length === 0 && !adding}<p class="ws-faint small">No reviews yet. Add a pull request link to review someone's PR.</p>{/if}
  </aside>
  <ResizeHandle class="hl-split-div" value={splitWidth} min={220} max={520} label="Resize the reviews panel"
    onchange={(value) => { splitWidth = value; writeSize('reviews', value); }} />
  <div class="hl-split-main" style="display:grid;grid-template-rows:auto minmax(0,1fr);gap:8px">
    {#if selected}
      <div class="hl-row" style="justify-content:space-between;flex-wrap:wrap">
        <div>
          <h2 style="font-size:14px">{selected.repo}#{selected.number}</h2>
          <button type="button" class="ws-faint small hl-review-link" onclick={() => openExternal(selected!.url)}>
            <Icon name="external-link" size={12} />{selected.title}
          </button>
        </div>
        <div class="hl-row">
          <button type="button" class="ws-btn-small" class:is-busy={busy === 'start'} disabled={busy === 'start'} onclick={() => start('single')} title="One reviewer reads the diff and reports findings">
            {#if busy === 'start'}<Spinner size={11} />{:else}<Icon name="scan-search" size={13} />{/if}
            Review
          </button>
          <button type="button" class="ws-btn-small" class:is-busy={busy === 'start'} disabled={busy === 'start'} onclick={() => start('complex')} title="Two reviewers and a judge: slower, for risky changes">
            {#if busy === 'start'}<Spinner size={11} />{:else}<Icon name="users" size={13} />{/if}
            Complex review
          </button>
          {#if latestRun?.state === 'running'}<span class="hl-chip info"><Spinner size={10} />running…</span>{/if}
          {#if latestRun?.verdict}<span class="hl-chip {latestRun.verdict === 'APPROVE' ? 'ok' : 'warn'}">{latestRun.verdict}</span>{/if}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,340px);gap:10px;min-height:0;overflow:hidden">
        <div class="hl-scroll" style="display:grid;grid-template-rows:auto minmax(0,1fr);gap:6px;min-height:0">
          {#if files.length > 0}
            <div class="hl-chips" style="flex-wrap:wrap">
              {#each files as file (file.path)}
                <button type="button" class="hl-chip {file.path === openFile ? 'info' : ''}" onclick={() => (openFile = file.path)} title={file.path}>
                  <Icon name="file-code" size={11} />{file.path.split('/').pop()} +{file.added} −{file.removed}
                </button>
              {/each}
            </div>
            <div class="hl-scroll" style="min-height:0">
              {#each files.filter((file) => file.path === openFile) as file (file.path)}
                <div class="hl-diff">
                  {#each file.patch.split('\n') as line}
                    <div class="hl-diff-line {line.startsWith('+') && !line.startsWith('+++') ? 'hl-diff-add' : line.startsWith('-') && !line.startsWith('---') ? 'hl-diff-del' : line.startsWith('@@') ? 'hl-diff-hunk' : ''}">{line}</div>
                  {/each}
                </div>
              {/each}
            </div>
          {:else}
            <p class="ws-faint small hl-review-loading">
              {#if busy === 'load'}<Spinner size={11} />Loading the diff…{:else}No diff loaded (gh may not be signed in to this host).{/if}
            </p>
          {/if}
        </div>

        <div class="hl-scroll" style="display:grid;align-content:start;gap:8px;min-height:0">
          <div class="ws-group" style="padding:9px">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="scan-search" size={13} /> Findings</span><span class="ws-count">{findings.length}</span></header>
            {#each findings as finding (finding.id)}
              <div class="hl-review-finding">
                <div class="hl-find-head">
                  <span class="hl-sev {sevClass(finding.severity)}">{finding.severity}</span>
                  <span>{finding.file}{finding.line ? `:${finding.line}` : ''}</span>
                  <span class="grow"></span>
                  <button type="button" class="ws-btn-tiny" class:is-busy={drafting === finding.id} disabled={drafting !== null}
                    title="Draft a comment from this finding" onclick={() => draft(finding)}>
                    {#if drafting === finding.id}<Spinner size={11} />{:else}<Icon name="message-square-plus" size={12} />{/if}
                    Comment
                  </button>
                </div>
                <Markdown text={finding.problem} />
                {#if finding.fix}<div class="ws-faint small">Fix: {finding.fix}</div>{/if}
              </div>
            {/each}
            {#if findings.length === 0}<p class="ws-faint small">No findings yet. Start a review to fill this in.</p>{/if}
          </div>

          <div class="ws-group" style="padding:9px">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="message-square" size={13} /> Draft comments</span><span class="ws-count">{store.drafts.length}</span></header>
            {#each store.drafts as draftComment (draftComment.id)}
              <div class="hl-review-finding">
                <div class="hl-find-head"><span class="hl-chip info">{draftComment.path}:{draftComment.line}</span><span class="grow"></span>
                  <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Remove this draft" title="Remove this draft" disabled={removingDraft === draftComment.id} onclick={() => removeDraft(draftComment.id)}>
                    {#if removingDraft === draftComment.id}<Spinner size={11} />{:else}<Icon name="x" size={12} />{/if}
                  </button>
                </div>
                <div class="ws-faint small">{draftComment.body.slice(0, 220)}</div>
              </div>
            {/each}
            {#if store.drafts.length === 0}<p class="ws-faint small">Draft a comment from a finding. Nothing reaches GitHub until you submit.</p>{/if}
            <label class="hl-field"><span>Summary</span><textarea bind:value={submitBody} placeholder="Optional review summary…"></textarea></label>
            <div class="hl-row">
              <select bind:value={submitEvent}>
                <option value="COMMENT">Comment</option>
                <option value="APPROVE">Approve</option>
                <option value="REQUEST_CHANGES">Request changes</option>
              </select>
              <button type="button" class="ws-btn-send" class:is-busy={busy === 'submit'} disabled={busy === 'submit' || (store.drafts.length === 0 && !submitBody.trim())} onclick={submit}>
                {#if busy === 'submit'}<Spinner size={13} />{:else}<Icon name="send" size={14} />{/if}
                {busy === 'submit' ? 'Submitting…' : 'Submit review'}
              </button>
            </div>
          </div>

          <div class="ws-group" style="padding:9px">
            <header class="ws-group-head"><span class="ws-group-name"><Icon name="activity" size={13} /> Runs</span><span class="ws-count">{selected.runs.length}</span></header>
            {#each selected.runs as run (run.id)}
              <div class="hl-row" style="justify-content:space-between;font:11px var(--mono);color:var(--muted)">
                <span>{fmtTime(run.createdAt)} · {run.kind}</span>
                <span class="hl-chip {run.state === 'done' ? 'ok' : run.state === 'error' ? 'err' : 'info'}">
                  {#if run.state === 'running'}<Spinner size={10} />{/if}{run.state}
                </span>
              </div>
              <div class="hl-row" style="flex-wrap:wrap">
                {#each run.sessionIds as sessionId (sessionId)}
                  <button type="button" class="ws-btn-tiny" onclick={() => { store.tab = 'harness'; store.scopeId = selected!.scopeId; void store.selectSession(sessionId); }}>
                    <Icon name="arrow-up-right" size={12} />Open session
                  </button>
                {/each}
              </div>
            {/each}
            {#if selected.runs.length === 0}<p class="ws-faint small">No run yet.</p>{/if}
          </div>
        </div>
      </div>
    {:else}
      <div class="hl-empty" style="height:auto">
        <div class="hl-empty-card">
          <h2>Review someone's pull request</h2>
          <p>Add a pull request link, then start a single review or a complex one (two reviewers and a judge). Findings, the diff and your drafted comments live here; nothing is posted until you submit.</p>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .hl-review-link { display: inline-flex; align-items: center; gap: 5px; background: none; border: 0; padding: 0; cursor: pointer; }
  .hl-review-link:hover { color: var(--accent); }
  .hl-review-loading { display: inline-flex; align-items: center; gap: 7px; }
</style>
