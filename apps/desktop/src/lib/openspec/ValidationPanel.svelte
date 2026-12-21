<script lang="ts">
import Button from '../ui/Button.svelte';
import type { OpenSpecDoctorReport, ValidationReport } from '@howlness/protocol';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import CliHint from './CliHint.svelte';
import { validationHeading } from './validateTarget';

/** `openspec validate --json` results (and `doctor`), or how to install the CLI. */
let {
  report,
  running,
  change = null,
  placeholder = 'All changes and specs',
  hint = null,
  runDisabled = false,
  doctor = null,
  doctoring = false,
  onRun,
  onDoctor,
  onOpenChange,
}: {
  report: ValidationReport | null;
  running: boolean;
  /** The change being validated (its plain name), shown as the heading until the report names it. */
  change?: string | null;
  /** The heading when there is neither a report nor a picked change. */
  placeholder?: string;
  /** Shown in place of a report when there is nothing to validate (no change picked). */
  hint?: string | null;
  /** Keeps Run again disabled while there is nothing to validate. */
  runDisabled?: boolean;
  doctor?: OpenSpecDoctorReport | null;
  doctoring?: boolean;
  onRun: () => void;
  onDoctor?: () => void;
  onOpenChange?: (id: string) => void;
} = $props();

const heading = $derived(validationHeading(report, change, placeholder));
const failed = $derived(report?.items.filter((item) => !item.valid) ?? []);
const passed = $derived(report?.items.filter((item) => item.valid) ?? []);
</script>

<div class="os-validate">
  <header class="os-detail-head">
    <div class="os-detail-title">
      <h3>{heading}</h3>
      {#if report && !report.error}
        <span class={`hl-chip ${report.ok ? 'ok' : 'err'}`}>{report.ok ? 'valid' : `${report.totals.failed} failed`}</span>
      {/if}
    </div>
    <span class="os-head-actions">
      {#if onDoctor}
        <Button onclick={onDoctor} disabled={doctoring} title="openspec doctor: how the CLI sees this folder">
          {#if doctoring}<Spinner size={11} />{:else}<Icon name="activity" size={12} />{/if}Health
        </Button>
      {/if}
      <Button onclick={onRun} disabled={running || runDisabled}>
        {#if running}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={12} />{/if}Run again
      </Button>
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
  {:else if hint}
    <p class="ws-faint small">{hint}</p>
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
