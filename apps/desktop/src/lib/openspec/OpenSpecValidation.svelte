<script lang="ts">
import type { OpenSpecDoctorReport, ValidationReport } from '@howlness/protocol';
import Card from '../ui/Card.svelte';
import Select from '../ui/Select.svelte';
import Icon from '../components/Icon.svelte';
import { store } from '../store.svelte';
import { api } from '../api';
import ValidationPanel from './ValidationPanel.svelte';
import './openspec.css';

/**
 * Settings → OpenSpec → Validate: runs `openspec validate` and `openspec doctor`
 * for one OpenSpec workspace, since validation belongs to a folder's files.
 * It starts with the first OpenSpec workspace and validates it as soon as one is
 * picked (the old Validate section in the OpenSpec artifacts tab did the same).
 */

const workspaces = $derived((store.app?.scopes ?? []).filter((scope) => scope.openspec));
let selected = $state('');
let validation = $state<ValidationReport | null>(null);
let validating = $state(false);
let doctor = $state<OpenSpecDoctorReport | null>(null);
let doctoring = $state(false);
let runSeq = 0;
let doctorSeq = 0;

$effect(() => {
  const list = workspaces;
  if (list.length === 0) {
    if (selected !== '') selected = '';
    return;
  }
  if (!list.some((scope) => scope.id === selected)) selected = list[0]!.id;
});

$effect(() => {
  const id = selected;
  if (!id) {
    runSeq += 1;
    doctorSeq += 1;
    validation = null;
    doctor = null;
    validating = false;
    doctoring = false;
    return;
  }
  validation = null;
  doctor = null;
  void validate(id, null);
});

async function validate(scopeId: string, change: string | null): Promise<void> {
  const token = ++runSeq;
  validating = true;
  try {
    const report = await api.post<ValidationReport>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/validate`, change ? { change } : {});
    if (token === runSeq) validation = report;
  } catch (failure) {
    if (token === runSeq) store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    if (token === runSeq) validating = false;
  }
}

async function health(scopeId: string): Promise<void> {
  const token = ++doctorSeq;
  doctoring = true;
  try {
    const report = await api.post<OpenSpecDoctorReport>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/doctor`, {});
    if (token === doctorSeq) doctor = report;
  } catch (failure) {
    if (token === doctorSeq) store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    if (token === doctorSeq) doctoring = false;
  }
}
</script>

<Card as="section" aria-label="Validate">
  <div class="gv-head">
    <span class="gv-title"><Icon name="list-checks" size={13} /> Validate</span>
    {#if workspaces.length > 0}
      <Select
        options={workspaces.map((scope) => ({ value: scope.id, label: scope.label }))}
        value={selected}
        onchange={(next) => (selected = next)}
        ariaLabel="OpenSpec workspace to validate"
      />
    {/if}
  </div>
  {#if workspaces.length === 0}
    <p class="ws-faint small">No OpenSpec workspace yet. Add a folder that has an <code>openspec/</code> directory in Workspaces, then validate it here.</p>
  {:else}
    <p class="ws-faint small">Runs <code>openspec validate</code> for the workspace picked above. The report lists every change and spec it checked, with the issues it found.</p>
    <ValidationPanel
      report={validation}
      running={validating}
      {doctor}
      {doctoring}
      onRun={() => void validate(selected, validation?.change ?? null)}
      onDoctor={() => void health(selected)}
    />
  {/if}
</Card>

<style>
  .gv-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .gv-title { display: inline-flex; align-items: center; gap: 6px; font-family: var(--mono); font-size: .78em; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: var(--text); }
  .gv-title :global(svg) { color: var(--muted); }
</style>
