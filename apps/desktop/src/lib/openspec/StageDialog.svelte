<script lang="ts">
import type { StagePreview } from '@howlness/protocol';
import { preferredModel, shortModel } from '../format';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { previewStage, startStage } from './openspec.svelte';

/**
 * Start a stage of a change: the composed prompt (editable), notes, and the
 * preset, model, effort and skill the session starts with. Revisiting a stage
 * shows why it would repeat work and sends a follow-up prompt unless the user
 * asks for the full one. The engine has the last word (409 + reason).
 */
let { scopeId, change, stage, onClose }: { scopeId: string; change: string; stage: string; onClose: () => void } = $props();

const THINKING = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

let preview = $state<StagePreview | null>(null);
let loadError = $state<string | null>(null);
let prompt = $state('');
let edited = $state(false);
let notes = $state('');
let presetId = $state('');
let model = $state('');
let thinking = $state('');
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
    });
    onClose();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    starting = false;
  }
}

/** What "Session default" resolves to: the setting (OpenRouter), else the model new sessions prefer. */
const defaultModel = $derived((store.backend === 'copilot' ? null : (store.app?.settings.defaultModel ?? null)) ?? preferredModel(store.models));
/** The exact model the session will start on. */
const effectiveModel = $derived(model || preview?.model || defaultModel);

function resetPrompt() {
  edited = false;
  if (preview) prompt = preview.prompt;
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog" role="dialog" aria-modal="true" aria-label={`Start ${stage} for ${change}`}>
    <header class="hl-modal-head">
      <Icon name="play" size={14} />
      <h2>{stage} <span class="os-id">{change}</span></h2>
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Close" onclick={onClose}><Icon name="x" size={13} /></button>
    </header>
    <div class="hl-modal-body">
      {#if loadError}
        <div class="os-banner err" role="alert">{loadError}</div>
      {:else if !preview}
        <p class="ws-faint small"><Spinner size={11} /> Composing the prompt…</p>
      {:else}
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
        <label class="os-field">
          <span class="os-field-label">Prompt {#if edited}<button type="button" class="os-link small" onclick={resetPrompt}>reset</button>{/if}</span>
          <textarea class="os-textarea" rows="10" aria-label="Prompt" value={prompt} oninput={(event) => { prompt = event.currentTarget.value; edited = true; }}></textarea>
        </label>
        <label class="os-field">
          <span class="os-field-label">Notes <small class="ws-faint">added after the prompt</small></span>
          <textarea class="os-textarea" rows="3" aria-label="Notes" placeholder="Anything this session should know" bind:value={notes}></textarea>
        </label>
        <div class="os-grid">
          <label class="os-field">
            <span class="os-field-label">Agent</span>
            <select aria-label="Agent" bind:value={presetId}>
              {#each store.presets.filter((item) => (!item.hidden && !item.disabled) || item.id === presetId) as item (item.id)}
                <option value={item.id}>{item.name}</option>
              {/each}
              {#if !store.presets.some((item) => item.id === presetId)}<option value={presetId}>{presetId}</option>{/if}
            </select>
          </label>
          <label class="os-field">
            <span class="os-field-label">Model <small class="ws-faint">{preview.tier} tier · {effectiveModel ? shortModel(effectiveModel) : 'agent default'}</small></span>
            <select aria-label="Model" bind:value={model}>
              <option value="">Session default ({defaultModel ? shortModel(defaultModel) : 'agent default'})</option>
              {#each store.models as item (`${item.provider}/${item.id}`)}
                <option value={`${item.provider}/${item.id}`}>{shortModel(item.id)}</option>
              {/each}
              {#if model && !store.models.some((item) => `${item.provider}/${item.id}` === model)}<option value={model}>{model}</option>{/if}
            </select>
          </label>
          <label class="os-field">
            <span class="os-field-label">Effort</span>
            <select aria-label="Effort" bind:value={thinking}>
              {#each THINKING as level (level)}<option value={level}>{level}</option>{/each}
            </select>
          </label>
          <label class="os-field">
            <span class="os-field-label">Skill <small class="ws-faint">{preview.skillMatchedBy ?? ''}</small></span>
            <select aria-label="Skill" value={skill} onchange={(event) => { skill = event.currentTarget.value; void load(false); }}>
              <option value="__auto">Automatic{preview.skill && skill === '__auto' ? `: ${preview.skill}` : ''}</option>
              <option value="">Plain session (no skill)</option>
              {#each preview.skillOptions as name (name)}<option value={name}>{name}</option>{/each}
            </select>
          </label>
        </div>
        {#if error}<div class="os-banner err" role="alert">{error}</div>{/if}
        <div class="os-dialog-foot">
          <button type="button" class="ws-btn-small" onclick={onClose}>Cancel</button>
          <button type="button" class="ws-btn-save" disabled={starting || !preview.enabled || !prompt.trim()} onclick={() => void start()}>
            {#if starting}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}Start {stage}
          </button>
        </div>
      {/if}
    </div>
  </div>
</div>
