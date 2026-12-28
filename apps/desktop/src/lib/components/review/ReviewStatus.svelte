<script lang="ts">
/** One line under the header, only when something is going on: a review running, new commits, a save that failed. */
import { fmtDuration } from '../../format';
import { desk } from '../../review/desk.svelte';
import Button from '../../ui/Button.svelte';
import Icon from '../Icon.svelte';
import Spinner from '../Spinner.svelte';

let now = $state(Date.now());
const run = $derived(desk.activeRun);
/** The review that was refused because its Jira acceptance criteria could not be read (ADR-0065). */
const held = $derived(desk.review ? desk.missing[desk.review.id] ?? null : null);
const broken = $derived(!run && desk.review?.runs[0] && ['error', 'interrupted'].includes(desk.review.runs[0].state) ? desk.review.runs[0] : null);
const working = $derived(run?.slots?.filter((slot) => slot.state === 'running').map((slot) => slot.label.toLowerCase()).join(' and ') ?? '');
const news = $derived(!run && !!desk.freshness?.moved);

$effect(() => {
  if (!run) return;
  now = Date.now();
  const timer = setInterval(() => { now = Date.now(); }, 1000);
  return () => clearInterval(timer);
});
</script>

{#if held}
  <div class="rv-strip bad" role="alert">
    <Icon name="triangle-alert" size={13} /><span class="rv-wrap">{held.message}</span>
    <span class="grow"></span>
    <Button size="sm" quiet action="refresh" busy={!!desk.busy.start} onclick={() => void desk.decideCriteria(desk.review!.id, false)}>Try again</Button>
    <Button size="sm" quiet busy={!!desk.busy.start} onclick={() => void desk.decideCriteria(desk.review!.id, true)}>Review anyway</Button>
    <Button size="sm" quiet action="close" onclick={() => desk.dismissMissing(desk.review!.id)}>Dismiss</Button>
  </div>
{/if}
{#if run}
  <div class="rv-strip live" role="status">
    <Spinner size={12} /><span class="rv-cut">{run.focus?.length ? 'AI is checking what changed' : 'AI is reviewing this pull request'}{run.kind === 'complex' && working ? ` (${working})` : ''}. You can read on meanwhile.</span>
    <span class="rv-quiet">{fmtDuration(Math.max(0, now - new Date(run.createdAt).getTime()))}</span>
    <span class="grow"></span>
    <Button size="sm" quiet icon="messages" onclick={() => { desk.chatId = null; desk.showTab('chat'); }}>Watch</Button>
    <Button size="sm" quiet action="stop" busy={!!desk.busy[`run:${run.id}`]} onclick={() => void desk.runAction(run, 'stop')}>Stop</Button>
  </div>
{:else if broken}
  <div class="rv-strip bad" role="alert">
    <Icon name="triangle-alert" size={13} /><span class="rv-cut" data-tip={broken.error ?? undefined}>{broken.state === 'error' ? `The AI review failed${broken.error ? `: ${broken.error}` : '.'}` : 'The AI review was cut off when the app closed.'}</span>
    <span class="grow"></span>
    {#if broken.state === 'interrupted'}<Button size="sm" quiet busy={!!desk.busy[`run:${broken.id}`]} onclick={() => void desk.runAction(broken, 'resume')}>Resume</Button>{/if}
    <Button size="sm" quiet onclick={() => void desk.runAction(broken, 'discard')}>Discard</Button>
  </div>
{:else if news}
  <div class="rv-strip" role="status">
    <Icon name="git-commit" size={13} /><span class="rv-cut">New commits since the AI review{desk.affected.count ? `: they touch ${desk.affected.count} finding${desk.affected.count === 1 ? '' : 's'} or comment${desk.affected.count === 1 ? '' : 's'}` : ''}.</span>
    <span class="grow"></span>
    {#if desk.affected.count}<Button size="sm" quiet icon="scan-search" busy={!!desk.busy.start} title="One reviewer looks again at only those" onclick={() => void desk.start('affected', desk.run?.configuration ?? {})}>Re-check {desk.affected.count}</Button>{/if}
  </div>
{/if}
{#if desk.sync.state === 'failed' || desk.sync.state === 'moved'}
  <div class="rv-strip bad" role="alert">
    <Icon name="triangle-alert" size={13} />
    <span class="rv-cut" data-tip={desk.sync.error}>{desk.sync.state === 'moved' ? 'New commits arrived, so your comments are only saved here: their lines may have moved.' : `Your comments are safe here, but not saved to GitHub: ${desk.sync.error}`}</span>
    <span class="grow"></span>
    <Button size="sm" quiet onclick={() => desk.syncSoon(desk.review!.id, desk.sync.state === 'moved')}>{desk.sync.state === 'moved' ? 'Save anyway' : 'Try again'}</Button>
  </div>
{/if}
