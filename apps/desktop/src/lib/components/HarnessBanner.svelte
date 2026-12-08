<script lang="ts">
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

const harness = $derived(store.harness);
const pending = $derived(harness?.pending ?? []);
const changed = $derived(harness?.changed ?? []);
const areas = $derived([...new Set(changed.map((file) => file.area))]);
const autoAt = $derived(harness?.autoApplyAt ? Date.parse(harness.autoApplyAt) : null);

let now = $state(Date.now());
$effect(() => {
  if (!autoAt) return;
  const timer = setInterval(() => (now = Date.now()), 1_000);
  return () => clearInterval(timer);
});
const secondsLeft = $derived(autoAt ? Math.max(0, Math.ceil((autoAt - now) / 1_000)) : null);

function later() {
  store.dismissHarness();
  if (harness?.autoApply) void store.snoozeHarness();
}
</script>

{#if store.harnessVisible && harness}
  <div
    class="hz-update banner"
    class:banner-info={!harness.requiresRebuild || harness.requiresRestart}
    class:banner-warn={harness.requiresRebuild && !harness.requiresRestart}
    role="status"
    aria-live="polite">
    <span class="hz-update-icon" aria-hidden="true">
      {#if store.harnessRestarting}<Spinner size={14} />{:else}<Icon name={harness.requiresRebuild && !harness.requiresRestart ? 'triangle-alert' : 'wrench'} size={15} />{/if}
    </span>

    <div class="hz-update-text">
      {#if store.harnessRestarting}
        <strong>Restarting the harness to apply the change…</strong>
        <span class="small ws-faint">The engine comes back on its own; this window reloads onto it. Sessions interrupted by the restart stay listed and can be resumed.</span>
      {:else if harness.requiresRestart}
        <strong>{changed.length} file{changed.length === 1 ? '' : 's'} changed — restart the harness to apply</strong>
        <span class="small ws-faint hz-update-sub">
          {areas.join(' · ')} · {harness.root}
          {#if harness.check}
            · boot check {harness.check.ok ? 'passed' : 'FAILED'} ({harness.check.durationMs}ms)
          {/if}
        </span>
        {#if pending.length > 0}
          <span class="hz-update-warn">
            <Icon name="triangle-alert" size={12} />
            A restart interrupts {pending.length} session{pending.length === 1 ? '' : 's'}:
            {pending.slice(0, 3).map((session) => `“${session.title}”`).join(', ')}{pending.length > 3 ? ` and ${pending.length - 3} more` : ''}.
          </span>
        {/if}
        {#if secondsLeft !== null}
          <span class="hz-update-warn">
            <Icon name="timer" size={12} />
            Restarting automatically in {secondsLeft}s because every session is idle.
          </span>
        {/if}
      {:else if harness.requiresRebuild}
        <strong>The Rust shell changed — this needs a rebuild, not a restart</strong>
        <span class="small ws-faint">Stop the app and run <code>npm run tauri dev</code> to rebuild the window. Engine and UI changes are still applied by a restart.</span>
      {:else if harness.scheduledAt}
        <strong>A restart is requested and waiting for the sessions to go idle</strong>
        <span class="small ws-faint">{pending.length > 0 ? `${pending.length} still working.` : 'Starting…'}</span>
      {/if}
    </div>

    <div class="hz-update-actions">
      {#if !store.harnessRestarting && harness.requiresRestart}
        <button type="button" class="ws-btn-small ws-btn-apply" disabled={store.harnessBusy} onclick={() => void store.applyHarness()}>
          {#if store.harnessBusy}<Spinner size={11} />{:else}<Icon name="rotate-cw" size={13} />{/if}
          {store.harnessBusy ? 'Checking…' : 'Restart & apply'}
        </button>
        <button type="button" class="ws-btn-small" disabled={store.harnessBusy} title="Boot the new code in a throwaway data folder without restarting" onclick={() => void store.checkHarness()}>
          <Icon name="shield-check" size={13} />Check
        </button>
      {/if}
      {#if secondsLeft !== null || harness.autoApply}
        <button type="button" class="ws-btn-small" class:on={harness.autoApply} title="Restart automatically once no session is working" onclick={() => void store.setHarnessAuto(!harness.autoApply)}>
          <Icon name="zap" size={12} />Auto {harness.autoApply ? 'on' : 'off'}
        </button>
      {/if}
      {#if !store.harnessRestarting}
        <button type="button" class="ws-btn-small" title="Hide until the code changes again" onclick={later}>
          <Icon name="x" size={12} />Later
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .hz-update {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding: 8px 14px;
    border-left: 0;
    border-right: 0;
    border-top: 0;
  }
  .hz-update-icon { display: flex; padding-top: 1px; color: var(--primary); }
  .hz-update-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
  .hz-update-text strong { font-size: 12.5px; font-weight: 600; }
  .hz-update-sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hz-update-text code { font: 11px var(--mono); }
  .hz-update-warn { display: inline-flex; align-items: center; gap: 5px; font-size: 11.5px; color: var(--warn); }
  .hz-update-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
  .ws-btn-apply { color: #1f1b18; font-weight: 700; border-color: var(--primary); background: var(--primary); }
  .ws-btn-apply:hover:not(:disabled) { background: #e6b857; border-color: #e6b857; color: #1f1b18; }
  @media (max-width: 900px) {
    .hz-update { flex-wrap: wrap; }
    .hz-update-actions { width: 100%; justify-content: flex-start; }
  }
</style>
