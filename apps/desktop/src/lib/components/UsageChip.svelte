<script lang="ts">
import EmptyState from '../ui/EmptyState.svelte';
import Loading from '../ui/Loading.svelte';
/**
 * What the open session used besides its own tools, as one compact chip in the session header: an icon and the number
 * of skills, CLI tools and MCP servers together. Its popover lists each section that has something, with when and how
 * often, the resource's source on a second dimmed line, and the exact time on hover. A clickable row opens that
 * resource in Customize. The popover is drawn in a fixed layer, so the one-line header cannot clip it.
 */
import type { SessionSummary, SessionUsage } from '@howlness/protocol';
import { tick } from 'svelte';
import { fmtTime } from '../format';
import { chatStore } from '../store.svelte';
const store = chatStore();
import Button from '../ui/Button.svelte';
import { floating } from '../ui/floating';
import Menu from '../ui/Menu.svelte';
import { entryRows, skillRows, summaryUsageTotal } from '../usageRows';
import { resourceOrigin, usageDestination, type UsageDestination, type UsageKind } from '../resourceOrigin';
import Icon from './Icon.svelte';

let { session }: { session: SessionSummary } = $props();

const total = $derived(summaryUsageTotal(session));
let open = $state(false);
let busy = $state(false);
let usage = $state<SessionUsage | null>(null);
let wrap = $state<HTMLElement | null>(null);
let layer = $state<HTMLElement | null>(null);

const skills = $derived(usage ? skillRows(usage.skills) : []);
const clis = $derived(usage ? entryRows(usage.cli) : []);
const mcps = $derived(usage ? entryRows(usage.mcp) : []);

const exact = (at: string) => new Date(at).toLocaleString();
const ago = (at: string) => {
  const text = fmtTime(at);
  return text === 'now' || text.includes('/') ? text : `${text} ago`;
};

/** Where a row teleports: only a resource still listed in Customize, or a CLI tool howlness gates. */
function destinationFor(kind: UsageKind, name: string): UsageDestination | null {
  const dest = usageDestination(kind, name);
  if (!dest) return null;
  if (kind === 'skill') {
    const listed = store.skills.some((skill) => skill.name === name)
      || (store.backend === 'copilot' && !!store.copilotCli?.available && store.copilotCli.skills.some((row) => row.name === name));
    return listed ? dest : null;
  }
  if (kind === 'mcp') {
    const listed = store.mcp.some((server) => server.name === name)
      || (store.backend === 'copilot' && !!store.copilotCli?.available && store.copilotCli.mcp.some((row) => row.name === name));
    return listed ? dest : null;
  }
  return dest;
}

function originForSkill(name: string): string | null {
  const skill = store.skills.find((entry) => entry.name === name);
  if (skill) return resourceOrigin({ kind: 'skill', origin: skill.origin, source: skill.source, path: skill.path, overridesBuiltin: skill.overridesBuiltin });
  const row = store.copilotCli?.skills.find((entry) => entry.name === name);
  if (row) return resourceOrigin({ kind: 'skill', origin: 'copilot', group: row.group, path: row.detail });
  return null;
}

function originForMcp(name: string): string | null {
  const server = store.mcp.find((entry) => entry.name === name);
  if (server) return resourceOrigin({ kind: 'mcp', origin: server.origin, source: server.source, preset: server.preset });
  const row = store.copilotCli?.mcp.find((entry) => entry.name === name);
  if (row) return resourceOrigin({ kind: 'mcp', origin: 'copilot', group: row.group, path: row.detail });
  return null;
}

function originForCli(name: string): string | null {
  return usageDestination('cli', name) ? resourceOrigin({ kind: 'cli', origin: 'builtin' }) : null;
}

function go(destination: UsageDestination): void {
  open = false;
  store.openSettings('app', destination.section, destination.name);
}

function close(returnFocus = false): void {
  if (!open) return;
  open = false;
  if (!returnFocus) return;
  void tick().then(() => wrap?.querySelector<HTMLButtonElement>('button')?.focus());
}

