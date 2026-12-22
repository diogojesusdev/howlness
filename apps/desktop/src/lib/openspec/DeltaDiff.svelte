<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Segmented from '../ui/Segmented.svelte';
import type { DeltaChange, DeltaKind, DeltaSpec } from '@howlness/protocol';
import { api } from '../api';
import Spinner from '../components/Spinner.svelte';
import { openspec } from './openspec.svelte';
import { collapseRows, lineDiff, numberRows, type DiffRow, type ShownRow } from './textDiff';
import { fileFind } from '../fileFind.svelte';

/**
 * What a delta spec does to its capability's main spec, requirement by
 * requirement: modified requirements as a line diff with the changed words
 * marked, added and removed ones, and renames. Reads the saved file.
 */
let { scopeId, change, path }: { scopeId: string; change: string; path: string } = $props();

const KINDS: Record<DeltaKind, { label: string }> = {
  modified: { label: 'MODIFIED' },
  added: { label: 'ADDED' },
  removed: { label: 'REMOVED' },
  renamed: { label: 'RENAMED' },
};
const SIGNS: Record<string, string> = { add: '+', del: '−', eq: ' ' };

let data = $state<DeltaSpec | null>(null);
let error = $state<string | null>(null);
let full = $state(false);

$effect(() => {
  const key = `${scopeId}|${change}|${path}|${openspec.revision}`;
  let live = true;
  error = null;
  api.get<DeltaSpec>(`/api/scopes/${encodeURIComponent(scopeId)}/openspec/changes/${encodeURIComponent(change)}/delta?path=${encodeURIComponent(path)}`)
    .then((result) => { if (live) data = result; }, (err: unknown) => { if (live) { data = null; error = err instanceof Error ? err.message : String(err); } });
  void key;
  return () => { live = false; };
});

const count = (kind: DeltaKind) => data?.changes.filter((item) => item.kind === kind).length ?? 0;

function rowsOf(item: DeltaChange): DiffRow[] | null {
  if (item.kind === 'added') return numberRows(lineDiff(null, item.after));
  if (item.kind === 'removed') return numberRows(lineDiff(item.before, null));
  if (item.kind === 'modified') return numberRows(lineDiff(item.before, item.after));
  return null;
}

function shown(item: DeltaChange, rows: DiffRow[]): ShownRow[] {
  return full || item.kind !== 'modified' || item.before === null ? rows : collapseRows(rows, 2);
}
</script>

{#if error}
  <div class="os-banner err" role="alert">{error}</div>
{:else if !data}
  <p class="ws-faint small"><Spinner size={11} /> Comparing with the main spec…</p>
{:else}
  <div class="os-delta" use:fileFind={{ key: path, onopen: () => (full = true) }}>
    <header class="os-delta-summary">
      <div class="os-delta-title">
        <strong>{data.capability}</strong>
        {#if data.hasMain}
          <span class="os-kind modified">MODIFIES</span><code title={data.mainPath}>{data.mainPath}</code>
        {:else}
          <span class="os-kind added">NEW CAPABILITY</span><span class="ws-faint small">no main spec yet: archiving creates it</span>
        {/if}
      </div>
      <div class="os-delta-counts">
        {#each (['modified', 'added', 'removed', 'renamed'] as DeltaKind[]).filter((kind) => count(kind) > 0) as kind (kind)}
          <span class={`os-kind ${kind}`}>{count(kind)} {kind}</span>
        {/each}
        {#if data.hasMain}<span class="ws-faint small">{data.unchanged} unchanged</span>{/if}
        <span class="grow"></span>
        {#if count('modified') > 0}
          <Segmented size="sm" label="Unchanged lines" value={full ? 'full' : 'changes'} onchange={(next) => (full = next === 'full')} options={[
            { value: 'changes', label: 'Changes', title: 'Only the lines that changed, with two lines around them' },
            { value: 'full', label: 'Full text', title: 'The whole requirement' },
          ]} />
        {/if}
      </div>
    </header>
    {#if !data.parsed}
      <EmptyState line>No ADDED, MODIFIED, REMOVED or RENAMED Requirements sections found in this file. Use Edit to read it as written.</EmptyState>
    {/if}
    {#each data.changes as item, index (`${item.kind}|${item.name}|${index}`)}
      {@const rows = rowsOf(item)}
      {@const identical = item.kind === 'modified' && item.before !== null && item.before === item.after}
      <article class={`os-dcard ${item.kind}`} aria-label={`${KINDS[item.kind].label} ${item.name}`}>
        <header>
          <span class={`os-kind ${item.kind}`}>{KINDS[item.kind].label}</span>
          <strong class="os-dcard-name">{item.name}</strong>
          {#if item.kind === 'renamed'}<span class="os-dcard-rename"><del>{item.from}</del> → <ins>{item.name}</ins></span>{/if}
          <span class="grow"></span>
          {#if rows && item.kind === 'modified'}
            <span class="os-dcard-stat"><span class="add">+{rows.filter((row) => row.type === 'add').length}</span> <span class="del">−{rows.filter((row) => row.type === 'del').length}</span></span>
          {/if}
        </header>
        {#if item.missing}
          <p class="os-dcard-warn">The main spec has no requirement named “{item.kind === 'renamed' ? item.from : item.name}”, so this {item.kind === 'modified' ? 'modification' : item.kind === 'removed' ? 'removal' : 'rename'} would not apply.</p>
        {/if}
        {#if item.exists}<p class="os-dcard-warn">The main spec already has this requirement: it belongs under MODIFIED, not ADDED.</p>{/if}
        {#if item.reason}<p class="os-dcard-note">Reason: {item.reason}</p>{/if}
        {#if identical}<p class="os-dcard-note">Same text as the main spec: nothing changes.</p>{/if}
        {#if rows && !identical}
          <div class="os-dl-lines">
            {#each shown(item, rows) as row, rowIndex (rowIndex)}
              {#if row.type === 'gap'}
                <div class="os-dl gap"><span class="os-dl-sign">⋯</span><span class="os-dl-text">{row.count} unchanged lines</span></div>
              {:else}
                <div class={`os-dl ${row.type}`}>
                  <span class="os-dl-sign" aria-hidden="true">{SIGNS[row.type]}</span>
                  <span class="os-dl-text">{#if row.parts}{#each row.parts as part, partIndex (partIndex)}{#if part.changed}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}{:else}{row.text || ' '}{/if}</span>
                </div>
              {/if}
            {/each}
          </div>
        {/if}
      </article>
    {/each}
  </div>
{/if}
