<script lang="ts">
import type { OpenSpecDoctorReport, ValidationReport } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import CliHint from './CliHint.svelte';

/** `openspec validate --json` results (and `doctor`), or how to install the CLI. */
let {
  report,
  running,
  doctor = null,
  doctoring = false,
  onRun,
  onDoctor,
  onOpenChange,
}: {
  report: ValidationReport | null;
  running: boolean;
  doctor?: OpenSpecDoctorReport | null;
  doctoring?: boolean;
  onRun: () => void;
  onDoctor?: () => void;
  onOpenChange?: (id: string) => void;
} = $props();

const failed = $derived(report?.items.filter((item) => !item.valid) ?? []);
const passed = $derived(report?.items.filter((item) => item.valid) ?? []);
</script>

<div class="os-validate">
  <header class="os-detail-head">
    <div class="os-detail-title">
      <span class="ws-key">Validate</span>
      <h3>{report?.change ? report.change : 'All changes and specs'}</h3>
      {#if report && !report.error}
        <span class={`hl-chip ${report.ok ? 'ok' : 'err'}`}>{report.ok ? 'valid' : `${report.totals.failed} failed`}</span>
      {/if}
    </div>
    <span class="os-head-actions">
      {#if onDoctor}
        <button type="button" class="ws-btn-small" onclick={onDoctor} disabled={doctoring} title="openspec doctor: how the CLI sees this folder">
          {#if doctoring}<Spinner size={11} />{:else}<Icon name="activity" size={12} />{/if}Health
        </button>
      {/if}
      <button type="button" class="ws-btn-small" onclick={onRun} disabled={running}>
        {#if running}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}Run again
      </button>
    </span>
  </header>

  {#if running && !report}
    <p class="ws-faint small"><Spinner size={11} /> Running openspec validate…</p>
  {:else if report?.error}
    {#if report.install}
      <CliHint error={report.error} />
    {:else}
      <div class="os-banner err" role="alert">{report.error}</div>
    {/if}
  {:else if report}
    <p class="ws-faint small">{report.totals.items} checked · {report.totals.passed} passed · {report.totals.failed} failed{report.cli.version ? ` · OpenSpec ${report.cli.version}` : ''}</p>
    {#each [...failed, ...passed] as item (`${item.type}:${item.id}`)}
      <article class="os-vitem" class:invalid={!item.valid}>
        <header>
          <Icon name={item.valid ? 'circle-check' : 'circle-x'} size={14} class={item.valid ? 'os-ok' : 'os-err'} />
          <span class="os-vitem-type">{item.type}</span>
          {#if item.type === 'change' && onOpenChange}
            <button type="button" class="os-link" onclick={() => onOpenChange(item.id)}>{item.id}</button>
          {:else}
            <strong>{item.id}</strong>
          {/if}
        </header>
        {#if item.issues.length > 0}
          <ul class="os-issues">
            {#each item.issues as issue, index (index)}
              <li class={`os-issue ${issue.level.toLowerCase()}`}>
                <span class="os-issue-level">{issue.level}</span>
                {#if issue.path}<code>{issue.path}</code>{/if}
                <span>{issue.message}</span>
              </li>
            {/each}
          </ul>
        {/if}
      </article>
    {/each}
  {/if}

  {#if doctor}
    <section class="os-doctor" aria-label="OpenSpec health">
      <h4>Health</h4>
      {#if doctor.error}
        {#if doctor.install}<CliHint error={doctor.error} />{:else}<div class="os-banner err">{doctor.error}</div>{/if}
      {:else}
        <p class="small">
          <span class={`hl-chip ${doctor.healthy === false ? 'err' : 'ok'}`}>{doctor.healthy === false ? 'unhealthy' : 'healthy'}</span>
          {#if doctor.source}<span class="ws-faint">root found by {doctor.source}</span>{/if}
          {#if doctor.storeId}<span class="ws-faint"> · store {doctor.storeId}</span>{/if}
        </p>
        {#each doctor.issues as issue, index (index)}<p class="small">{issue}</p>{/each}
      {/if}
    </section>
  {/if}
</div>
