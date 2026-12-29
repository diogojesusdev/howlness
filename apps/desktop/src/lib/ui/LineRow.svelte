<script lang="ts">
/**
 * One line of a `LineList`: a leading mark (`lead`), an optional chip (`badge`, e.g. a session's stage), a bold title, a muted hint that gives way before the title does,
 * and a faint tag at the right end (where it runs, how it relates). The whole line is one button. `pressed` makes it
 * a toggle (a picked row gets the amber frame and opens to its whole hint, and `extra` draws under it); leave it
 * unset for a row that just opens something. `tone` colours the hint: `running`, `needs` or `error`.
 */
import type { Snippet } from 'svelte';

let { title, hint = '', tag = '', tone = '', pressed, disabled = false, tip = '', lead, badge, extra, onclick }: {
  title: string;
  hint?: string;
  tag?: string;
  tone?: string;
  /** Set for a row that can be picked; unset for a plain action row. */
  pressed?: boolean;
  disabled?: boolean;
  /** Hover text: everything the line leaves out. */
  tip?: string;
  lead?: Snippet;
  /** A chip drawn before the title (a session's stage); the title may be empty when the chip says it all. */
  badge?: Snippet;
  /** What a picked row shows under its line. */
  extra?: Snippet;
  onclick?: () => void;
} = $props();

const on = $derived(pressed === true);
</script>

<div class="ln-row" class:on>
  <button type="button" class="ln-pick" aria-pressed={pressed} {disabled} data-tip={tip || undefined} {onclick}>
    {#if lead}<span class="ln-lead">{@render lead()}</span>{/if}
    <span class="ln-text">
      {#if badge}<span class="ln-badge">{@render badge()}</span>{/if}
      {#if title}<span class="ln-title">{title}</span>{/if}
      {#if hint}<span class={`ln-hint ${tone}`.trim()}>{hint}</span>{/if}
    </span>
    {#if tag}<span class="ln-tag">{tag}</span>{/if}
  </button>
  {#if on}{@render extra?.()}{/if}
</div>

<style>
  .ln-row { min-width: 0; border: 1px solid transparent; }
  .ln-row.on { border-color: color-mix(in srgb, var(--primary) 55%, transparent); background: color-mix(in srgb, var(--primary) 8%, transparent); }
  .ln-pick {
    display: flex; align-items: center; gap: 6px; width: 100%; padding: 2px 6px;
    border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
  }
  .ln-row.on .ln-pick { align-items: flex-start; }
  .ln-pick:hover:not(:disabled) { background: color-mix(in srgb, var(--text-bright) 4%, transparent); }
  .ln-pick:disabled { opacity: .55; cursor: default; }
  .ln-pick:focus-visible { outline: 1px solid var(--accent); outline-offset: -1px; }
  .ln-lead { flex: none; display: grid; place-items: center; min-width: 12px; color: var(--muted); }
  .ln-row.on .ln-lead { color: var(--accent); margin-top: 2px; }
  /* Title and hint share the line; the hint gives way (and ends in an ellipsis) before the title does. */
  .ln-text { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 8px; }
  .ln-row.on .ln-text { flex-wrap: wrap; gap: 0 8px; }
  .ln-title { flex: 0 1 auto; min-width: 0; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); font-weight: 600; line-height: 1.4; }
  .ln-title:only-child { max-width: 100%; }
  .ln-badge { flex: none; display: inline-flex; align-self: center; }
  .ln-hint { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); font-size: var(--type-micro); line-height: 1.4; }
  .ln-hint.running { color: var(--running); }
  .ln-hint.needs { color: var(--warn); }
  .ln-hint.error { color: var(--error); }
  .ln-row.on .ln-title { max-width: none; white-space: normal; }
  .ln-row.on .ln-hint { flex: 1 1 100%; white-space: normal; }
  .ln-tag {
    flex: none; max-width: 30%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--faint); font: var(--type-micro) var(--sans);
  }
</style>
