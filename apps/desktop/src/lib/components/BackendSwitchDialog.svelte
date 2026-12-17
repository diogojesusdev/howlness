<script lang="ts">
import type { BackendId, ModelInfo, SessionSummary } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Field from '../ui/Field.svelte';
import IconButton from '../ui/IconButton.svelte';
import Select from '../ui/Select.svelte';
import { api } from '../api';
import { store } from '../store.svelte';
import { fmtContext } from '../format';
import { defaultSwitchModel, modelRef } from '../handoff';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

/**
 * The session menu's "Switch this session to …": this same session moves to the app's backend, keeping its chat, plan,
 * artifacts and totals. Its next turn runs on the target backend, primed with the conversation it never saw. Only the
 * target backend's allowed models are offered (the same catalog its pickers read), and a backend that offers none says
 * why instead of submitting.
 */
let { open, session, onClose }: { open: boolean; session: SessionSummary; onClose: () => void } = $props();

const LABELS: Record<BackendId, string> = { openrouter: 'OpenRouter (PI)', deepseek: 'DeepSeek (PI)', copilot: 'GitHub Copilot CLI' };
/** The backend the app itself runs new sessions on: the one that differs from this session's own. */
const target = $derived<BackendId>((store.app?.settings.backend ?? 'openrouter') as BackendId);

let catalog = $state<ModelInfo[] | null>(null);
let model = $state('');
let busy = $state(false);
let error = $state('');

$effect(() => {
  if (!open) return;
  const wanted = target;
  catalog = null;
  error = '';
  busy = false;
  void api.get<{ models: ModelInfo[] }>(`/api/models?backend=${wanted}`)
    .then((data) => {
      if (target !== wanted) return;
      catalog = data.models ?? [];
      model = defaultSwitchModel(catalog, store.app?.settings.lastUsed?.[wanted]?.model ?? null);
    })
    .catch((failure) => {
      if (target !== wanted) return;
      catalog = [];
      error = failure instanceof Error ? failure.message : String(failure);
    });
});

const modelOptions = $derived((catalog ?? []).map((info) => ({
  value: modelRef(info),
  label: info.name || info.id,
  hint: info.copilotUsage ?? (info.contextWindow ? fmtContext(info.contextWindow) : undefined),
  keywords: info.id,
})));

async function submit() {
  const to = target;
  if (busy || !model || !catalog?.length) return;
  busy = true;
  error = '';
  try {
    await store.switchBackend(session.id, { backend: to, model });
    store.toast('info', `This session now runs on ${LABELS[to]} · ${model}`);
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
    <div class="hl-modal bs-dialog" role="dialog" aria-modal="true" aria-label={`Switch this session to ${LABELS[target]}`}>
      <header class="hl-modal-head">
        <span><Icon name="handoff" size={14} /> Switch this session to {LABELS[target]}</span>
        <IconButton icon="x" label="Cancel" disabled={busy} onclick={onClose} />
      </header>
      <div class="hl-modal-body bs-body">
        <p class="bs-note">
          “<strong>{session.title}</strong>” keeps its chat, plan, artifacts and totals, and its next turn runs
          on {LABELS[target]}. The new backend is told what was said so far.
        </p>
        {#if !catalog}
          <div class="bs-loading"><Spinner size={12} /> Checking which models {LABELS[target]} allows…</div>
        {:else if !catalog.length}
          <p class="bs-note" role="status">
            {target === 'copilot'
              ? 'No Copilot model is available. Check the Copilot CLI sign-in in Settings › Setup › Agentic Backend.'
              : `No ${target === 'deepseek' ? 'DeepSeek' : 'OpenRouter'} model is available. Add a key, or allow a model, in Settings › Setup › Agentic Backend.`}
          </p>
        {:else}
          <Field label="Model" hint="Only the models this backend allows are listed.">
            <Select options={modelOptions} value={model} onchange={(next) => (model = next)} ariaLabel="Model on the new backend"
              placeholder="Pick a model" disabled={busy} />
          </Field>
        {/if}
        {#if error}<p class="bs-error" role="alert">{error}</p>{/if}
        <div class="bs-foot">
          {#if busy}<span class="bs-busy"><Spinner size={11} /> Moving the session…</span>{/if}
          <Button onclick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" icon="handoff" busy={busy} disabled={!catalog?.length || !model} onclick={() => void submit()}>
            Switch
          </Button>
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .bs-dialog { width: min(480px, 92vw); }
  .bs-body { display: grid; gap: 10px; }
  .bs-note { margin: 0; color: var(--muted); line-height: 1.45; }
  .bs-note strong { color: var(--text); font-weight: 600; }
  .bs-loading, .bs-busy { display: inline-flex; align-items: center; gap: 6px; color: var(--muted); }
  .bs-busy { margin-right: auto; }
  .bs-error { margin: 0; color: var(--error); }
  .bs-foot { display: flex; justify-content: flex-end; align-items: center; gap: 6px; margin-top: 2px; }
</style>
