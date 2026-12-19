<script lang="ts">
  /**
   * A native orchestration run (`run_approach`) in the session history: the pattern, its participants with live state
   * and cost, the result (verifier verdict, council proposals and anonymous votes, or specialist findings ordered by
   * severity) and a Stop button while it runs. Updates arrive as `timeline.item` events; the row is persisted like any
   * other, so reopening the session shows the final state.
   */
  import { fmtDuration, fmtUsdCents } from '../format';
  import { APPROACH_STATES, approachRunTitle, severityTone, verdictTone, type ApproachRunItem } from '../approachRun';
  import type { IconName } from '../icons';
  import { store } from '../store.svelte';
  import Button from '../ui/Button.svelte';
  import Chip from '../ui/Chip.svelte';
  import Icon from './Icon.svelte';
  import Spinner from './Spinner.svelte';

  let { item }: { item: ApproachRunItem } = $props();

  const running = $derived(item.state === 'running');
  const title = $derived(approachRunTitle(item.pattern));
  const result = $derived(item.result);
  let stopping = $state(false);
  let now = $state(Date.now());

  $effect(() => {
    if (!running) {
      stopping = false;
      return;
    }
    now = Date.now();
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  const elapsed = $derived.by(() => {
    const start = Date.parse(item.startedAt || item.at);
    const end = running ? now : Date.parse(item.endedAt ?? item.at);
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? end - start : 0;
  });

  const PERSON: Record<ApproachRunItem['participants'][number]['state'], { icon: IconName; label: string }> = {
    running: { icon: 'circle-dot', label: 'working' },
    done: { icon: 'circle-check', label: 'done' },
    failed: { icon: 'circle-x', label: 'failed' },
    stopped: { icon: 'square', label: 'stopped' },
    interrupted: { icon: 'clock', label: 'interrupted' },
  };
  async function stop(): Promise<void> {
    if (stopping) return;
    stopping = true;
    try {
      await store.stopApproachRun(item.runId);
    } catch (error) {
      stopping = false;
      store.toast('error', error instanceof Error ? error.message : String(error));
    }
  }
</script>

<div class="arc {item.state}" role="group" aria-label={`${title} run, ${APPROACH_STATES[item.state].text}`}>
  <div class="arc-head">
    {#if running}<Spinner size={12} />{:else}<Icon name="workflow" size={13} />{/if}
    <span class="arc-title">{title}</span>
    <Chip variant="tag" tone={APPROACH_STATES[item.state].tone}>{APPROACH_STATES[item.state].text}</Chip>
    {#if elapsed > 0}<span class="arc-elapsed" class:live={running} data-tip={running ? 'Working for' : 'Took'}>{fmtDuration(elapsed)}</span>{/if}
    <span class="arc-grow"></span>
    {#if running}
      <Button size="sm" icon="square" title="Stop this approach run and its sub-agents" busy={stopping} onclick={() => void stop()}>Stop</Button>
    {/if}
  </div>
  {#if item.reason}<p class="arc-reason">{item.reason}</p>{/if}
  {#if item.participants.length === 0 && running}
    <p class="arc-note">Starting…</p>
  {:else if item.participants.length > 0}
    <ul class="arc-people">
      {#each item.participants as person (person.id)}
        <li class="arc-person {person.state}">
          {#if person.state === 'running'}<Spinner size={10} />{:else}<Icon name={PERSON[person.state].icon} size={11} />{/if}
          <span class="arc-person-label">{person.label}</span>
          {#if person.detail}<span class="arc-person-detail">{person.detail}</span>{/if}
          {#if person.model}<span class="arc-person-model" data-tip={person.model}>{person.model}</span>{/if}
          <span class="arc-grow"></span>
          {#if person.state === 'running'}<span class="arc-person-state">working…</span>
          {:else if person.summary}<span class="arc-person-summary">{person.summary}</span>
          {:else}<span class="arc-person-state">{PERSON[person.state].label}</span>{/if}
          {#if person.costUsd != null && person.costUsd > 0}<span class="arc-person-cost">{fmtUsdCents(person.costUsd)}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if result?.pattern === 'builder-verifier'}
    <div class="arc-result">
      <div class="arc-line">
        <Chip variant="tag" tone={verdictTone(result.verdict)}>{result.verdict ?? 'UNKNOWN'}</Chip>
        <span class="arc-k">verifier verdict</span>
      </div>
      {#if result.builderSummary}<p class="arc-text"><span class="arc-k">Builder reported</span> {result.builderSummary}</p>{/if}
      {#if result.verifierReport}
        <details class="arc-details">
          <summary>Verifier report</summary>
          <p class="arc-report">{result.verifierReport}</p>
        </details>
      {/if}
    </div>
  {:else if result?.pattern === 'council-of-models'}
    <div class="arc-result">
      {#if result.recommendation}<p class="arc-text"><span class="arc-k">Recommendation</span> {result.recommendation}</p>{/if}
      {#if result.tally?.length}<p class="arc-text"><span class="arc-k">Anonymous votes</span> {result.tally.map((entry) => `${entry.label} ${entry.votes}`).join(' · ')}</p>{/if}
      {#each result.proposals ?? [] as proposal (proposal.label)}
        <div class="arc-proposal">
          <div class="arc-proposal-head">
            <span class="arc-label">{proposal.label}</span>
            <span class="arc-person-model" data-tip={proposal.model}>{proposal.model}</span>
            <span class="arc-proposal-summary">{proposal.summary}</span>
          </div>
          <details class="arc-details">
            <summary>Read proposal {proposal.label}</summary>
            <p class="arc-report">{proposal.text}</p>
          </details>
        </div>
      {/each}
      {#if result.votes?.length}
        <details class="arc-details">
          <summary>Votes ({result.votes.filter((vote) => vote.ok).length} valid of {result.votes.length})</summary>
          <ul class="arc-votes">
            {#each result.votes as vote, index (index)}
              <li>
                <span class="arc-person-model" data-tip={vote.voterModel}>{vote.voterModel}</span>
                {vote.ok ? `votes ${vote.winner}${vote.reason ? ` — ${vote.reason}` : ''}` : 'no valid vote'}
              </li>
            {/each}
          </ul>
        </details>
      {/if}
    </div>
  {:else if result?.pattern === 'specialist-reviewers'}
    <div class="arc-result">
      {#if result.findings?.length}
        <ul class="arc-findings">
          {#each result.findings as finding, index (index)}
            <li class="arc-finding">
              <Chip variant="tag" tone={severityTone(finding.severity)}>{finding.severity}</Chip>
              <span class="arc-aspect">{finding.aspect}</span>
              {#if finding.location}<span class="arc-location">{finding.location}</span>{/if}
              <span class="arc-problem">{finding.problem}</span>
              {#if finding.fix}<span class="arc-fix">Fix: {finding.fix}</span>{/if}
            </li>
          {/each}
        </ul>
      {:else if item.state === 'done'}
        <p class="arc-note">No findings.</p>
      {/if}
    </div>
  {/if}

  {#if item.state === 'stopped' || item.state === 'interrupted'}
    <p class="arc-note">{item.error ?? 'Stopped early; any results above are partial.'}</p>
  {:else if item.state === 'failed' && item.error}
    <p class="arc-error">{item.error}</p>
  {/if}
  {#if item.costUsd != null}
    <p class="arc-spend"><span class="arc-k">Spend</span> {fmtUsdCents(item.costUsd)}</p>
  {/if}
</div>

<style>
  .arc {
    display: grid; gap: 4px; min-width: 0; width: 100%; box-sizing: border-box;
    padding: 6px 9px 7px; border: 1px solid var(--border); border-left: 3px solid var(--info);
    background: color-mix(in srgb, var(--info) 4%, transparent); font-size: .92em; overflow-wrap: anywhere;
  }
  .arc.done { border-left-color: var(--ok); }
  .arc.failed { border-left-color: var(--error); }
  .arc.stopped, .arc.interrupted { border-left-color: var(--warn); }
  .arc-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; min-width: 0; }
  .arc-title { font-weight: 600; color: var(--text); }
  .arc-elapsed { flex: none; color: var(--faint); font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .arc-elapsed.live { color: var(--muted); }
  .arc-grow { flex: 1 1 auto; }
  .arc-reason { margin: 0; color: var(--muted); }
  .arc-note { margin: 0; color: var(--muted); }
  .arc-error { margin: 0; color: var(--error); }
  .arc-k { color: var(--muted); font-family: var(--mono); }
  .arc-people { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .arc-person { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; min-width: 0; padding: 2px 0; color: var(--muted); }
  .arc-person.running { color: var(--text); }
  .arc-person.failed { color: var(--error); }
  .arc-person-label { color: var(--text); }
  .arc-person.failed .arc-person-label { color: var(--error); }
  .arc-person-detail { color: var(--muted); }
  .arc-person-model { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-family: var(--mono); }
  .arc-person-state { color: var(--muted); }
  .arc-person-summary { min-width: 0; color: var(--muted); }
  .arc-person-cost { color: var(--faint); font-family: var(--mono); }
  .arc-result { display: grid; gap: 4px; padding-top: 4px; border-top: 1px dashed var(--border); }
  .arc-line { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
  .arc-text { margin: 0; color: var(--text); }
  .arc-report { margin: 4px 0 0; color: var(--text); white-space: pre-wrap; }
  .arc-details { min-width: 0; }
  .arc-details > summary { cursor: pointer; color: var(--muted); font-family: var(--mono); }
  .arc-details > summary:hover { color: var(--text); }
  .arc-proposal { display: grid; gap: 2px; min-width: 0; }
  .arc-proposal-head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
  .arc-label { flex: none; padding: 0 5px; border: 1px solid var(--border-strong); color: var(--accent); font-family: var(--mono); }
  .arc-proposal-summary { min-width: 0; color: var(--text); }
  .arc-votes { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 2px; color: var(--muted); }
  .arc-findings { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .arc-finding { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
  .arc-aspect { color: var(--muted); font-family: var(--mono); }
  .arc-location { color: var(--accent); font-family: var(--mono); }
  .arc-problem { min-width: 0; color: var(--text); }
  .arc-fix { min-width: 0; color: var(--muted); }
  .arc-spend { margin: 0; color: var(--muted); }
</style>
