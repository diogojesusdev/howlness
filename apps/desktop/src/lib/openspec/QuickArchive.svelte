<script lang="ts">
import type { ChangeDetail, QuickArchiveResult } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { quickArchive } from './openspec.svelte';
import './extras.css';

/**
 * Quick archive: `openspec archive <change> --json -y` next to the agent
 * Archive stage (which stays the default). It asks once inline, follows the
 * Archive button's rules (the engine refuses while other sessions of the
 * change run), and shows what the CLI said.
 */
let { scopeId, detail }: { scopeId: string; detail: ChangeDetail } = $props();

let confirming = $state(false);
let busy = $state(false);
let result = $state<QuickArchiveResult | null>(null);

const archive = $derived(detail.actions.find((action) => action.name === 'Archive') ?? null);
const enabled = $derived(!!archive?.enabled && !archive.running);
const title = $derived(enabled
  ? 'Archive with the OpenSpec CLI right now (openspec archive --json -y), without an agent session'
  : `Quick archive waits: ${archive?.running ? 'an Archive session is running' : archive?.waitText ?? 'not available yet'}`);

async function run() {
  busy = true;
  confirming = false;
  try {
    result = await quickArchive(scopeId, detail.id);
    if (result.ok) store.toast('info', `${detail.name} was archived`);
  } catch (error) {
    result = { ok: false, change: detail.name, output: '', error: error instanceof Error ? error.message : String(error) };
  } finally {
    busy = false;
  }
}
</script>

<span class="os-quick-archive">
  {#if confirming}
    <span class="os-confirm-text">Archive {detail.name} with the CLI now?</span>
    <button type="button" class="ws-btn-tiny" onclick={() => void run()}>Archive</button>
    <button type="button" class="ws-btn-tiny" onclick={() => (confirming = false)}>Cancel</button>
  {:else}
    <button type="button" class="ws-btn-tiny os-action" class:off={!enabled} aria-disabled={!enabled} disabled={busy} {title}
      onclick={() => { if (enabled) confirming = true; }}>
      {#if busy}<Spinner size={10} />{:else}<Icon name="zap" size={11} />{/if}Quick archive
    </button>
  {/if}
</span>
{#if result && !result.ok}
  <div class="os-banner err small" role="alert">
    <span>{result.error}</span>
    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Dismiss" onclick={() => (result = null)}><Icon name="x" size={11} /></button>
  </div>
{/if}
