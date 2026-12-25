<script lang="ts">
import type { AttachmentRef, TimelineItem } from '@howlness/protocol';
import type { IconName } from '../icons';
import { fmtDuration } from '../format';
import { chatStore } from '../store.svelte';
const store = chatStore();
import { toolSessions } from '../related';
import { toolTarget } from '../toolTarget';
import { openInternal } from '../openInternal';
import IconButton from '../ui/IconButton.svelte';
import { toolFolds } from '../foldState.svelte';
import { mcpParts, planToolText, todoLines, toolArgText, toolDisplayName, toolFailure, toolOutcome, toolRowText, toolRowTitle } from '../toolText';
import Icon from './Icon.svelte';
import ImagePreview from './ImagePreview.svelte';
import RelatedSessions from './RelatedSessions.svelte';
import Spinner from './Spinner.svelte';

/** `root` is the session's own folder: the row drops it rather than repeating it in every line. */
let { item, root = '' }: { item: Extract<TimelineItem, { kind: 'tool' }>; root?: string } = $props();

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

const argText = $derived(toolArgText(item.args));

/** The whole line, for the tooltip; the row shows it without the root and with long paths cut through the middle. */
const fullTitle = $derived(toolRowTitle(item.title, item.args));
const planText = $derived(planToolText(item.name, item.args));
const shownTitle = $derived(planText ?? toolRowText(item.title, item.args, root));
/** What the call came to, at the end of its row. */
const outcome = $derived(toolOutcome(item.name, item.ok, item.resultText));
/** A todo_write call's steps, drawn as the checklist the agent wrote instead of its raw arguments. */
const steps = $derived(item.name === 'todo_write' ? todoLines(item.args) : []);
const displayName = $derived(toolDisplayName(item.name));
const mcp = $derived(mcpParts(item.name));
const pending = $derived(item.ok === undefined && !item.resultText);
/** Why the call failed; null while it did not. */
const failure = $derived(toolFailure(item.ok, item.resultText));
/** Left column: the todo checklist or the call's arguments. Right column: the result, or the running note. */
const hasInput = $derived(steps.length > 0 || !!argText);
const hasOutput = $derived(!!item.resultText || pending || failure !== null);
/** The sessions a session tool names, as cards that open them: start, message, wait for, read… */
const touched = $derived(toolSessions(item));
/** The file or artifact the call worked on, as a button that goes there. */
const place = $derived(toolTarget(item, root));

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

