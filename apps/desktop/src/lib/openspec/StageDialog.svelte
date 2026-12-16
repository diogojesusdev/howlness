<script lang="ts">
import Field from '../ui/Field.svelte';
import Textarea from '../ui/Textarea.svelte';
import Select from '../ui/Select.svelte';
import Button from '../ui/Button.svelte';
import type { StagePreview } from '@howlness/protocol';
import { shortModel } from '../format';
import { resolveModel } from '../lastUsed';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Spinner from '../components/Spinner.svelte';
import { previewStage, startStage } from './openspec.svelte';
import { contextSelectFields, contextSelectName, contextSelectValue, contextSelectValues } from './stageContext';
import { stageActionLabel, stageIconName } from './stageStyle';

/**
 * Start a stage of a change: the composed prompt (editable), notes, and the
 * preset, model, effort and skill the session starts with. Revisiting a stage
 * shows why it would repeat work and sends a follow-up prompt unless the user
 * asks for the full one. The engine has the last word (409 + reason).
 */
let { scopeId, change, stage, onClose }: { scopeId: string; change: string; stage: string; onClose: () => void } = $props();

const copilot = $derived(store.backend === 'copilot');
const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

let preview = $state<StagePreview | null>(null);
let loadError = $state<string | null>(null);
let prompt = $state('');
let edited = $state(false);
let notes = $state('');
let presetId = $state('');
let model = $state('');
let thinking = $state('');
/** The context: '' = the model's own default, a tier on Copilot, 'max' or a token cap on PI. */
let context = $state('');
/** '__auto' = the resolved skill, '' = plain session, else a skill name. */
let skill = $state('__auto');
let full = $state(false);
let starting = $state(false);
let error = $state<string | null>(null);

const input = () => ({ skill: skill === '__auto' ? undefined : skill, followUp: full ? false : undefined });

async function load(initial: boolean) {
  try {
    const next = await previewStage(scopeId, change, stage, input());
    preview = next;
    loadError = null;
    if (!edited) prompt = next.prompt;
    if (initial) {
      presetId = next.presetId;
      model = next.model ?? '';
      thinking = next.thinking;
      context = contextSelectValue(next, copilot);
    }
  } catch (err) {
    loadError = err instanceof Error ? err.message : String(err);
  }
}

$effect(() => {
  void load(true);
});

async function start() {
  if (!preview || starting) return;
  starting = true;
  error = null;
  try {
    await startStage(scopeId, change, stage, {
      ...input(),
      notes: notes.trim() || undefined,
      prompt: edited ? prompt : undefined,
      presetId: presetId || null,
      model: model || null,
      thinking: thinking || null,
      ...contextSelectFields(context, copilot),
    });
    onClose();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    starting = false;
  }
}

/** What "Last used" resolves to: the Settings choice, else the model last used on this backend. */
const defaultModel = $derived(resolveModel({ settings: store.app?.settings, backend: store.backend, catalog: store.models }));
/** The exact model the session will start on. */
const effectiveModel = $derived(model || preview?.model || defaultModel);

const contextOptions = $derived(contextSelectValues(copilot, store.models.find((item) => `${item.provider}/${item.id}` === effectiveModel)?.contextWindow));

