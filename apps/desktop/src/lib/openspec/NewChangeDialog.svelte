<script lang="ts">
import type { JiraRefInfo } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import Chip from '../ui/Chip.svelte';
import Field from '../ui/Field.svelte';
import Icon from '../components/Icon.svelte';
import IconButton from '../ui/IconButton.svelte';
import Input from '../ui/Input.svelte';
import Spinner from '../components/Spinner.svelte';
import { api } from '../api';
import { jiraKeyFromInput } from './changePick';

/**
 * "New change…" asks for the PBI first when a Jira site is configured. Typing a Jira ID or pasting its link looks the
 * PBI up (the title and acceptance criteria show before anything starts); confirming hands the Workspace Master a prompt
 * with the issue URL. Without a Jira setting the button keeps opening the Workspace Master with the plain prompt.
 */
let { baseUrl, onClose, onConfirm }: {
  baseUrl: string;
  onClose: () => void;
  onConfirm: (issue: JiraRefInfo) => void | Promise<void>;
} = $props();

type Lookup =
  | { status: 'idle' }
  | { status: 'loading'; key: string }
  | { status: 'ok'; key: string; issue: JiraRefInfo }
  | { status: 'error'; key: string; message: string };

let input = $state('');
let inputEl = $state<HTMLInputElement | null>(null);
let lookup = $state<Lookup>({ status: 'idle' });
let attempted = $state(false);
let confirming = $state(false);
let debounce: ReturnType<typeof setTimeout> | undefined;
let generation = 0;
const key = $derived(jiraKeyFromInput(input));
const ready = $derived(lookup.status === 'ok' && lookup.key === key ? lookup.issue : null);

$effect(() => { inputEl?.focus(); });

async function read(wanted: string, mine: number): Promise<void> {
  try {
    const issue = await api.get<JiraRefInfo>(`/api/refs/jira?key=${encodeURIComponent(wanted)}`);
    if (mine === generation) lookup = { status: 'ok', key: wanted, issue };
  } catch (error) {
    if (mine === generation) lookup = { status: 'error', key: wanted, message: error instanceof Error ? error.message : String(error) };
  }
}

function request(wanted: string, wait: number): void {
  generation += 1;
  const mine = generation;
  if (debounce) clearTimeout(debounce);
  lookup = { status: 'loading', key: wanted };
  if (wait > 0) debounce = setTimeout(() => { void read(wanted, mine); }, wait);
  else void read(wanted, mine);
}

$effect(() => {
  const wanted = key;
  attempted = false;
  if (!wanted) {
    generation += 1;
    if (debounce) clearTimeout(debounce);
    lookup = { status: 'idle' };
    return;
  }
  request(wanted, 350);
  return () => {
    generation += 1;
    if (debounce) clearTimeout(debounce);
  };
});

async function confirm(issue: JiraRefInfo): Promise<void> {
  if (confirming) return;
  confirming = true;
  try {
    await onConfirm(issue);
  } finally {
    confirming = false;
  }
}

async function submit(): Promise<void> {
  if (confirming) return;
  const wanted = key;
  if (!wanted) {
    attempted = true;
    return;
  }
  if (ready) {
    await confirm(ready);
    return;
  }
  if (lookup.status === 'loading') return;
  request(wanted, 0);
}
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape' && !confirming) onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget && !confirming) onClose(); }}>
  <div class="hl-modal os-dialog ncd" role="dialog" aria-modal="true" aria-label="New change from Jira">
    <header class="hl-modal-head">
      <Icon name="ticket" size={14} />
      <h2>New change from Jira</h2>
      <IconButton icon="x" label="Close" disabled={confirming} onclick={onClose} />
    </header>
    <form class="hl-modal-body ncd-body" onsubmit={(event: SubmitEvent) => { event.preventDefault(); void submit(); }}>
      <p class="ncd-intro">Start an OpenSpec change from a Jira PBI. Enter its Jira ID or paste its link to read the PBI first.</p>
      <Field label="Jira ID or link" hint={`For example SPRINT-7 or ${baseUrl.replace(/\/+$/, '')}/browse/SPRINT-7`}>
        <Input bind:value={input} bind:el={inputEl} placeholder="SPRINT-7 or https://…/browse/SPRINT-7" disabled={confirming} autocomplete="off" spellcheck={false}
          oninput={() => (attempted = false)} />
      </Field>

      <div class="ncd-result" aria-live="polite">
        {#if attempted && !key}
          <p class="ncd-error" role="alert">Enter a Jira ID such as SPRINT-7, or paste the link to the issue.</p>
        {:else if lookup.status === 'loading'}
          <p class="ncd-loading" role="status"><Spinner size={11} /> Reading {lookup.key} from Jira…</p>
        {:else if lookup.status === 'error' && lookup.key === key}
          <p class="ncd-error" role="alert"><Icon name="triangle-alert" size={13} /> <span>{lookup.message}</span></p>
        {:else if ready}
          <section class="ncd-pbi" aria-label={`Jira PBI ${ready.key}`}>
            <div class="ncd-pbi-head">
              <span class="ncd-key"><Icon name="ticket" size={12} /> {ready.key}</span>
              {#if ready.status}<Chip tone="info">{ready.status}</Chip>{/if}
            </div>
            <h3 class="ncd-title">{ready.title}</h3>
            <section class="ncd-ac" aria-label="Acceptance criteria">
              <h4>Acceptance criteria</h4>
              {#if ready.acceptanceCriteria}
                <p class="ncd-ac-text">{ready.acceptanceCriteria}</p>
              {:else}
                <p class="ws-faint small">This PBI has no acceptance criteria in Jira.</p>
              {/if}
            </section>
          </section>
        {/if}
      </div>

      <div class="ncd-actions">
        <Button type="submit" variant="primary" busy={lookup.status === 'loading' || confirming} disabled={confirming}>
          {#if ready}Create change{:else if lookup.status === 'error' && lookup.key === key}Try again{:else}Look up PBI{/if}
        </Button>
        <Button variant="ghost" disabled={confirming} onclick={onClose}>Cancel</Button>
      </div>
    </form>
  </div>
</div>

<style>
  .ncd { width: min(620px, 100%); }
  .ncd-body { min-width: 0; }
  .ncd-intro { margin: 0; color: var(--muted); font-size: 0.75rem; line-height: 1.45; }
  .ncd-result { min-width: 0; }
  .ncd-loading, .ncd-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; font-size: 0.6875rem; line-height: 1.45; }
  .ncd-loading { align-items: center; color: var(--muted); }
  .ncd-error { color: var(--error-text); overflow-wrap: anywhere; }
  .ncd-pbi { display: grid; gap: 8px; min-width: 0; padding: 10px 12px; border: 1px solid var(--border); background: var(--surface-panel); }
  .ncd-pbi-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .ncd-key { display: inline-flex; align-items: center; gap: 5px; color: var(--info); font-family: var(--mono); font-size: 0.6875rem; font-weight: 600; }
  .ncd-title { margin: 0; font-size: 0.875rem; line-height: 1.35; }
  .ncd-ac { display: grid; gap: 4px; min-width: 0; }
  .ncd-ac h4 { margin: 0; color: var(--muted); font-family: var(--mono); font-size: 0.625rem; font-weight: 500; letter-spacing: .06em; text-transform: uppercase; }
  .ncd-ac-text { margin: 0; max-height: 30vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 0.75rem; line-height: 1.5; color: var(--text); }
  .ncd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
</style>