async function toggle() {
  if (open) {
    close();
    return;
  }
  open = true;
  busy = true;
  // The popup is lifted to the document body, after every page control: focus it so Tab enters its rows at once.
  void tick().then(() => layer?.focus());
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
  onclick={(event) => { if (open && !(event.target as HTMLElement | null)?.closest('.hl-usage-wrap, .hl-usage-layer')) close(); }}
  onkeydown={(event) => { if (open && event.key === 'Escape') close(true); }} />

{#if total > 0}
  <span class="ws-head-menu hl-usage-wrap" bind:this={wrap}>
    <Button quiet size="sm" title={`Skills, CLI tools and MCP servers this session used (${total})`} aria-expanded={open} onclick={toggle}>
      <Icon name="blocks" size={12} /><span class="hl-usage-count">{total}</span>
    </Button>
    {#if open}
      <div class="hl-usage-layer" role="presentation" tabindex="-1" bind:this={layer} use:floating={{ align: 'end', maxHeight: 420 }}>
      <Menu class="hl-usage-pop" role="dialog" aria-label="What this session used">
        {#if busy}
          <Loading what="the usage" />
        {:else}
          {#if skills.length}
            <div class="hl-usage-head">Skills</div>
            {#each skills as row (row.name)}
              {@const dest = destinationFor('skill', row.name)}
              {@const origin = originForSkill(row.name)}
              {@const tip = `${row.name}: ${row.how === 'picked' ? 'picked for the session' : 'opened by the agent'}, first ${exact(row.first)}, last ${exact(row.last)}`}
              <svelte:element this={dest ? 'button' : 'div'} type={dest ? 'button' : undefined}
                role={dest ? 'button' : undefined}
                class={`hl-usage-row${dest ? ' hl-usage-link' : ''}`}
                data-tip={dest ? `${tip} · Open in Customize` : tip}
                aria-label={dest ? `Open ${row.name} in Customize` : undefined}
                onclick={dest ? () => go(dest) : undefined}>
                <span class="hl-usage-main">
                  <span class="hl-usage-name">{row.name}</span>
                  {#if origin}<span class="hl-usage-origin">{origin}</span>{/if}
                </span>
                <span class="hl-usage-tag">{row.how}</span>
                <span class="hl-usage-n">×{row.count}</span>
                <span class="hl-usage-time" data-tip={exact(row.last)}>{ago(row.last)}</span>
              </svelte:element>
            {/each}
          {/if}
          {#if clis.length}
            <div class="hl-usage-head">CLI tools</div>
            {#each clis as entry (`${entry.name}|${entry.detail}|${entry.outcome}`)}
              {@const dest = destinationFor('cli', entry.name)}
              {@const origin = originForCli(entry.name)}
              {@const tip = `${entry.name} ${entry.detail}: ${entry.outcome ?? 'allowed'} in ${entry.mode ?? 'its'} mode, first ${exact(entry.first)}, last ${exact(entry.last)}`}
              <svelte:element this={dest ? 'button' : 'div'} type={dest ? 'button' : undefined}
                role={dest ? 'button' : undefined}
                class={`hl-usage-row${dest ? ' hl-usage-link' : ''}${entry.outcome === 'refused' ? ' refused' : ''}`}
                data-tip={dest ? `${tip} · Open in Customize` : tip}
                aria-label={dest ? `Open ${entry.name} in Customize` : undefined}
                onclick={dest ? () => go(dest) : undefined}>
                <span class="hl-usage-main">
                  <span class="hl-usage-name">{entry.name} {entry.detail}</span>
                  {#if origin}<span class="hl-usage-origin">{origin}</span>{/if}
                </span>
                <span class="hl-usage-tag">{entry.mode ?? ''}</span>
                <span class="hl-usage-tag hl-usage-outcome" class:bad={entry.outcome === 'refused'}>{entry.outcome ?? 'allowed'}</span>
                <span class="hl-usage-n">×{entry.count}</span>
                <span class="hl-usage-time" data-tip={exact(entry.last)}>{ago(entry.last)}</span>
              </svelte:element>
            {/each}
          {/if}
          {#if mcps.length}
            <div class="hl-usage-head">MCP servers</div>
            {#each mcps as entry (entry.name)}
              {@const dest = destinationFor('mcp', entry.name)}
              {@const origin = originForMcp(entry.name)}
              {@const tip = `${entry.name}: last tool ${entry.detail}, first ${exact(entry.first)}, last ${exact(entry.last)}`}
              <svelte:element this={dest ? 'button' : 'div'} type={dest ? 'button' : undefined}
                role={dest ? 'button' : undefined}
                class={`hl-usage-row${dest ? ' hl-usage-link' : ''}`}
                data-tip={dest ? `${tip} · Open in Customize` : tip}
                aria-label={dest ? `Open ${entry.name} in Customize` : undefined}
                onclick={dest ? () => go(dest) : undefined}>
                <span class="hl-usage-main">
                  <span class="hl-usage-name">{entry.name}</span>
                  {#if origin}<span class="hl-usage-origin">{origin}</span>{/if}
                </span>
                <span class="hl-usage-tag">{entry.detail}</span>
                <span class="hl-usage-n">×{entry.count}</span>
                <span class="hl-usage-time" data-tip={exact(entry.last)}>{ago(entry.last)}</span>
              </svelte:element>
            {/each}
          {/if}
          {#if !skills.length && !clis.length && !mcps.length}
            <EmptyState line>Nothing recorded yet.</EmptyState>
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
  .hl-usage-layer:focus { outline: none; }
  .hl-usage-layer :global(.hl-usage-pop) { position: static; width: auto; min-width: 0; max-width: none; margin: 0; padding: 4px 0; }
  .hl-usage-count { font: var(--type-code) var(--mono); }
  .hl-usage-head { padding: 6px 10px 2px; color: var(--faint); font: 600 var(--type-micro) var(--sans); }
  .hl-usage-row { display: flex; align-items: flex-start; gap: 8px; width: 100%; box-sizing: border-box; padding: 4px 10px; border: 0; border-radius: 0; background: transparent; color: var(--text); font: inherit; font-size: var(--type-hint); line-height: 1.25; text-align: left; }
  .hl-usage-link { cursor: pointer; transition: background .12s; }
  .hl-usage-link:hover { background: color-mix(in srgb, var(--text-bright) 8%, transparent); }
  .hl-usage-link:focus-visible { outline: 1px solid var(--primary); outline-offset: -1px; }
  .hl-usage-main { display: grid; gap: 1px; min-width: 0; flex: 1; }
  .hl-usage-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-usage-origin { padding-left: 10px; color: var(--faint); font: .82em var(--sans); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hl-usage-tag { flex: none; color: var(--muted); font: var(--type-micro) var(--sans); }
  .hl-usage-outcome { color: var(--ok); }
  .hl-usage-outcome.bad, .hl-usage-row.refused .hl-usage-name { color: var(--error); }
  .hl-usage-n { flex: none; color: var(--muted); font: var(--type-code) var(--mono); }
  .hl-usage-time { flex: none; min-width: 52px; text-align: right; color: var(--faint); font: var(--type-code) var(--mono); }
  .hl-usage-empty { display: flex; align-items: center; gap: 6px; padding: 6px 10px; color: var(--muted); font-size: var(--type-hint); }
</style>
