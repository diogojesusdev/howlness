<script lang="ts">
/** The findings as a list to work through: the ones to decide first, the decided ones below. A click shows it in the code. */
import type { Finding, ReviewRun } from '@howlness/protocol';
import { fmtTime } from '../../format';
import { desk } from '../../review/desk.svelte';
import { findingTitle } from '../../review/model';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Select from '../../ui/Select.svelte';
import Icon from '../Icon.svelte';
import Spinner from '../Spinner.svelte';

const run = $derived(desk.run);
const done = $derived(desk.findings.filter((finding) => desk.standings.get(finding.id) !== 'open'));
const runs = $derived(desk.review?.runs ?? []);
const adding = $derived(desk.openFindings.some((finding) => desk.busy[`f:${finding.id}`]));
const WORDS: Record<string, string> = { added: 'In your review', posted: 'Posted', dismissed: 'Dismissed' };

function runLabel(item: ReviewRun): string {
  const kind = item.focus?.length ? 'Re-check' : item.kind === 'complex' ? 'Deep review' : 'Review';
  const how = item.state === 'done' ? `${item.findings?.length ?? 0} finding${item.findings?.length === 1 ? '' : 's'}` : item.state === 'error' ? 'failed' : item.state;
  return `${kind} · ${fmtTime(item.createdAt)} · ${how}`;
}
</script>

{#snippet row(finding: Finding)}
  {@const standing = desk.standings.get(finding.id) ?? 'open'}
  <button type="button" class={`rv-find sev-${finding.severity} is-${standing}`} class:on={desk.current === `f:${finding.id}`} data-finding-row={finding.id} onclick={() => desk.goToFinding(finding)}>
    {#if standing === 'open'}<span class="rv-sev">{finding.severity}</span>{:else}<Icon name={standing === 'dismissed' ? 'circle-slash' : 'circle-check'} size={13} />{/if}
    <span class="rv-find-text"><span class="rv-find-title">{findingTitle(finding)}</span>
      <span class="rv-quiet rv-cut">{standing === 'open' ? '' : `${WORDS[standing]} · `}{finding.file.split('/').pop()}{finding.line ? `:${finding.line}` : ''}</span></span>
  </button>
{/snippet}

<div class="rv-list">
  {#if runs.length > 1}
    <div class="rv-run">
      <Select options={runs.map((item) => ({ value: item.id, label: runLabel(item) }))} value={run?.id ?? ''} ariaLabel="AI review" onchange={(id) => { desk.local.runId = id; desk.current = null; }} />
      {#if run && run.state !== 'running' && run.state !== 'queued'}<IconButton bare size="sm" action="delete" label="Delete this AI review and its findings" busy={!!desk.busy[`run:${run.id}`]} onclick={() => void desk.runAction(run, 'discard')} />{/if}
    </div>
  {/if}
  {#if !run}
    <div class="rv-blank"><p>No AI review yet. It reads the change and lists what it would raise. Nothing goes to GitHub until you decide.</p></div>
  {:else if run.state === 'running' || run.state === 'queued'}
    <div class="rv-blank"><Spinner size={16} /><p>The AI is reading the change. Its findings show here and in the code.</p></div>
  {:else if run.state !== 'done'}
    <div class="rv-blank"><p>This AI review did not finish.</p></div>
  {:else if !desk.findings.length}
    <div class="rv-blank"><p>The AI found nothing to raise{run.resolved?.length ? `: ${run.resolved.length} earlier point${run.resolved.length === 1 ? ' is' : 's are'} resolved` : ''}.</p></div>
  {:else}
    {#if desk.openFindings.length}
      <h3 class="rv-label"><span>{desk.openFindings.length} to check</span><span class="grow"></span>
        {#if desk.openFindings.length > 1}<Button size="sm" quiet busy={adding} title="Puts every finding below in your review as it reads. Nobody sees it until you submit." onclick={() => void desk.addFindings(desk.openFindings)}>Add all to review</Button>{/if}</h3>
      {#each desk.openFindings as finding (finding.id)}{@render row(finding)}{/each}
    {:else}<p class="rv-note rv-alldone"><Icon name="circle-check" size={13} />All findings checked. Finish your review when you are ready.</p>{/if}
    {#if done.length}
      <h3 class="rv-label"><span>Checked</span></h3>
      {#each done as finding (finding.id)}{@render row(finding)}{/each}
    {/if}
  {/if}
</div>
