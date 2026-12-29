<script lang="ts">
  /**
   * A parallel checks run (`run_checks`, ADR-0090) in the session history: each check with its live state, what it
   * concluded and how much it found, a Stop button while it runs, and once it is over the combined report and the
   * hand-off of its findings to a persona session. A check row opens its sub-agent in the side panel. Updates arrive as
   * `timeline.item` events; the row is persisted, so reopening the session shows the final state.
   */
  import { parseCombinedReport, STATUS_LABEL, type CombinedReport } from '@howlness/protocol';
  import { fmtDuration, fmtUsdCents } from '../format';
  import { CHECK_RUN_STATES, CHECK_STATUS_TONE, countsText, type CheckRunItem } from '../checkRun';
  import { agentKey } from '../subagentsPanel';
  import { chatStore } from '../store.svelte';
  import { FALLBACK_STAGE_ICON, stageIconName } from '../openspec/stageStyle';
  import Button from '../ui/Button.svelte';
  import Chip from '../ui/Chip.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Loading from '../ui/Loading.svelte';
  import ChecksHandoffDialog from './ChecksHandoffDialog.svelte';
  import Icon from './Icon.svelte';
  import Markdown from './Markdown.svelte';
  import Spinner from './Spinner.svelte';

  const store = chatStore();
  let { item }: { item: CheckRunItem } = $props();

  const running = $derived(item.state === 'running');
  const found = $derived(item.checks.reduce((sum, entry) => sum + (entry.counts ? entry.counts.high + entry.counts.medium + entry.counts.low : 0), 0));
  const toFix = $derived(item.checks.some((entry) => entry.status === 'findings' || entry.status === 'fail' || (entry.counts && entry.counts.high + entry.counts.medium + entry.counts.low > 0)));
  const allPassed = $derived(item.checks.length > 0 && item.checks.every((entry) => entry.status === 'pass'));
  /** The line under a finished run: what it found, and what to do with it. */
  const doneNote = $derived(
    found ? `${found} finding${found === 1 ? '' : 's'}. The checks changed nothing: hand them off to fix what is relevant.`
      : toFix ? 'The checks found problems they did not count. They changed nothing: hand them off to fix what is relevant.'
        : allPassed ? 'No findings.'
          : 'Nothing was counted: read the report for what each check said.',
  );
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

  async function stop(): Promise<void> {
    if (stopping) return;
    stopping = true;
    try {
      await store.stopCheckRun(item.runId);
    } catch (error) {
      stopping = false;
      store.toast('error', error instanceof Error ? error.message : String(error));
    }
  }

  /** The report, read once when it is first asked for. */
  let loaded = $state<{ text: string; where: string; report: CombinedReport | null } | null>(null);
  let loading = $state(false);
  let reading = $state(false);
  let handing = $state(false);

  async function load(): Promise<boolean> {
    if (loaded) return true;
    const sessionId = store.sessionId;
    if (!sessionId) return false;
    loading = true;
    try {
      const read = await store.checkRunReport(sessionId, item.runId);
      loaded = { ...read, report: parseCombinedReport(read.text) };
      return true;
    } catch (error) {
      store.toast('error', `Could not read the report: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    } finally {
      loading = false;
    }
  }

  async function view(): Promise<void> {
    if (await load()) reading = true;
  }

  async function handOff(): Promise<void> {
    if (!(await load())) return;
    if (!loaded?.report) {
      store.toast('error', 'The report has no check sections to hand off.');
      return;
    }
    reading = false;
    handing = true;
  }

  function openCheck(childId: string | undefined): void {
    if (childId) store.pendingSubagent = { key: agentKey(childId) };
  }
</script>

<div class="ckr {item.state}" role="group" aria-label={`Checks of ${item.label}, ${CHECK_RUN_STATES[item.state].text}`}>
  <div class="ckr-head">
    {#if running}<Spinner size={12} />{:else}<Icon name="shield-check" size={13} />{/if}
    <span class="ckr-title">Checks</span>
    <span class="ckr-label" data-tip={item.label}>{item.label}</span>
    <Chip variant="tag" tone={CHECK_RUN_STATES[item.state].tone}>{CHECK_RUN_STATES[item.state].text}</Chip>
    {#if elapsed > 0}<span class="ckr-elapsed" class:live={running} data-tip={running ? 'Working for' : 'Took'}>{fmtDuration(elapsed)}</span>{/if}
    <span class="ckr-grow"></span>
    {#if running}
      <Button size="sm" action="stop" title="Stop the checks: each one stops, and the report keeps what came back" busy={stopping} onclick={() => void stop()}>Stop</Button>
    {:else if item.report}
      <IconButton quiet size="sm" action="view" label="View the combined report" busy={loading && !handing} onclick={() => void view()} />
      {#if toFix}
        <Button size="sm" action="handoff" title="Give the findings to a persona session that judges and fixes the relevant ones" onclick={() => void handOff()}>Hand off to fix</Button>
      {/if}
    {/if}
  </div>
  <ul class="ckr-list">
    {#each item.checks as entry (entry.id)}
      {@const counts = countsText(entry.counts)}
      <li>
        <button type="button" class="ckr-row {entry.state}" disabled={!entry.childId} data-tip={entry.childId ? `Show the ${entry.name} check in the side panel` : undefined} onclick={() => openCheck(entry.childId)}>
          <Icon name={stageIconName(entry.name) ?? FALLBACK_STAGE_ICON} size={12} />
          <span class="ckr-name">{entry.name}</span>
          {#if entry.state === 'running'}
            <Spinner size={10} /><span class="ckr-muted">working…</span>
          {:else if entry.state === 'queued'}
            <span class="ckr-muted">waiting for a free slot</span>
          {:else if entry.status}
            <Chip tone={CHECK_STATUS_TONE[entry.status]}>{STATUS_LABEL[entry.status]}</Chip>
          {/if}
          {#if counts}<span class="ckr-counts">{counts}</span>{/if}
          {#if entry.summary && entry.state !== 'running'}<span class="ckr-summary">{entry.summary}</span>{/if}
          {#if entry.costUsd != null && entry.costUsd > 0}<span class="ckr-cost">{fmtUsdCents(entry.costUsd)}</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
  {#if item.state === 'failed' && item.error}
    <p class="ckr-error">{item.error}</p>
  {:else if item.state === 'stopped' || item.state === 'interrupted'}
    <p class="ckr-note">{item.error ?? 'Stopped early: the report keeps what came back.'}</p>
  {:else if item.state === 'done'}
    <p class="ckr-note">{doneNote}</p>
  {/if}
</div>

{#if reading && loaded}
  <Dialog viewer title={item.report?.title ?? `Checks: ${item.label}`} icon="file-text" width={900} closeLabel="Close the report" onclose={() => (reading = false)}>
    <div class="ckr-doc">
      {#if loading}<Loading what="the report" />{:else}<Markdown github text={loaded.text} />{/if}
    </div>
    {#snippet footer()}
      <span class="ckr-grow ckr-muted" data-tip={loaded?.where}>{item.report?.name ?? ''}</span>
      {#if toFix && loaded?.report}
        <Button variant="primary" action="handoff" onclick={() => void handOff()}>Hand off to fix</Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}

{#if handing && loaded?.report}
  <ChecksHandoffDialog report={loaded.report} where={loaded.where} label={item.label} onClose={() => (handing = false)} />
{/if}

<style>
  .ckr {
    display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; min-width: 0; width: 100%; box-sizing: border-box;
    padding: 6px 9px 7px; border: 1px solid var(--border); border-left: 3px solid var(--info);
    background: color-mix(in srgb, var(--info) 4%, transparent); font-size: .92em;
  }
  .ckr.done { border-left-color: var(--ok); }
  .ckr.failed { border-left-color: var(--error); }
  .ckr.stopped, .ckr.interrupted { border-left-color: var(--warn); }
  .ckr-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .ckr-title { flex: none; font-weight: 600; color: var(--text); }
  .ckr-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .ckr-elapsed { flex: none; color: var(--faint); font-family: var(--mono); font-variant-numeric: tabular-nums; }
  .ckr-elapsed.live { color: var(--muted); }
  .ckr-grow { flex: 1 1 auto; }
  .ckr-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; }
  .ckr-row {
    display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 2px 4px; border: 0;
    background: transparent; color: var(--muted); font: inherit; text-align: left; cursor: pointer;
  }
  .ckr-row:hover:not(:disabled) { background: var(--surface-hover); }
  .ckr-row:disabled { cursor: default; }
  .ckr-row:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .ckr-row.running .ckr-name { color: var(--text); }
  .ckr-row.failed .ckr-name { color: var(--error); }
  .ckr-name { flex: none; color: var(--text); }
  .ckr-muted { color: var(--muted); }
  .ckr-counts { flex: none; color: var(--text); font-variant-numeric: tabular-nums; }
  .ckr-summary { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  .ckr-cost { flex: none; margin-left: auto; color: var(--faint); font-family: var(--mono); }
  .ckr-note { margin: 0; color: var(--muted); }
  .ckr-error { margin: 0; color: var(--error); }
  .ckr-doc { overflow: auto; flex: 1 1 auto; min-height: 0; padding: 8px 10px; border: 1px solid var(--border); background: var(--surface-panel); user-select: text; }
</style>