<details class="hl-tool" class:pending {open} ontoggle={(event) => toolFolds.set(item.id, event.currentTarget.open)}>
  <summary title={fullTitle || undefined}>
    <span class="hl-tool-name"><Icon name={kindIcon} size={13} />{#if mcp} <span class="hl-tool-mcp">MCP</span> {mcp.server} · {mcp.tool}{:else} {displayName}{/if}</span>
    <span class="hl-tool-title">{shownTitle}</span>
    {#if outcome}<span class={`hl-tool-outcome ${item.ok === false ? 'bad' : ''}`} title={item.ok === false ? 'Why it failed' : 'What it came to'}>{outcome}</span>{/if}
    {#if item.images?.length}<span class="hl-tool-shot" title="screenshot"><Icon name="image" size={12} /></span>{/if}
    {#if pending}<Spinner size={11} />
    {:else if item.ok === true}<span class="hl-tool-ok" title="done"><Icon name="check" size={13} /></span>
    {:else if item.ok === false}<span class="hl-tool-bad" title="failed"><Icon name="x" size={13} /></span>{/if}
    {#if pending}<span class="ws-faint small hl-tool-elapsed" title="running for">{fmtDuration(elapsedMs)}</span>
    {:else if item.durationMs}<span class="ws-faint small">{fmtDuration(item.durationMs)}</span>{/if}
    {#if place}
      <IconButton class="hl-tool-goto" icon={place.icon} size="sm" label={`Go to ${place.label}`}
        onclick={(event) => { event.preventDefault(); event.stopPropagation(); openInternal(place.target); }} />
    {/if}
  </summary>
  <div class="hl-tool-body">
    {#if hasInput || hasOutput}
      <!-- Input on the left, output on the right; stacks at narrow widths. Images stay below the split. -->
      <div class="hl-tool-split" class:single={!(hasInput && hasOutput)}>
        {#if hasInput}
          <div class="hl-tool-col hl-tool-input">
            {#if steps.length > 0}
              <div class="ws-block-label">Todo list</div>
              <ul class="hl-tool-steps">
                {#each steps as step, index (index)}
                  <li class={step.status}><span class="hl-tool-step-mark" aria-hidden="true"><Icon name={step.status === 'completed' ? 'circle-check' : step.status === 'in_progress' ? 'circle-dot' : 'circle-dashed'} size={12} /></span>{step.content}</li>
                {/each}
              </ul>
            {:else}
              <div class="ws-block-label">Call</div>
              <pre class="hl-tool-args">{argText}</pre>
            {/if}
          </div>
        {/if}
        {#if hasOutput}
          <div class="hl-tool-col hl-tool-output">
            {#if failure !== null}
              <div class="ws-block-label hl-tool-error-label">Error</div>
              <pre class="hl-tool-result hl-tool-error" role="alert">{failure.length > 20000 ? `${failure.slice(0, 20000)}\n…[truncated]` : failure}</pre>
            {:else if item.resultText}
              <div class="ws-block-label">Result</div>
              <pre class="hl-tool-result">{item.resultText.length > 20000 ? `${item.resultText.slice(0, 20000)}\n…[truncated]` : item.resultText}</pre>
            {:else}
              <span class="ws-faint small hl-tool-running"><Spinner size={10} /> running… {fmtDuration(elapsedMs)}</span>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
    {#if item.images?.length}
      <div class="ws-block-label">Image{item.images.length > 1 ? 's' : ''}</div>
      <div class="hl-tool-images">
        {#each item.images as image (image.id)}
          <button type="button" class="hl-tool-image" title={`${image.name} — click to view full screen`} aria-label={`View ${image.name} full screen`}
            onclick={() => (preview = { id: image.id, name: image.name, mime: 'image/png', size: 0, kind: 'image' })}>
            <img src={store.api.attachmentUrl(image.id)} alt={image.name} loading="lazy" />
          </button>
        {/each}
      </div>
    {/if}
  </div>
</details>
{#if touched}
  <div class="hl-tool-sessions"><RelatedSessions refs={touched.ids.map((id) => ({ id }))} compact /></div>
{/if}
<ImagePreview file={preview} onClose={() => (preview = null)} />

<style>
  .hl-tool.pending { margin-left: -2px; border-left: 2px solid var(--primary); }
  .hl-tool-sessions { margin: -1px 0 2px 14px; }
  /* The go-to control sits in the row itself, small, so a call costs no extra line. */
  .hl-tool :global(.hl-tool-goto) { flex: none; width: 18px; height: 18px; min-width: 0; padding: 0; margin: -2px 0; }
  .hl-tool-name { display: inline-flex; align-items: center; gap: 5px; }
  .hl-tool-mcp { font-size: var(--type-micro); font-weight: 600; padding: 0 4px; border-radius: 3px; background: var(--ws-bg-3, rgba(127, 127, 127, 0.18)); }
  .hl-tool-ok, .hl-tool-bad { display: inline-flex; align-items: center; }
  .hl-tool-outcome { flex: none; max-width: 28ch; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-hint); color: var(--faint); }
  .hl-tool-outcome.bad { color: var(--error); }
  .hl-tool-error-label { color: var(--error); }
  .hl-tool-error { color: var(--error); border-color: var(--error); }
  .hl-tool-steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 1px; font-size: var(--type-hint); }
  .hl-tool-steps li { display: flex; gap: 6px; color: var(--muted); }
  .hl-tool-steps li.in_progress { color: var(--accent); }
  .hl-tool-steps li.completed { color: var(--faint); text-decoration: line-through; }
  .hl-tool-step-mark { flex: none; width: 10px; text-align: center; }
  .hl-tool-running { display: inline-flex; align-items: center; gap: 6px; }
  .hl-tool-elapsed { font-variant-numeric: tabular-nums; }
  .hl-tool-shot { display: inline-flex; align-items: center; color: var(--muted); }
  .hl-tool-images { display: flex; flex-wrap: wrap; gap: 8px; padding: 2px 0 4px; }
  .hl-tool-image { display: block; line-height: 0; padding: 0; background: none; border: 1px solid var(--border-strong); cursor: zoom-in; }
  .hl-tool-image:hover, .hl-tool-image:focus-visible { border-color: var(--primary); }
  .hl-tool-images img { display: block; max-width: 100%; max-height: 260px; width: auto; height: auto; }
</style>
