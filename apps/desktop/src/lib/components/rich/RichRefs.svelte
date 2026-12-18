<script lang="ts">
import Button from '../../ui/Button.svelte';
  import { parseRefs, type RefItem } from '../../internalLinks';
  import { openInternal } from '../../openInternal';
  import { store } from '../../store.svelte';
  import Icon from '../Icon.svelte';
  import type { RichBlock } from '../../rich';
  import RichTime from './RichTime.svelte';

  let { block, durationMs = null }: { block: RichBlock; durationMs?: number | null } = $props();
  const items = $derived(parseRefs(block.body));

  function hint(item: RefItem): string {
    const target = item.target;
    if (target.kind === 'file') return `${target.path}${target.from ? `:${target.from}${target.to ? `-${target.to}` : ''}` : ''}`;
    if (target.kind === 'session') return store.session(target.id)?.title ?? 'session';
    if (target.kind === 'pr') return `${target.repo}#${target.number}`;
    if (target.kind === 'jira') return target.key;
    if (target.kind === 'task') return `task ${target.id}`;
    if (target.kind === 'settings') return `${target.level === 'app' ? 'Capabilities' : 'Workspace settings'} → ${target.section}${target.name ? ` → ${target.name}` : ''}`;
    return `change ${target.id}`;
  }
</script>

<div class="rich">
  {#if block.meta.title}<div class="rich-head"><span class="rich-title">{block.meta.title}</span><RichTime {durationMs} /></div>{/if}
  <div class="rich-refs">
    {#each items as item, index (index)}
      <Button title={item.target.kind === 'file' ? undefined : hint(item)} data-hl={item.target.kind === 'file' ? `howlness:file/${encodeURIComponent(item.target.path)}${item.target.from ? `#L${item.target.from}${item.target.to ? `-${item.target.to}` : ''}` : ''}` : undefined} onclick={() => openInternal(item.target)}>
        <Icon name={item.target.kind === 'file' ? 'file-code' : item.target.kind === 'session' ? 'bot' : item.target.kind === 'pr' ? 'git-pull-request' : item.target.kind === 'task' ? 'list-checks' : item.target.kind === 'jira' ? 'ticket' : item.target.kind === 'settings' ? 'sliders' : 'workflow'} size={12} />
        {item.label}
      </Button>
    {/each}
    {#if !block.meta.title}<RichTime {durationMs} />{/if}
  </div>
</div>

<style>
  .rich-refs { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; }
</style>
