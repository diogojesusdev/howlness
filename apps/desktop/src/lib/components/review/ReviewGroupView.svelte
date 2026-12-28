<script lang="ts">
/**
 * Review all with AI, for one Jira item (ADR-0065): which pull requests were reviewed, whether each acceptance criterion is
 * covered, what only shows when they are read together, and one verdict. It replaces the pull request on screen until a
 * pull request is opened; nothing here is ever posted to GitHub: a finding is posted from its own pull request.
 */
import type { ReviewCoverageStatus } from '@howlness/protocol';
import { jiraUrl } from '../../chips';
import { desk } from '../../review/desk.svelte';
import { groupStatus, plainTitle, VERDICTS } from '../../review/model';
import { costLabel, costTitle, sumCosts } from '../../reviewCost';
import { openExternal } from '../../shell';
import { store } from '../../store.svelte';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import Spinner from '../Spinner.svelte';

const MEMBER_STATE = { waiting: 'Waiting', reused: 'Kept', running: 'Reviewing…', done: 'Reviewed', error: 'Failed', stopped: 'Stopped' } as const;
const SOURCE = { new: 'New review', reused: 'Review of the same commit, kept', adopted: 'Review you started' } as const;
const COVERAGE: Record<ReviewCoverageStatus, { label: string; tone: 'ok' | 'warn' | 'err' | '' }> = {
  covered: { label: 'Covered', tone: 'ok' },
  partly: { label: 'Partly', tone: 'warn' },
  'not-covered': { label: 'Not covered', tone: 'err' },
  'cannot-tell': { label: 'Cannot tell', tone: '' },
};

const group = $derived(desk.groupKey ? desk.groupFor(desk.groupKey) : null);
const key = $derived(desk.groupKey ?? '');
const status = $derived(group ? groupStatus(group) : null);
const verdict = $derived(VERDICTS[group?.synthesis?.verdict ?? '']);
const jiraBase = $derived(store.app?.settings.jiraBaseUrl ?? null);
const members = $derived((group?.members ?? []).map((member) => ({ member, review: store.reviews.find((item) => item.id === member.reviewId) ?? null })));
const spent = $derived(group ? sumCosts([group.cost, ...members.map((item) => item.review?.cost)]) : null);
const active = $derived(!!group && ['reviewing', 'synthesizing'].includes(group.state));
const missing = $derived(group?.criteria.status === 'missing');
const skipped = $derived(group?.criteria.status === 'skipped');
const problems = $derived(group?.criteria.problems.map((item) => `${item.key}: ${item.reason}`).join(' ') ?? '');
const busy = $derived(group ? !!desk.busy[`group:${group.id}`] || !!desk.busy[`group:${key}`] : false);

const again = (withoutCriteria: boolean) => group && void desk.reviewAll(key, group.configuration ?? {}, { kind: group.kind, ...(withoutCriteria ? { withoutCriteria: true } : { refreshCriteria: true }) });
/** A finding of the comparison sits on its primary pull request: this opens it. */
const goTo = (id: string | null) => id && desk.open(id);
</script>

