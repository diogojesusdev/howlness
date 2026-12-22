<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import type { OpenSpecDoctorReport, ValidationReport } from '@howlness/protocol';
import Card from '../ui/Card.svelte';
import Select from '../ui/Select.svelte';
import Icon from '../components/Icon.svelte';
import { store } from '../store.svelte';
import { api } from '../api';
import ValidationPanel from './ValidationPanel.svelte';
import OpenSpecVersionPanel from './OpenSpecVersionPanel.svelte';
import { validationTarget } from './validateTarget';
import './openspec.css';

/**
 * Runs `openspec validate` and `openspec doctor` for an OpenSpec workspace, since validation belongs to a folder's
 * files. The workspace's "OpenSpec Validate" tab passes `scopeId` and the picked `change`: it validates only that
 * change (active or archived), and with no change picked it shows a hint instead of a report. Without `scopeId` the
 * panel offers the OpenSpec workspaces to pick from and validates the whole workspace as soon as one is picked.
 */

let { scopeId = null, change = null }: { scopeId?: string | null; change?: string | null } = $props();
/** The picked change the workspace tab last validated; undefined before the first run. */
let validatedChange = $state<string | null | undefined>(undefined);
const validateTarget = $derived(validationTarget(change));

const workspaces = $derived((store.app?.scopes ?? []).filter((scope) => scope.openspec));
let selected = $state('');
/** The workspace being validated: the tab's own, or the one picked from the list. */
const target = $derived(scopeId ?? selected);
let validation = $state<ValidationReport | null>(null);
let validating = $state(false);
let doctor = $state<OpenSpecDoctorReport | null>(null);
let doctoring = $state(false);
let runSeq = 0;
let doctorSeq = 0;

$effect(() => {
  if (scopeId) return;
  const list = workspaces;
  if (list.length === 0) {
    if (selected !== '') selected = '';
    return;
  }
  if (!list.some((scope) => scope.id === selected)) selected = list[0]!.id;
});

// The workspace itself changed (or none is targeted): forget the report and the health read.
$effect(() => {
  const id = target;
  if (!id) {
    runSeq += 1;
    doctorSeq += 1;
    validation = null;
    doctor = null;
    validating = false;
    doctoring = false;
    validatedChange = undefined;
    return;
  }
  validation = null;
  doctor = null;
  validatedChange = undefined;
});

// The workspace tab validates only the picked change, active or archived: picking another validates it again, and
// with no change picked there is nothing to validate (no report; Run again waits for a pick).
$effect(() => {
  if (!scopeId) return;
  const id = target;
  const picked = validateTarget.change;
  if (!id || validatedChange === picked) return;
  validatedChange = picked;
  validation = null;
  if (!picked) {
    runSeq += 1;
    validating = false;
    return;
  }
  void validate(id, picked);
});

// The standalone panel validates every change and spec of its picked workspace.
$effect(() => {
  if (scopeId) return;
  const id = target;
  if (!id) return;
  void validate(id, null);
});

async function validate(scope: string, change: string | null): Promise<void> {
  if (!scope) return;
  const token = ++runSeq;
  validating = true;
  try {
    const report = await api.post<ValidationReport>(`/api/scopes/${encodeURIComponent(scope)}/openspec/validate`, change ? { change } : {});
    if (token === runSeq) validation = report;
  } catch (failure) {
    if (token === runSeq) store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    if (token === runSeq) validating = false;
  }
}

async function health(scope: string): Promise<void> {
  if (!scope) return;
  const token = ++doctorSeq;
  doctoring = true;
  try {
    const report = await api.post<OpenSpecDoctorReport>(`/api/scopes/${encodeURIComponent(scope)}/openspec/doctor`, {});
    if (token === doctorSeq) doctor = report;
  } catch (failure) {
    if (token === doctorSeq) store.toast('error', failure instanceof Error ? failure.message : String(failure));
  } finally {
    if (token === doctorSeq) doctoring = false;
  }
}
</script>

{#if scopeId}
  <div class="os-tab-page">
    <h3 class="os-tab-title">OpenSpec validate</h3>
    <p class="ws-faint small os-tab-note">Runs <code>openspec validate</code> for the change picked for this workspace (active or archived), with the issues it found. Health runs <code>openspec doctor</code>.</p>
    <OpenSpecVersionPanel {scopeId} />
    <ValidationPanel
      report={validation}
      running={validating}
      change={validateTarget.change}
      placeholder="No change picked"
      hint={validateTarget.hint}
      runDisabled={!validateTarget.canRun}
      {doctor}
      {doctoring}
      onRun={() => { if (validateTarget.change) void validate(target ?? '', validateTarget.change); }}
      onDoctor={() => void health(target ?? '')}
    />
  </div>
{:else}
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
      <EmptyState line>No OpenSpec workspace yet. Add a folder that has an <code>openspec/</code> directory in Workspaces, then validate it here.</EmptyState>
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
{/if}

<style>
  .gv-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
  .gv-title { display: inline-flex; align-items: center; gap: 6px; font-family: var(--sans); font-size: .78em; font-weight: 600; color: var(--text); }
  .gv-title :global(svg) { color: var(--muted); }
</style>
