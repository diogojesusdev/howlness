<script lang="ts">
/**
 * All changes: one message to the Change Masters of several changes, for what holds for more than one of them ("the API
 * was renamed", "stop after the current task"). Folded to one button; open, it is the changes to tell as toggles and
 * a box. The session on screen stays, and a Change Master that is working gets the message queued.
 */
import type { SessionSummary } from '@howlness/protocol';
import { store } from '../store.svelte';
import { api } from '../api';
import SecretWarning from '../components/SecretWarning.svelte';
import Button from '../ui/Button.svelte';
import Textarea from '../ui/Textarea.svelte';
import { findSecret } from '../secretDetect';
import type { BoardRow } from './board';
import { tellChanges, type BoardTellApi } from './boardTell';

let { scopeId, rows, shown }: {
  scopeId: string;
  rows: BoardRow[];
  /** The change shown in OpenSpec Overview: the one picked when the box opens. */
  shown: string | null;
} = $props();

let open = $state(false);
let text = $state('');
let picked = $state<Record<string, boolean>>({});
let busy = $state(false);
let problem = $state('');
let area = $state<HTMLTextAreaElement | null>(null);
/** The value the user said is not a secret, so the warning does not come back for it. */
let notSecret = $state<string | null>(null);

const targets = $derived(rows.filter((row) => picked[row.id]));
const all = $derived(rows.length > 0 && targets.length === rows.length);
const found = $derived(findSecret(text));
const leak = $derived(found && found.value !== notSecret ? found : null);
const ready = $derived(!!text.trim() && targets.length > 0 && !leak && !busy);

const tellApi: BoardTellApi = {
  master: async (change) => (await api.post<{ session: SessionSummary }>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}/change-master`, {})).session,
  message: (id, message) => api.post(`/api/sessions/${encodeURIComponent(id)}/message`, { text: message, attachments: [], quotes: [] }),
};

function show(): void {
  open = true;
  if (!targets.length && shown) picked = { [shown]: true };
}

$effect(() => {
  if (open) area?.focus();
});

const pickAll = () => { picked = all ? {} : Object.fromEntries(rows.map((row) => [row.id, true])); };

async function send(): Promise<void> {
  if (!ready) return;
  busy = true;
  problem = '';
  try {
    const { told, failed } = await tellChanges(targets.map((row) => row.id), text.trim(), tellApi);
    for (const session of told) store.upsertSession(session);
    // The ones that failed stay picked with the text, for another try.
    picked = Object.fromEntries(failed.map((item) => [item.change, true]));
    if (failed.length) {
      problem = `Not told: ${failed.map((item) => `${item.change} (${item.reason})`).join('; ')}`;
      return;
    }
    text = '';
    open = false;
  } finally {
    busy = false;
  }
}

function key(event: KeyboardEvent): void {
  if (event.isComposing) return;
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    void send();
  } else if (event.key === 'Escape') {
    event.stopPropagation();
    open = false;
  }
}

function stored(name: string): void {
  if (leak) text = text.split(leak.value).join(`$${name}`);
}
</script>

{#if !open}
  <div><Button size="sm" quiet icon="megaphone" title="Send one message to the Change Masters of one or more changes, without leaving this session" onclick={show}>Tell changes…{text.trim() ? ' (draft kept)' : ''}</Button></div>
{:else}
  <section class="tell" aria-label="Tell changes">
    <div class="tell-who" role="group" aria-label="Changes to tell">
      <label><input type="checkbox" checked={all} disabled={busy} onchange={pickAll} />All</label>
      {#each rows as row (row.id)}
        <label data-tip={row.title}><input type="checkbox" checked={!!picked[row.id]} disabled={busy} onchange={(event) => (picked = { ...picked, [row.id]: event.currentTarget.checked })} />{row.name}</label>
      {/each}
    </div>
    <Textarea bind:value={text} bind:el={area} autosize minRows={2} maxRows={8} disabled={busy} aria-label="Message to the Change Masters" placeholder="Tell their Change Masters…" onkeydown={key} />
    {#if leak}{#key leak.value}<SecretWarning found={leak} onStore={stored} onIgnore={() => (notSecret = leak?.value ?? null)} />{/key}{/if}
    {#if problem}<p class="tell-problem" role="alert">{problem}</p>{/if}
    <div class="tell-acts">
      <Button size="sm" quiet disabled={busy} title="Close; the text is kept" onclick={() => (open = false)}>Close</Button>
      <Button size="sm" variant="primary" icon="send" {busy} disabled={!ready} title="Send (Enter). A Change Master that is working gets it queued." onclick={() => void send()}>{targets.length ? `Tell ${targets.length} change${targets.length === 1 ? '' : 's'}` : 'Pick a change'}</Button>
    </div>
  </section>
{/if}

<style>
  .tell { display: grid; gap: 5px; min-width: 0; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
  .tell-who { display: flex; flex-wrap: wrap; gap: 3px 12px; font: var(--type-code) var(--mono); color: var(--muted); }
  .tell-who label { display: inline-flex; align-items: center; gap: 5px; min-height: 20px; cursor: pointer; }
  .tell-who label:has(input:checked) { color: var(--text); }
  .tell-who input { width: 13px; height: 13px; margin: 0; accent-color: var(--primary); cursor: pointer; }
  .tell-acts { display: flex; justify-content: flex-end; gap: 4px; }
  .tell-problem { margin: 0; font-size: var(--type-hint); line-height: 1.4; color: var(--error); overflow-wrap: anywhere; }
</style>
