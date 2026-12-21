<script lang="ts">
  import type { RichBlock } from '../../rich';
  import Icon from '../Icon.svelte';
  import { fileFind } from '../../fileFind.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, tail = null }: { block: RichBlock; tail?: ReplyTail | null } = $props();

  interface Line {
    text: string;
    kind: 'add' | 'del' | 'hunk' | 'context' | 'meta';
  }

  const lines = $derived.by<Line[]>(() => block.body.split(/\r?\n/).map((text) => ({
    text,
    kind: text.startsWith('+') && !text.startsWith('+++')
      ? 'add'
      : text.startsWith('-') && !text.startsWith('---')
        ? 'del'
        : text.startsWith('@@')
          ? 'hunk'
          : text.startsWith('diff ') || text.startsWith('index ') || text.startsWith('---') || text.startsWith('+++')
            ? 'meta'
            : 'context',
  })));

  const added = $derived(lines.filter((line) => line.kind === 'add').length);
  const removed = $derived(lines.filter((line) => line.kind === 'del').length);
</script>

<div class="rich" use:fileFind={{ key: block.meta.file ?? block.meta.title, content: '.rich-difflines' }}>
  <div class="rich-head">
    <Icon name="git-commit" size={13} />
    <span class="rich-title">{block.meta.title ?? block.meta.file ?? 'Diff'}</span>
    {#if block.meta.file}<span class="rich-chip">{block.meta.file}</span>{/if}
    <span class="rich-added">+{added}</span>
    <span class="rich-removed">−{removed}</span>
    <RichTime {tail} />
  </div>
  {#if block.meta.why}<div class="rich-why">{block.meta.why}</div>{/if}
  <div class="rich-difflines">
    {#each lines as line, index (index)}
      <div class="rich-diffline {line.kind}">{line.text || ' '}</div>
    {/each}
  </div>
</div>
