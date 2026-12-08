<script lang="ts">
import type { TimelineItem } from '@howlness/protocol';
import type { IconName } from '../icons';
import { fmtDuration } from '../format';
import Icon from './Icon.svelte';
import Spinner from './Spinner.svelte';

let { item }: { item: Extract<TimelineItem, { kind: 'tool' }> } = $props();

let open = $state(false);

const kindIcon = $derived.by((): IconName => {
  const name = item.name.toLowerCase();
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
    return JSON.stringify(value, null, 2);
  } catch {
    return String(item.args);
  }
});

const summaryTitle = $derived(argText.split('\n')[0]?.slice(0, 160) ?? '');
const pending = $derived(item.ok === undefined && !item.resultText);
</script>

<details class="hl-tool" bind:open>
  <summary>
    <span class="hl-tool-name"><Icon name={kindIcon} size={13} /> {item.name}</span>
    <span class="hl-tool-title">{item.title || summaryTitle}</span>
    {#if pending}<Spinner size={11} />
    {:else if item.ok === true}<span class="hl-tool-ok" title="done"><Icon name="check" size={13} /></span>
    {:else if item.ok === false}<span class="hl-tool-bad" title="failed"><Icon name="x" size={13} /></span>{/if}
    {#if item.durationMs}<span class="ws-faint small">{fmtDuration(item.durationMs)}</span>{/if}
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
      <span class="ws-faint small hl-tool-running"><Spinner size={10} /> running…</span>
    {/if}
  </div>
</details>

<style>
  .hl-tool-name { display: inline-flex; align-items: center; gap: 5px; }
  .hl-tool-ok, .hl-tool-bad { display: inline-flex; align-items: center; }
  .hl-tool-running { display: inline-flex; align-items: center; gap: 6px; }
</style>
