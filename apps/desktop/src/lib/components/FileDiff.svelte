<script lang="ts">
import { highlightDiff, parsePatch } from '../fileDiff';

/**
 * One file's unified patch: added lines green, removed lines red, with the old and new line numbers. With `path` the
 * code is syntax-coloured the way the Files tab colours the file.
 */
let { patch, path = '', empty = 'No differences.' }: { patch: string; path?: string; empty?: string } = $props();

const rows = $derived(parsePatch(patch));
const html = $derived(highlightDiff(rows, path));
</script>

{#if rows.length === 0}
  <p class="fd-empty">{empty}</p>
{:else}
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
{/if}

<style>
  .fd { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--border); background: #17140f; font: 12.5px/1.55 var(--mono); }
  .fd-row { display: grid; grid-template-columns: 44px 44px 16px max-content; min-width: 100%; width: max-content; }
  .fd-num { padding: 0 6px; text-align: right; color: var(--faint); user-select: none; background: rgba(0, 0, 0, 0.18); }
  .fd-sign { text-align: center; user-select: none; color: var(--faint); }
  .fd-text { white-space: pre; padding-right: 12px; color: var(--text); tab-size: 2; }
  .fd-add { background: rgba(138, 154, 91, 0.16); }
  .fd-add .fd-sign { color: var(--ok); }
  .fd-add .fd-num { background: rgba(138, 154, 91, 0.2); }
  .fd-del { background: rgba(181, 83, 60, 0.18); }
  .fd-del .fd-sign { color: var(--error); }
  .fd-del .fd-num { background: rgba(181, 83, 60, 0.22); }
  .fd-hunk { color: var(--info); background: rgba(111, 143, 160, 0.1); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .fd-hunk .fd-text { color: var(--info); }
  .fd-note { padding: 4px 10px; color: var(--faint); }
  .fd-empty { margin: 0; padding: 12px; color: var(--faint); font: 12px var(--mono); }
</style>
