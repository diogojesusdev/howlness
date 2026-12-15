<script lang="ts">
/**
 * What the open session used besides its own tools, as one compact chip in the session header: an icon and the number
 * of skills, CLI tools and MCP servers together. Its popover lists each section that has something, with when and how
 * often, and the exact time on hover. The popover is drawn in a fixed layer, so the one-line header cannot clip it.
 */
import type { SessionSummary, SessionUsage } from '@howlness/protocol';
import { fmtTime } from '../format';
import { store } from '../store.svelte';
import Button from '../ui/Button.svelte';
import { floating } from '../ui/floating';
import Menu from '../ui/Menu.svelte';
import { entryRows, skillRows, summaryUsageTotal } from '../usageRows';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { session }: { session: SessionSummary } = $props();

const total = $derived(summaryUsageTotal(session));
let open = $state(false);
let busy = $state(false);
let usage = $state<SessionUsage | null>(null);

const skills = $derived(usage ? skillRows(usage.skills) : []);
const clis = $derived(usage ? entryRows(usage.cli) : []);
const mcps = $derived(usage ? entryRows(usage.mcp) : []);

const exact = (at: string) => new Date(at).toLocaleString();
const ago = (at: string) => {
  const text = fmtTime(at);
  return text === 'now' || text.includes('/') ? text : `${text} ago`;
};

async function toggle() {
  if (open) {
    open = false;
    return;
  }
  open = true;
  busy = true;
  try {
    usage = await store.sessionUsage(session.id);
  } catch (error) {
    store.toast('error', error instanceof Error ? error.message : String(error));
    open = false;
  } finally {
    busy = false;
  }
}

/**
 * Another session, or leaving it, closes the popover. Keyed on the id alone: every update of the session (a log line,
 * a state change) hands a new summary object, and reading `session.id` here directly closed the popover under the mouse.
 */
const sessionId = $derived(session.id);
let shownFor: string | null = null;
$effect(() => {
  const id = sessionId;
  if (shownFor === id) return;
  shownFor = id;
  open = false;
  usage = null;
});
</script>

<svelte:window
  onclick={(event) => { if (open && !(event.target as HTMLElement | null)?.closest('.hl-usage-wrap, .hl-usage-layer')) open = false; }}
  onkeydown={(event) => { if (open && event.key === 'Escape') open = false; }} />

{#if total > 0}
  <span class="ws-head-menu hl-usage-wrap">
    <Button quiet size="sm" title={`Skills, CLI tools and MCP servers this session used (${total})`} aria-expanded={open} onclick={toggle}>
      <Icon name="sparkles" size={12} /><span class="hl-usage-count">{total}</span>
    </Button>
    {#if open}
      <div class="hl-usage-layer" use:floating={{ align: 'end', maxHeight: 420 }}>
      <Menu class="hl-usage-pop" role="dialog" aria-label="What this session used">
        {#if busy}
          <div class="hl-usage-empty"><Spinner size={11} /> Loading…</div>
        {:else}
          {#if skills.length}
            <div class="hl-usage-head">Skills</div>
            {#each skills as row (row.name)}
              <div class="hl-usage-row" title={`${row.name}: ${row.how === 'picked' ? 'picked for the session' : 'opened by the agent'}, first ${exact(row.first)}, last ${exact(row.last)}`}>
                <span class="hl-usage-name">{row.name}</span>
                <span class="hl-usage-tag">{row.how}</span>
                <span class="hl-usage-n">×{row.count}</span>
                <span class="hl-usage-time" title={exact(row.last)}>{ago(row.last)}</span>
              </div>
            {/each}
          {/if}
          {#if clis.length}
            <div class="hl-usage-head">CLI tools</div>
            {#each clis as entry (`${entry.name}|${entry.detail}|${entry.outcome}`)}
              <div class="hl-usage-row" class:refused={entry.outcome === 'refused'} title={`${entry.name} ${entry.detail}: ${entry.outcome ?? 'allowed'} in ${entry.mode ?? 'its'} mode, first ${exact(entry.first)}, last ${exact(entry.last)}`}>
                <span class="hl-usage-name">{entry.name} {entry.detail}</span>
                <span class="hl-usage-tag">{entry.mode ?? ''}</span>
                <span class="hl-usage-tag hl-usage-outcome" class:bad={entry.outcome === 'refused'}>{entry.outcome ?? 'allowed'}</span>
                <span class="hl-usage-n">×{entry.count}</span>
                <span class="hl-usage-time" title={exact(entry.last)}>{ago(entry.last)}</span>
              </div>
            {/each}
          {/if}
          {#if mcps.length}
            <div class="hl-usage-head">MCP servers</div>
            {#each mcps as entry (entry.name)}
              <div class="hl-usage-row" title={`${entry.name}: last tool ${entry.detail}, first ${exact(entry.first)}, last ${exact(entry.last)}`}>
                <span class="hl-usage-name">{entry.name}</span>
                <span class="hl-usage-tag">{entry.detail}</span>
                <span class="hl-usage-n">×{entry.count}</span>
                <span class="hl-usage-time" title={exact(entry.last)}>{ago(entry.last)}</span>
              </div>
            {/each}
          {/if}
          {#if !skills.length && !clis.length && !mcps.length}
            <div class="hl-usage-empty">Nothing recorded yet.</div>
          {/if}
        {/if}
      </Menu>
      </div>
    {/if}
  </span>
{/if}

<style>
  /* The count reads like the quiet chips beside it: the button keeps its height and its target, and only its
     horizontal padding shrinks to sit in the same rhythm as the branch and cost text. */
  .hl-usage-wrap > :global(button) { padding-inline: 5px; }
  .hl-usage-layer { position: fixed; z-index: 1000; min-width: 280px; max-width: min(460px, calc(100vw - 16px)); overflow-y: auto; }
  .hl-usage-layer :global(.hl-usage-pop) { position: static; width: auto; min-width: 0; max-width: none; margin: 0; padding: 4px 0; }
  .hl-usage-count { font: 11.5px var(--mono); }
  .hl-usage-head { padding: 6px 10px 2px; color: var(--faint); font: 600 10px var(--mono); text-transform: uppercase; letter-spacing: .06em; }
  .hl-usage-row { display: flex; align-items: baseline; gap: 8px; padding: 3px 10px; font-size: 12.5px; }
  .hl-usage-name { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-usage-tag { flex: none; color: var(--muted); font: 10.5px var(--mono); }
  .hl-usage-outcome { color: var(--ok); }
  .hl-usage-outcome.bad, .hl-usage-row.refused .hl-usage-name { color: var(--error); }
  .hl-usage-n { flex: none; color: var(--muted); font: 11px var(--mono); }
  .hl-usage-time { flex: none; min-width: 52px; text-align: right; color: var(--faint); font: 11px var(--mono); }
  .hl-usage-empty { display: flex; align-items: center; gap: 6px; padding: 6px 10px; color: var(--muted); font-size: 12px; }
</style>
