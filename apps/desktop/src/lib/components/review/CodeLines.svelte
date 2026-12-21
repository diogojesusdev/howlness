<script lang="ts">
/** A block of code in a card: the lines a suggestion replaces and its replacement, or a piece of related code. */
import { highlightLines } from '../../fileSnippet';

let { file, removed = null, added = null, plain = null, first = null }: {
  file: string;
  removed?: string[] | null;
  added?: string[] | null;
  plain?: string[] | null;
  /** The number of the first line, when it is known. */
  first?: number | null;
} = $props();

const side = (lines: string[] | null, kind: string, sign: string) => (lines?.length
  ? highlightLines(lines, file).map((html, index) => ({ kind, sign, html, line: first ? first + index : null })) : []);
const rows = $derived([...side(removed, 'del', '−'), ...side(added, 'add', '+'), ...side(plain, 'ctx', '')]);
</script>

<div class="rv-code hl-syntax">
  {#each rows as row, index (index)}
    <div class={`rv-line ${row.kind}`}><span class="rv-num">{row.line ?? ''}</span><span class="rv-sign">{row.sign}</span><span class="rv-text">{@html row.html}</span></div>
  {/each}
</div>
