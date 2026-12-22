<script lang="ts">
import type { PrCodeWindow, PrCommentItem } from '@howlness/protocol';
import { highlightDiff, parsePatch, type DiffRow } from '../fileDiff';
import Button from '../ui/Button.svelte';

let { item, loadCode = null }: {
  item: PrCommentItem;
  loadCode?: ((file: string, from: number, to: number) => Promise<PrCodeWindow>) | null;
} = $props();

interface Around { open: boolean; busy: boolean; error: string | null; before: DiffRow[]; after: DiffRow[] }
let around = $state<Around | null>(null);
const all = $derived(parsePatch(item.diffHunk ?? ''));
const lines = $derived(all.flatMap((row) => row.newLine === undefined ? [] : [row.newLine]));
const canExpand = $derived(!!loadCode && !!item.path && !item.outdated && lines.length > 0);
const rows = $derived.by(() => {
  if (!around?.open) return all;
  const head = all[0]?.kind === 'hunk' ? [all[0]] : [];
  return [...head, ...around.before, ...all.slice(head.length), ...around.after];
});
const html = $derived(highlightDiff(rows, item.path ?? ''));

$effect(() => { void item.diffHunk; void item.path; around = null; });

async function toggleAround() {
  if (around?.busy || !canExpand) return;
  if (around && !around.error) {
    around.open = !around.open;
    return;
  }
  const first = Math.min(...lines);
  const last = Math.max(...lines);
  const hunk = item.diffHunk;
  const path = item.path!;
  around = { open: true, busy: true, error: null, before: [], after: [] };
  try {
    const window = await loadCode!(path, Math.max(1, first - 12), last + 12);
    if (item.diffHunk !== hunk || item.path !== path) return;
    const context = window.lines.map((text, index): DiffRow => ({
      kind: 'ctx', text, oldLine: window.start + index, newLine: window.start + index,
    }));
    around = { open: true, busy: false, error: null,
      before: context.filter((row) => row.newLine! < first),
      after: context.filter((row) => row.newLine! > last) };
  } catch (failure) {
    if (item.diffHunk !== hunk || item.path !== path) return;
    around = { open: true, busy: false, error: failure instanceof Error ? failure.message : String(failure), before: [], after: [] };
  }
}
</script>

{#if item.diffHunk}
  <div class="hl-diff hl-syntax pr-code" aria-label={`Code diff for ${item.path ?? 'comment'}`}>
    {#each rows as row, index (index)}
      <div class="hl-diff-line pr-line hl-diff-{row.kind === 'note' ? 'ctx' : row.kind}" class:pr-target={row === all[all.length - 1]}>
        <span class="pr-ln">{row.oldLine ?? ''}</span><span class="pr-ln">{row.newLine ?? ''}</span>
        <span class="pr-sign">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ''}</span>
        <span class="pr-text">{#if row.kind === 'hunk' || row.kind === 'note'}{row.text}{:else}{@html html[index]}{/if}</span>
      </div>
    {/each}
  </div>
  {#if canExpand}
    <Button quiet size="sm" disabled={around?.busy} onclick={() => void toggleAround()}>
      {around?.busy ? 'Loading…' : around?.open && !around.error ? 'Hide surrounding code' : 'Show surrounding code'}
    </Button>
    {#if around?.error}<span class="pr-error" role="alert">{around.error}</span>{/if}
  {/if}
{/if}

<style>
  .pr-code { min-width: 0; max-height: 340px; overflow: auto; border: 1px solid var(--border); font-size: var(--type-hint); line-height: 1.5; }
  .pr-line { display: flex; width: max-content; min-width: 100%; white-space: pre; }
  .pr-target { box-shadow: inset 2px 0 0 var(--primary); }
  .pr-ln { flex: none; width: 4ch; padding: 0 4px; text-align: right; color: var(--muted); user-select: none; }
  .pr-sign { flex: none; width: 2ch; text-align: center; color: var(--faint); user-select: none; }
  .pr-line.hl-diff-add .pr-sign { color: var(--ok); }
  .pr-line.hl-diff-del .pr-sign { color: color-mix(in srgb, var(--error) 65%, var(--text)); }
  .pr-text { padding: 0 6px; }
  .pr-error { font-size: var(--type-hint); color: var(--error); }
</style>
