<script lang="ts">
/** The pull request on screen: what it is, its facts in one quiet line, and the two things to do with it. */
import { api } from '../../api';
import { desk } from '../../review/desk.svelte';
import { titleParts } from '../../review/model';
import { reviewJiraLinks } from '../../reviewJira';
import { costLabel, costTitle } from '../../reviewCost';
import { openExternal } from '../../shell';
import { store } from '../../store.svelte';
import Chip from '../../ui/Chip.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Popover from '../../ui/Popover.svelte';
import Icon from '../Icon.svelte';
import FinishReview from './FinishReview.svelte';
import StartReview from './StartReview.svelte';

const OK = new Set(['SUCCESS', 'NEUTRAL', 'SKIPPED']);
const WAITING = new Set(['PENDING', 'IN_PROGRESS', 'QUEUED', 'EXPECTED', 'WAITING', 'REQUESTED']);

const review = $derived(desk.review!);
/** What its AI reviews cost: nothing is shown until one has run and been priced. */
const costText = $derived(costLabel(review.cost));
const pr = $derived(desk.pr);
const failing = $derived(pr?.checks.filter((check) => !OK.has(check.state) && !WAITING.has(check.state)).length ?? 0);
const waiting = $derived(pr?.checks.filter((check) => WAITING.has(check.state)).length ?? 0);
const approved = $derived(pr?.reviewers.filter((item) => item.state === 'APPROVED') ?? []);
const refused = $derived(pr?.reviewers.filter((item) => item.state === 'CHANGES_REQUESTED') ?? []);
const names = (list: { login: string }[]) => list.map((item) => desk.person(item.login)).join(', ');
const jira = $derived(reviewJiraLinks({ review: { title: review.title, headRef: review.headRef ?? pr?.head ?? null }, jiraBase: store.app?.settings.jiraBaseUrl ?? null }));
const state = $derived(!pr ? null : pr.state === 'MERGED' ? { icon: 'git-merge' as const, text: 'Merged' } : pr.state !== 'OPEN' ? { icon: 'git-pull-request-closed' as const, text: 'Closed' }
  : pr.draft ? { icon: 'git-pull-request-draft' as const, text: 'Draft' } : null);
let reloading = $derived(!!desk.busy.reload);
const reload = () => desk.act('reload', () => Promise.all([desk.loadDiff(), desk.loadThreads(), desk.poll()]));
const openCode = () => desk.act('open-code', () => api.post(`/api/reviews/${review.id}/open`, { target: 'vscode' }));
</script>

<header class="rv-head">
  <div class="rv-head-text">
    <h2 class="rv-title" data-tip={review.title}><Icon name={state?.icon ?? 'git-pull-request'} size={15} /><span class="rv-cut">{#each titleParts(review.title) as part, index (index)}{#if part.code}<code>{part.text}</code>{:else}{part.text}{/if}{/each}</span></h2>
    <div class="rv-facts" role="group" aria-label="Pull request facts">
      <button type="button" class="rv-fact link" data-tip="Open the pull request on GitHub" onclick={() => openExternal(review.url)}>{review.repo} #{review.number}</button>
      {#if state}<Chip quiet>{state.text}</Chip>{/if}
      {#if pr}
        <span class="rv-fact">{desk.person(pr.author)}</span>
        <span class="rv-fact rv-cut rv-branch" data-tip={`${pr.head} into ${pr.base}`}>{pr.head} → {pr.base}</span>
        {#if pr.checks.length}
          <Popover label="Checks" class="rv-pop">
            {#snippet trigger({ open, toggle })}
              <button type="button" class="rv-fact link" class:bad={failing > 0} aria-expanded={open} onclick={toggle}>
                <Icon name={failing ? 'circle-x' : waiting ? 'circle-dashed' : 'circle-check'} size={12} />{failing ? `${failing} failing` : waiting ? `${waiting} running` : 'Checks passed'}
              </button>
            {/snippet}
            <div class="rv-checks">
              {#each pr.checks as check, index (index)}
                <div class="rv-check" class:bad={!OK.has(check.state) && !WAITING.has(check.state)}><Icon name={OK.has(check.state) ? 'circle-check' : WAITING.has(check.state) ? 'circle-dashed' : 'circle-x'} size={12} /><span class="rv-cut">{check.name}</span>
                  {#if check.url}<IconButton bare size="sm" icon="external-link" label={`Open the ${check.name} check`} onclick={() => openExternal(check.url!)} />{/if}</div>
              {/each}
            </div>
          </Popover>
        {/if}
        {#if approved.length}<span class="rv-fact good" data-tip={`Approved by ${names(approved)}`}><Icon name="check" size={12} />{approved.length} approved</span>{/if}
        {#if refused.length}<span class="rv-fact bad" data-tip={`Changes requested by ${names(refused)}`}><Icon name="circle-alert" size={12} />{refused.length} requested changes</span>{/if}
      {:else if desk.pollError}<span class="rv-fact bad" data-tip={desk.pollError}>Could not read its state from GitHub</span>{/if}
      <span class="rv-head-tools">
        {#if costText}<span class="rv-fact rv-cost" data-tip={costTitle(review.cost, 'Spent on AI reviews of this pull request')}>{costText}</span>{/if}
        {#each jira as link (link.key)}<IconButton bare size="sm" icon="jira" label={link.label} onclick={() => void openExternal(link.url)} />{/each}
        <IconButton bare size="sm" action="open-vscode" label="Open the pull request in VS Code, in a separate copy" disabled={!!desk.busy['open-code']} onclick={openCode} />
        <IconButton bare size="sm" action="refresh" label="Reload from GitHub" busy={reloading} onclick={() => void reload()} />
      </span>
    </div>
  </div>
  <div class="rv-head-actions">
    <StartReview />
    <FinishReview />
  </div>
</header>