<div class="rv-main rv-gv">
  <header class="rv-head">
    <div class="rv-head-text">
      <h2 class="rv-title"><Icon name="jira" size={15} /><span class="rv-cut">{key}: its pull requests together</span></h2>
      <div class="rv-facts" role="group" aria-label="Comparison facts">
        {#if jiraUrl(key, { jiraBase })}<button type="button" class="rv-fact link" data-tip={`Open ${key} on Jira in your browser`} onclick={() => { const url = jiraUrl(key, { jiraBase }); if (url) void openExternal(url); }}>{key}</button>{/if}
        {#if status}<span class={`rv-fact rv-state ${status.tone}`}>{#if status.tone === 'live'}<Spinner size={10} />{/if}{status.text}</span>{/if}
        {#if spent}<span class="rv-fact" data-tip={costTitle(spent, 'Spent on this comparison and the reviews it uses')}>{costLabel(spent)}</span>{/if}
      </div>
    </div>
    {#if group}
      <div class="rv-head-actions">
        {#if active}<Button action="stop" busy={busy} onclick={() => void desk.groupAction(group, 'stop')}>Stop</Button>{/if}
        {#if group.state === 'interrupted'}<Button busy={busy} onclick={() => void desk.groupAction(group, 'resume')}>Resume</Button>{/if}
        {#if !active}<IconButton bare size="sm" action="delete" label="Delete this comparison" busy={busy} onclick={() => { void desk.groupAction(group, 'remove'); desk.groupKey = null; }} />{/if}
      </div>
    {/if}
  </header>

  {#if group && missing}
    <div class="rv-strip bad" role="alert">
      <Icon name="triangle-alert" size={13} /><span class="rv-wrap">The Jira acceptance criteria could not be read, so nothing was started. {problems}</span>
      <span class="grow"></span>
      <Button size="sm" quiet action="refresh" {busy} onclick={() => again(false)}>Try again</Button>
      <Button size="sm" quiet {busy} onclick={() => again(true)}>Review anyway</Button>
    </div>
  {:else if group && skipped}
    <div class="rv-strip" role="status">
      <Icon name="triangle-alert" size={13} /><span class="rv-wrap">Reviewed without the Jira acceptance criteria, which could not be read. {problems}</span>
    </div>
  {/if}

  <div class="rv-gv-body">
    {#if !group}
      <p class="rv-note">No comparison for {key} yet. Use Review all with AI on its band in the list.</p>
    {:else}
      {#if group.synthesis}
        <section class="rv-gv-sec" aria-label="Verdict">
          <h3 class="rv-label">Verdict</h3>
          <div class="rv-verdict">{#if verdict}<span class={verdict.tone}>{verdict.label}</span>{:else}<span class="rv-quiet">No verdict</span>{/if}</div>
          {#if group.synthesis.summary}<div class="rv-summary"><Markdown text={group.synthesis.summary} github /></div>{/if}
        </section>
      {:else if group.error}<p class="rv-note err" role="alert">{group.error}</p>{/if}

      <section class="rv-gv-sec" aria-label="Pull requests">
        <h3 class="rv-label">Pull requests</h3>
        {#each members as { member, review } (member.reviewId)}
          <button type="button" class="rv-gv-row" disabled={!review} onclick={() => desk.open(member.reviewId)}>
            <span class="rv-cut rv-gv-title">{review ? plainTitle(review.title) : 'Removed from the list'}</span>
            <span class="rv-quiet rv-cut" data-tip={member.error ?? (member.source ? SOURCE[member.source] : undefined)}>{[review ? `${review.repo.split('/').pop()} #${review.number}` : '', member.source === 'reused' ? 'kept' : member.source === 'adopted' ? 'yours' : '', review ? costLabel(review.cost) : ''].filter(Boolean).join(' · ')}</span>
            <span class={`rv-state ${member.state === 'error' ? 'err' : member.state === 'running' ? 'live' : member.state === 'waiting' || member.state === 'stopped' ? 'warn' : 'ok'}`}>{#if member.state === 'running'}<Spinner size={10} />{/if}{MEMBER_STATE[member.state]}</span>
          </button>
        {/each}
      </section>

      {#if group.synthesis?.coverage.length}
        <section class="rv-gv-sec" aria-label="Acceptance criteria">
          <h3 class="rv-label">Acceptance criteria</h3>
          {#each group.synthesis.coverage as item (item.id)}
            {@const look = COVERAGE[item.status]}
            <div class="rv-gv-ac">
              <span class={`rv-state ${look.tone}`}>{look.label}</span>
              <div class="rv-gv-text">
                <span>{item.criterion}</span>
                <span class="rv-quiet">{[item.prs.length ? item.prs.join(', ') : 'No pull request', item.evidence].filter(Boolean).join(' — ')}</span>
              </div>
            </div>
          {/each}
        </section>
      {/if}

      {#if group.synthesis?.findings.length}
        <section class="rv-gv-sec" aria-label="Across the pull requests">
          <h3 class="rv-label">Across the pull requests</h3>
          {#each group.synthesis.findings as finding (finding.id)}
            <div class={`rv-gv-find sev-${finding.severity}`}>
              <span class="rv-sev">{finding.severity}</span>
              <div class="rv-gv-text">
                <strong>{finding.title}</strong>
                <Markdown text={finding.problem} github />
                {#if finding.fix}<Markdown text={finding.fix} github />{/if}
                <span class="rv-quiet">{finding.prs.join(', ')}</span>
              </div>
              {#if finding.reviewId}<Button size="sm" quiet icon="git-pull-request" onclick={() => goTo(finding.reviewId)}>Open pull request</Button>{/if}
            </div>
          {/each}
        </section>
      {/if}
      <p class="rv-note">Nothing here is sent to GitHub. Open a pull request to post what you want to say.</p>
    {/if}
  </div>
</div>
