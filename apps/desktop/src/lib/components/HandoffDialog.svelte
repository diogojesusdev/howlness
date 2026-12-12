<script lang="ts">
import type { BackendId, ModelInfo, SessionSummary } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Field from '../ui/Field.svelte';
import IconButton from '../ui/IconButton.svelte';
import Select from '../ui/Select.svelte';
import { store } from '../store.svelte';
import { handoffDefaultModel, modelRef } from '../handoff';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * The session menu's "Continue on another backend/model…": pick a backend that is ready and one of its models. The
 * engine writes a hand-off summary of this session and starts a new session on it, in the same folder; this one is
 * kept as it is and links to the new one.
 */
let { open, session, onClose }: { open: boolean; session: SessionSummary; onClose: () => void } = $props();

const LABELS: Record<BackendId, string> = { openrouter: 'OpenRouter (PI)', copilot: 'GitHub Copilot CLI' };

let catalogs = $state<Record<BackendId, ModelInfo[]> | null>(null);
let backend = $state<BackendId>('openrouter');
let model = $state('');
let busy = $state(false);
let error = $state('');

$effect(() => {
  if (!open) return;
  catalogs = null;
  error = '';
  busy = false;
  void store.handoffCatalogs().then((loaded) => {
    catalogs = loaded;
    const current = session.backend ?? 'openrouter';
    // Start on the other backend when it is ready: that is the usual reason to hand a session over.
    const other: BackendId = current === 'copilot' ? 'openrouter' : 'copilot';
    backend = !store.copilotOnly && loaded[other].length ? other : current;
    model = handoffDefaultModel(loaded[backend], backend, session, store.app?.settings.lastUsed?.[backend]?.model ?? null);
  });
});

const backendOptions = $derived(((store.copilotOnly ? ['copilot'] : ['openrouter', 'copilot']) as BackendId[]).map((id) => ({
  value: id,
  label: LABELS[id],
  hint: catalogs && !catalogs[id].length ? 'not ready' : (session.backend ?? 'openrouter') === id ? 'current' : undefined,
  disabled: !catalogs || !catalogs[id].length,
})));
const modelOptions = $derived((catalogs?.[backend] ?? []).map((info) => ({
  value: modelRef(info),
  label: info.name || info.id,
  hint: modelRef(info) === session.model ? 'current' : info.copilotUsage ?? undefined,
  keywords: info.id,
})));
const unchanged = $derived(backend === (session.backend ?? 'openrouter') && model === (session.model ?? ''));

function pickBackend(next: string) {
  backend = next as BackendId;
  model = handoffDefaultModel(catalogs?.[backend] ?? [], backend, session, store.app?.settings.lastUsed?.[backend]?.model ?? null);
}

async function submit() {
  if (busy || !model || unchanged) return;
  busy = true;
  error = '';
  try {
    await store.handoff(session.id, { backend, model });
    onClose();
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy = false;
  }
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && open && !busy) onClose(); }} />

{#if open}
  <div class="hl-modal-backdrop" role="presentation"
    onclick={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div class="hl-modal ho-dialog" role="dialog" aria-modal="true" aria-label="Continue on another backend or model">
      <header class="hl-modal-head">
        <span><Icon name="handoff" size={14} /> Continue on another backend or model</span>
        <IconButton icon="x" label="Cancel" disabled={busy} onclick={onClose} />
      </header>
      <div class="hl-modal-body ho-body">
        <p class="ho-note">
          A new session picks up <strong>{session.title}</strong> in the same folder, with the same preset, skills, mode and
          approvals. Its first message is a hand-off summary of this session (goal, what was done, decisions, files, open
          questions, next steps). This session is kept as it is.
        </p>
        {#if !catalogs}
          <div class="ho-loading"><Spinner size={12} /> Checking which backends are ready…</div>
        {:else}
          <Field label="Backend">
            <Select options={backendOptions} value={backend} onchange={pickBackend} ariaLabel="Backend" disabled={busy} />
          </Field>
          <Field label="Model" hint={unchanged ? 'This is the model the session already runs on.' : undefined}>
            <Select options={modelOptions} value={model} onchange={(next) => (model = next)} ariaLabel="Model"
              placeholder="Pick a model" disabled={busy || !modelOptions.length} />
          </Field>
        {/if}
        {#if error}<p class="ho-error" role="alert">{error}</p>{/if}
        <div class="ho-foot">
          {#if busy}<span class="ho-busy"><Spinner size={11} /> Writing the hand-off summary…</span>{/if}
          <Button onclick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" icon="handoff" busy={busy} disabled={!catalogs || !model || unchanged} onclick={() => void submit()}>
            Continue
          </Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .ho-dialog { width: min(480px, 92vw); }
  .ho-body { display: grid; gap: 10px; }
  .ho-note { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.45; }
  .ho-note strong { color: var(--text); font-weight: 600; }
  .ho-loading, .ho-busy { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); font-size: 12px; }
  .ho-busy { margin-right: auto; }
  .ho-error { margin: 0; color: var(--error); font-size: 12px; }
  .ho-foot { display: flex; justify-content: flex-end; align-items: center; gap: 6px; margin-top: 2px; }
</style>
