<script lang="ts">
import type { AttachmentRef, TimelineItem } from '@howlness/protocol';
import type { IconName } from '../icons';
import { fmtDuration } from '../format';
import { api } from '../api';
import { toolSessions } from '../related';
import { toolFolds } from '../foldState.svelte';
import Icon from './Icon.svelte';
import ImagePreview from './ImagePreview.svelte';
import RelatedSessions from './RelatedSessions.svelte';
import Spinner from './Spinner.svelte';

let { item }: { item: Extract<TimelineItem, { kind: 'tool' }> } = $props();

// Open state lives outside this component, keyed by the tool call: streaming regroups the timeline and remounts
// cards, and an entry the reader opened must stay open.
const open = $derived(toolFolds.isOpen(item.id, false));
/** The tool image shown full screen. */
let preview = $state<AttachmentRef | null>(null);

// A screenshot is the point of the card: show it as soon as it arrives.
$effect(() => {
  if (item.images?.length && !toolFolds.has(item.id)) toolFolds.set(item.id, true);
});

const kindIcon = $derived.by((): IconName => {
  const name = item.name.toLowerCase();
  if (name.startsWith('mcp__')) return 'plug';
  if (name.startsWith('ui_')) return 'globe';
  if (name.includes('bash') || name.includes('shell') || name.includes('power')) return 'terminal';
  if (name.includes('read')) return 'file-text';
  if (name.includes('edit') || name.includes('write')) return 'pencil';
  if (name.includes('grep') || name.includes('find') || name.includes('ls')) return 'search';
  if (name.includes('task')) return 'git-fork';
  return 'wrench';
});

const argText = $derived.by(() => {
  if (item.args === undefined || item.args === null) return '';
  if (typeof item.args === 'string') return item.args;
  try {
    const value = item.args as Record<string, unknown>;
    if (typeof value.command === 'string') return value.command;
    if (typeof value.path === 'string') return value.path;
    if (typeof value.query === 'string') return value.query;
    if (typeof value.expression === 'string') return value.expression;
    return JSON.stringify(value, null, 2);
  } catch {
    return String(item.args);
  }
});

const summaryTitle = $derived(argText.split('\n')[0]?.slice(0, 160) ?? '');
const displayName = $derived.by(() => {
  if (!item.name.startsWith('mcp__')) return item.name;
  const [, server, ...tool] = item.name.split('__');
  return `${server ?? 'mcp'} · ${tool.join('__')}`;
});
const pending = $derived(item.ok === undefined && !item.resultText);
/** The sessions a session tool names, as cards that open them: start, message, wait for, read… */
const touched = $derived(toolSessions(item));

/** Ticks while the call runs so its elapsed time counts up live; `item.at` is when the call started. */
let now = $state(Date.now());
$effect(() => {
  if (!pending) return;
  now = Date.now();
  const timer = setInterval(() => (now = Date.now()), 250);
  return () => clearInterval(timer);
});
const elapsedMs = $derived.by(() => {
  const start = Date.parse(item.at);
  return Number.isFinite(start) ? Math.max(0, now - start) : 0;
});
</script>

<details class="hl-tool" {open} ontoggle={(event) => toolFolds.set(item.id, event.currentTarget.open)}>
  <summary>
    <span class="hl-tool-name"><Icon name={kindIcon} size={13} /> {displayName}</span>
    <span class="hl-tool-title">{item.title || summaryTitle}</span>
    {#if item.images?.length}<span class="hl-tool-shot" title="screenshot"><Icon name="image" size={12} /></span>{/if}
    {#if pending}<Spinner size={11} />
    {:else if item.ok === true}<span class="hl-tool-ok" title="done"><Icon name="check" size={13} /></span>
    {:else if item.ok === false}<span class="hl-tool-bad" title="failed"><Icon name="x" size={13} /></span>{/if}
    {#if pending}<span class="ws-faint small hl-tool-elapsed" title="running for">{fmtDuration(elapsedMs)}</span>
    {:else if item.durationMs}<span class="ws-faint small">{fmtDuration(item.durationMs)}</span>{/if}
  </summary>
  <div class="hl-tool-body">
    {#if argText}
      <div class="ws-block-label">Call</div>
      <pre class="hl-tool-args">{argText}</pre>
    {/if}
    {#if item.resultText}
      <div class="ws-block-label">Result</div>
      <pre class="hl-tool-result">{item.resultText.length > 20000 ? `${item.resultText.slice(0, 20000)}\n…[truncated]` : item.resultText}</pre>
    {:else if pending}
      <span class="ws-faint small hl-tool-running"><Spinner size={10} /> running… {fmtDuration(elapsedMs)}</span>
    {/if}
    {#if item.images?.length}
      <div class="ws-block-label">Image{item.images.length > 1 ? 's' : ''}</div>
      <div class="hl-tool-images">
        {#each item.images as image (image.id)}
          <button type="button" class="hl-tool-image" title={`${image.name} — click to view full screen`} aria-label={`View ${image.name} full screen`}
            onclick={() => (preview = { id: image.id, name: image.name, mime: 'image/png', size: 0, kind: 'image' })}>
            <img src={api.attachmentUrl(image.id)} alt={image.name} loading="lazy" />
          </button>
        {/each}
      </div>
    {/if}
  </div>
</details>
{#if touched}
  <div class="hl-tool-sessions"><RelatedSessions refs={touched.ids.map((id) => ({ id }))} note={touched.note} /></div>
{/if}
<ImagePreview file={preview} onClose={() => (preview = null)} />

<style>
  .hl-tool-sessions { margin: -2px 0 4px 14px; }
  .hl-tool-name { display: inline-flex; align-items: center; gap: 5px; }
  .hl-tool-ok, .hl-tool-bad { display: inline-flex; align-items: center; }
  .hl-tool-running { display: inline-flex; align-items: center; gap: 6px; }
  .hl-tool-elapsed { font-variant-numeric: tabular-nums; }
  .hl-tool-shot { display: inline-flex; align-items: center; color: var(--muted); }
  .hl-tool-images { display: flex; flex-wrap: wrap; gap: 8px; padding: 2px 0 4px; }
  .hl-tool-image { display: block; line-height: 0; padding: 0; background: none; border: 1px solid var(--border-strong); cursor: zoom-in; }
  .hl-tool-image:hover, .hl-tool-image:focus-visible { border-color: var(--primary); }
  .hl-tool-images img { display: block; max-width: 100%; max-height: 260px; width: auto; height: auto; }
</style>
