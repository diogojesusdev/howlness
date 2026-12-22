<script lang="ts">
/**
 * All changes: starts next steps without opening the changes. In a row (`rows` has one) it is Start, plus a pencil that
 * opens the prompt in the composer first; in the Ready group's header (`bulk`) it starts the ticked rows together. The session
 * on screen stays: a started change moves to Working in the list.
 */
import { store } from '../store.svelte';
import { api } from '../api';
import type { SessionSummary } from '@howlness/protocol';
import Button from '../ui/Button.svelte';
import IconButton from '../ui/IconButton.svelte';
import type { BoardRow } from './board';
import { canStart, startRows, type BoardStartApi } from './boardStart';
import { openStageDraft, runChecks } from './openspec.svelte';

let { scopeId, rows, bulk = false, onClear, onAll, onResult }: {
  scopeId: string;
  rows: BoardRow[];
  bulk?: boolean;
  /** Bulk: unticks the rows, on request and after a start, which keeps the ones that failed ticked for another try. */
  onClear?: (keep: string[]) => void;
  /** Bulk: ticks every row that can start, offered while none is ticked. */
  onAll?: () => void;
  /** Why each of these rows did not start, by change id, or null for one that did: the list says it in the row. */
  onResult: (reasons: Record<string, string | null>) => void;
} = $props();

let busy = $state(false);
/** Bulk: which of how many is starting, taken when it was pressed: rows leave `startable` as they start. */
let progress = $state('');
const startable = $derived(rows.filter(canStart));
const what = $derived(startable.map((row) => `${row.name}: ${row.next!.text}`).join('\n'));

const startApi: BoardStartApi = {
  stage: async (change, stage) => (await api.post<{ session: SessionSummary }>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}/stages/${encodeURIComponent(stage)}`, {})).session,
  checks: (change, names) => runChecks(scopeId, change, names),
};

async function start(): Promise<void> {
  if (busy || !startable.length) return;
  busy = true;
  const chosen = [...startable];
  progress = `Starting 1 of ${chosen.length}`;
  try {
    const { failed } = await startRows(chosen, startApi, (done, sessions) => {
      progress = `Starting ${Math.min(done + 1, chosen.length)} of ${chosen.length}`;
      for (const session of sessions) store.upsertSession(session);
    });
    onResult({ ...Object.fromEntries(chosen.map((row) => [row.id, null])), ...Object.fromEntries(failed.map((item) => [item.id, item.reason])) });
    onClear?.(failed.map((item) => item.id));
  } finally {
    busy = false;
  }
}

async function edit(): Promise<void> {
  const row = startable[0];
  if (!row) return;
  try {
    await openStageDraft(scopeId, row.id, row.next!.name);
  } catch (error) {
    onResult({ [row.id]: error instanceof Error ? error.message : String(error) });
  }
}
</script>

{#if bulk}
  <span class="bulk">
    {#if busy}
      <Button size="sm" busy>{progress}</Button>
    {:else if startable.length}
      <Button size="sm" quiet onclick={() => onClear?.([])}>Clear</Button>
      <Button size="sm" icon="play" title={`Start without editing the prompts:\n${what}`} onclick={() => void start()}>Start {startable.length}</Button>
    {:else if onAll}
      <Button size="sm" quiet title="Tick every change that can start its next step" onclick={onAll}>Select all</Button>
    {/if}
  </span>
{:else if startable.length}
  {#if !startable[0]!.next!.checks}
    <IconButton bare size="sm" action="edit" label={`Edit the prompt first: ${what}`} disabled={busy} onclick={() => void edit()} />
  {/if}
  <Button size="sm" quiet icon="play" {busy} aria-label={`Start ${what}`} title={`Start now, without editing the prompt:\n${what}`} onclick={() => void start()}>Start</Button>
{/if}

<style>
  /* At the end of the group's header line. */
  .bulk { display: inline-flex; align-items: center; gap: 2px; margin-left: auto; min-width: 0; }
</style>
