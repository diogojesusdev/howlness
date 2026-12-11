<script lang="ts">
import Button from '../ui/Button.svelte';
import type { BulkInstallResult, CopilotImportKind } from '@howlness/protocol';
import { api } from '../api';
import { store } from '../store.svelte';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { kind, noun, onChanged }: { kind: CopilotImportKind; noun: string; onChanged?: () => void | Promise<void> } = $props();

let importing = $state(false);
const res = $derived(store.copilotResources);
const count = $derived(res ? (kind === 'mcp' ? res.mcp : kind === 'skills' ? res.skills : res.agents) : 0);

async function run(): Promise<void> {
  importing = true;
  try {
    const result = await api.post<BulkInstallResult>('/api/copilot/import', { kind });
    const added = result.outcomes.filter((entry) => entry.status === 'added' || entry.status === 'replaced').length;
    const existing = result.outcomes.filter((entry) => entry.status === 'conflict').length;
    const failed = result.outcomes.filter((entry) => entry.status === 'invalid').length;
    const plural = (n: number) => `${n} ${noun}${n === 1 ? '' : 's'}`;
    const parts = [`Imported ${plural(added)} from Copilot`];
    if (existing) parts.push(`${existing} already in your library`);
    if (failed) parts.push(`${failed} could not be read`);
    store.toast(failed ? 'error' : 'info', parts.join(', '));
    await store.refreshLibrary();
    await onChanged?.();
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
  } finally {
    importing = false;
  }
}
</script>

{#if res?.found && count > 0}
  <Button disabled={importing} title={`Copy all ${count} from ${res.home} into your library. Existing names are kept.`} onclick={run}>
    {#if importing}<Spinner size={12} />{:else}<Icon name="arrow-down" size={12} />{/if}
    Import from Copilot ({count})
  </Button>
{/if}
