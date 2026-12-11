<script lang="ts">
import Button from '../../ui/Button.svelte';
  import { api } from '../../api';
  import { parseFileRange, sliceLines, type RichBlock } from '../../rich';
  import Icon from '../Icon.svelte';
  import Markdown from '../Markdown.svelte';
  import Spinner from '../Spinner.svelte';

  let { block, sessionId = null }: { block: RichBlock; sessionId?: string | null } = $props();

  let loaded = $state<string | null>(null);
  let loading = $state(false);
  let failed = $state<string | null>(null);

  const range = $derived(block.meta.file ? parseFileRange(block.meta.file) : null);
  const title = $derived(block.meta.title ?? (range?.path.split('/').pop() ?? 'Code'));
  const body = $derived(loaded ?? block.body);

  async function loadFile() {
    if (!range || !sessionId) return;
    loading = true;
    failed = null;
    try {
      const file = await api.get<{ content: string; binary: boolean }>(`/api/sessions/${sessionId}/file?path=${encodeURIComponent(range.path)}`);
      if (file.binary) throw new Error('binary file');
      loaded = sliceLines(file.content, range.from, range.to);
    } catch (error) {
      failed = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }
</script>

<div class="rich">
  <div class="rich-head">
    <span class="rich-head-ico"><Icon name="file-code" size={13} /></span>
    <span class="rich-title">{title}</span>
    {#if block.meta.lang}<span class="rich-lang">{block.meta.lang}</span>{/if}
    {#if range}<span class="rich-chip">{range.path}{range.from ? `:${range.from}${range.to ? `-${range.to}` : ''}` : ''}</span>{/if}
    {#if !body && range}
      <Button size="sm" class={`rich-load ${loading ? 'is-busy' : ''}`} disabled={loading || !sessionId} onclick={loadFile} title="Read the file from the session's folder">
        {#if loading}<Spinner size={11} />{:else}<Icon name="eye" size={12} />{/if}
        {loading ? 'Loading…' : 'Show'}
      </Button>
    {/if}
  </div>
  {#if block.meta.why}<div class="rich-why">{block.meta.why}</div>{/if}
  {#if failed}<div class="rich-error">{failed}</div>{/if}
  {#if body}
    <Markdown text={`\`\`\`${block.meta.lang ?? ''}\n${body}\n\`\`\``} />
  {/if}
</div>

<style>
  :global(.rich-load) { margin-left: auto; }
  .rich-head-ico { color: var(--faint); }
</style>
