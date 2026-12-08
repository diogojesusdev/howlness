<script lang="ts">
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { newChange } from './openspec.svelte';

/** "New change": a description (and an optional id), then a Propose session starts on it. */
let { scopeId, onClose, onCreated }: { scopeId: string; onClose: () => void; onCreated?: (change: string) => void } = $props();

let description = $state('');
let id = $state('');
let starting = $state(false);
let error = $state<string | null>(null);

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const idError = $derived(id.trim() && !ID.test(id.trim()) ? 'Letters, digits, dots, dashes and underscores; no spaces.' : null);

async function start() {
  if (!description.trim() || idError || starting) return;
  starting = true;
  error = null;
  try {
    const created = await newChange(scopeId, description.trim(), id.trim() || null);
    onCreated?.(created.change);
    onClose();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    starting = false;
  }
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal os-dialog os-dialog-narrow" role="dialog" aria-modal="true" aria-label="New change">
    <header class="hl-modal-head">
      <Icon name="plus" size={14} />
      <h2>New change</h2>
      <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Close" onclick={onClose}><Icon name="x" size={13} /></button>
    </header>
    <div class="hl-modal-body">
      <label class="os-field">
        <span class="os-field-label">What should change?</span>
        <textarea class="os-textarea" rows="6" aria-label="Description" bind:value={description}
          placeholder="The problem, who it is for, and what done looks like. Propose asks about the rest."></textarea>
      </label>
      <label class="os-field">
        <span class="os-field-label">Change id <small class="ws-faint">optional; made from the description when empty</small></span>
        <input type="text" aria-label="Change id" placeholder="add-csv-export" bind:value={id} />
        {#if idError}<small class="os-err">{idError}</small>{/if}
      </label>
      {#if error}<div class="os-banner err" role="alert">{error}</div>{/if}
      <div class="os-dialog-foot">
        <button type="button" class="ws-btn-small" onclick={onClose}>Cancel</button>
        <button type="button" class="ws-btn-save" disabled={starting || !description.trim() || !!idError} onclick={() => void start()}>
          {#if starting}<Spinner size={11} />{:else}<Icon name="play" size={12} />{/if}Start Propose
        </button>
      </div>
    </div>
  </div>
</div>