function resetPrompt() {
  edited = false;
  if (preview) prompt = preview.prompt;
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog" role="dialog" aria-modal="true" aria-label={`Start ${stageActionLabel(stage)} for ${change}`}>
    <header class="hl-modal-head">
      <Icon name={stageIconName(stage) ?? 'play'} size={14} />
      <h2>{stageActionLabel(stage)} <span class="os-id">{change}</span></h2>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body">
      {#if loadError}
        <div class="os-banner err" role="alert">{loadError}</div>
      {:else if !preview}
        <p class="ws-faint small"><Spinner size={11} /> Composing the prompt…</p>
      {:else}
        {#if preview.stage !== stage}
          <div class="os-banner" role="status">
            <Icon name="info" size={13} />
            <span>{stage} starts with {preview.stage}, then its other stage follows in the same run. This is the {preview.stage} prompt; the other stage uses its own.</span>
          </div>
        {/if}
        {#if !preview.enabled}
          <div class="os-banner warn" role="status"><Icon name="clock" size={13} />{preview.waitText}</div>
        {/if}
        {#if preview.followUp}
          <div class="os-banner" role="status">
            <Icon name="rotate-cw" size={13} />
            <span>{stage} already ran: {preview.followUp.reason}. {full ? 'Sending the full prompt.' : 'This sends a follow-up prompt with only the context.'}</span>
            <span class="os-banner-actions">
              <label class="os-check"><input type="checkbox" checked={full} onchange={(event) => { full = event.currentTarget.checked; edited = false; void load(false); }} />Full prompt instead</label>
            </span>
          </div>
        {/if}
        <Field variant="os">
{#snippet caption()}Prompt {#if edited}<button type="button" class="os-link small" onclick={resetPrompt}>reset</button>{/if}{/snippet}
          <Textarea rows={10} aria-label="Prompt" value={prompt} oninput={(event) => { prompt = event.currentTarget.value; edited = true; }} class="os-textarea" />
        </Field>
        <Field variant="os">
{#snippet caption()}Notes <small class="ws-faint">added after the prompt</small>{/snippet}
          <Textarea rows={3} aria-label="Notes" placeholder="Anything this session should know" bind:value={notes} class="os-textarea" />
        </Field>
        <div class="os-grid">
          <Field label="Persona" variant="os">
            <Select options={[...store.presets.filter((item) => (!item.hidden && !item.disabled) || item.id === presetId).map((item) => ({ value: item.id, label: item.name })), ...(!store.presets.some((item) => item.id === presetId) ? [{ value: presetId, label: presetId }] : [])]} value={presetId} onchange={(next) => { presetId = next; }} ariaLabel="Persona" />
          </Field>
          <Field variant="os">
{#snippet caption()}Model <small class="ws-faint">{preview!.tier} tier · {effectiveModel ? shortModel(effectiveModel) : 'persona default'}</small>{/snippet}
            <Select options={[{ value: '', label: `Last used (${defaultModel ? shortModel(defaultModel) : 'agent choice'})` }, ...store.models.map((item) => ({ value: `${item.provider}/${item.id}`, label: shortModel(item.id) })), ...(model && !store.models.some((item) => `${item.provider}/${item.id}` === model) ? [{ value: model, label: model }] : [])]} value={model} onchange={(next) => { model = next; }} ariaLabel="Model" />
          </Field>
          <Field label="Effort" variant="os">
            <Select options={[...THINKING.map((level) => ({ value: level, label: level }))]} value={thinking} onchange={(next) => { thinking = next as typeof thinking; }} ariaLabel="Effort" />
          </Field>
          <Field label="Context" variant="os">
            <Select options={[{ value: '', label: 'Default for the model' }, ...contextOptions.map((value) => ({ value, label: contextSelectName(value) })), ...(context && !contextOptions.includes(context) ? [{ value: context, label: contextSelectName(context) }] : [])]} value={context} onchange={(next) => { context = next; }} ariaLabel="Context" />
          </Field>
          <Field variant="os">
{#snippet caption()}Skill <small class="ws-faint">{preview!.skillMatchedBy ?? ''}</small>{/snippet}
            <Select options={[{ value: '__auto', label: `Automatic${preview.skill && skill === '__auto' ? `: ${preview.skill}` : ''}` }, { value: '', label: 'Plain session (no skill)' }, ...preview.skillOptions.map((name) => ({ value: name, label: name }))]} value={skill} onchange={(next) => { skill = next; void load(false); }} ariaLabel="Skill" />
          </Field>
        </div>
        {#if error}<div class="os-banner err" role="alert">{error}</div>{/if}
        <div class="os-dialog-foot">
          <Button onclick={onClose}>Cancel</Button>
          <Button variant="save" disabled={starting || !preview.enabled || !prompt.trim()} onclick={() => void start()}>
            {#if starting}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}Start {stageActionLabel(stage)}
          </Button>
        </div>
      {/if}
    </div>
  </div>
</div>
