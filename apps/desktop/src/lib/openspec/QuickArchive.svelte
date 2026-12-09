<script lang="ts">
import type { ChangeDetail, QuickArchiveResult } from '@howlness/protocol';
import { store } from '../store.svelte';
import Icon from '../components/Icon.svelte';
import Spinner from '../components/Spinner.svelte';
import { quickArchive } from './openspec.svelte';
import './extras.css';

/**
 * Quick archive: `openspec archive <change> --json -y` next to the agent
 * Archive stage (which stays the default). It is started from the Archive
 * step's ⋯ menu, which sets `asking`; this asks once inline, follows the
 * Archive stage's rules (the engine refuses while other sessions of the
 * change run), and shows what the CLI said.
 */
let { scopeId, detail, asking = $bindable(false) }: { scopeId: string; detail: ChangeDetail; asking?: boolean } = $props();

let busy = $state(false);
let result = $state<QuickArchiveResult | null>(null);

async function run() {
  busy = true;
  asking = false;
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

{#if asking || busy}
  <span class="os-quick-archive" role="group" aria-label="Quick archive">
    {#if busy}
      <Spinner size={10} /><span class="os-confirm-text">Archiving {detail.name}…</span>
    {:else}
      <Icon name="zap" size={11} />
      <span class="os-confirm-text">Archive {detail.name} with the CLI now?</span>
      <button type="button" class="ws-btn-tiny" onclick={() => void run()}>Archive</button>
      <button type="button" class="ws-btn-tiny" onclick={() => (asking = false)}>Cancel</button>
    {/if}
  </span>
{/if}
{#if result && !result.ok}
  <div class="os-banner err small" role="alert">
    <span>{result.error}</span>
    <button type="button" class="ws-btn-tiny ws-btn-icon" aria-label="Dismiss" onclick={() => (result = null)}><Icon name="x" size={11} /></button>
  </div>
{/if}
