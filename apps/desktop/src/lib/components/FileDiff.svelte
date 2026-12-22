<script lang="ts">
import { fullFileDiff, highlightDiff, parsePatch } from '../fileDiff';
import { fileFind } from '../fileFind.svelte';

/**
 * One file's unified patch: added lines green, removed lines red, with the old and new line numbers. With `path` the
 * code is syntax-coloured the way the Files tab colours the file.
 */
let { patch, content, path = '', empty = 'No differences.' }: { patch: string; content?: string; path?: string; empty?: string } = $props();

const full = $derived(content === undefined ? null : fullFileDiff(content, patch));
const rows = $derived(full?.rows ?? parsePatch(patch));
const html = $derived(highlightDiff(rows, path));
const markers = $derived.by(() => {
  const runs: Array<{ kind: 'add' | 'del'; start: number; count: number }> = [];
  rows.forEach((row, index) => {
    if (row.kind !== 'add' && row.kind !== 'del') return;
    const last = runs.at(-1);
    if (last && last.kind === row.kind && last.start + last.count === index) last.count++;
    else runs.push({ kind: row.kind, start: index, count: 1 });
  });
  return runs;
});
</script>

{#if full && !full.matched}
  <p class="fd-warning" role="status">The diff does not match the displayed file. Refresh it; large files only show their start.</p>
{/if}
{#if rows.length === 0}
  <p class="fd-empty">{empty}</p>
{:else}
  <div class="fd-wrap" use:fileFind={{ key: path }}>
    <div class="fd hl-syntax" role="table" aria-label="Changes in the file">
      {#each rows as row, index (index)}
        {#if row.kind === 'hunk'}
          <div class="fd-row fd-hunk" role="row"><span class="fd-num"></span><span class="fd-num"></span><span class="fd-sign"></span><span class="fd-text">{row.text}</span></div>
        {:else if row.kind === 'note'}
          <div class="fd-row fd-note" role="row"><span class="fd-text">{row.text}</span></div>
        {:else}
          <div class="fd-row fd-{row.kind}" role="row">
            <span class="fd-num">{row.oldLine ?? ''}</span><span class="fd-num">{row.newLine ?? ''}</span>
            <span class="fd-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span><span class="fd-text">{@html html[index]}</span>
          </div>
        {/if}
      {/each}
    </div>
    {#if markers.length}
      <div class="fd-overview" aria-label="Change locations: red for deletions, green for additions" role="img">
        {#each markers as marker}
          <span class:fd-marker-add={marker.kind === 'add'} class:fd-marker-del={marker.kind === 'del'}
            style={`top:${marker.start / rows.length * 100}%;height:${marker.count / rows.length * 100}%`}></span>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  .fd-wrap { display: flex; flex: 1; min-height: 0; min-width: 0; }
  .fd { flex: 1; min-height: 0; min-width: 0; overflow: auto; border: 1px solid var(--border); background: var(--surface-sunken); font: var(--type-code)/1.55 var(--mono); }
  .fd-overview { position: relative; flex: none; width: 12px; background: var(--surface); border: 1px solid var(--border); border-left: 0; }
  .fd-overview span { position: absolute; width: 4px; min-height: 3px; }
  .fd-marker-add { right: 1px; background: var(--ok); }
  .fd-marker-del { left: 1px; background: var(--error); }
  .fd-row { display: grid; grid-template-columns: 44px 44px 16px max-content; min-width: 100%; width: max-content; }
  .fd-num { padding: 0 6px; text-align: right; color: var(--faint); user-select: none; background: color-mix(in srgb, var(--black) 18%, transparent); }
  .fd-sign { text-align: center; user-select: none; color: var(--faint); }
  .fd-text { white-space: pre; padding-right: 12px; color: var(--text); tab-size: 2; }
  .fd-add { background: color-mix(in srgb, var(--ok) 16%, transparent); }
  .fd-add .fd-sign { color: var(--ok); }
  .fd-add .fd-num { background: color-mix(in srgb, var(--ok) 20%, transparent); }
  .fd-del { background: color-mix(in srgb, var(--error) 18%, transparent); }
  .fd-del .fd-sign { color: var(--error); }
  .fd-del .fd-num { background: color-mix(in srgb, var(--error) 22%, transparent); }
  .fd-hunk { color: var(--info); background: color-mix(in srgb, var(--info) 10%, transparent); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .fd-hunk .fd-text { color: var(--info); }
  .fd-note { padding: 4px 10px; color: var(--faint); }
  .fd-empty { margin: 0; padding: 12px; color: var(--faint); font: var(--type-hint) var(--sans); }
  .fd-warning { margin: 0; padding: 6px 10px; color: var(--warn); font: var(--type-hint) var(--sans); }
</style>
