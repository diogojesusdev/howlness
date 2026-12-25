<script lang="ts">
import Loading from '../../ui/Loading.svelte';
import Button from '../../ui/Button.svelte';
  import { parseFileRange, type RichBlock } from '../../rich';
  import { readSnippet, type Snippet } from '../../fileSnippet';
  import { codeFileUrl } from '../../codeFiles';
  import { chatStore } from '../../store.svelte';
const store = chatStore();
  import { openInternal } from '../../openInternal';
  import FileSnippet from '../FileSnippet.svelte';
  import Icon from '../Icon.svelte';
  import Markdown from '../Markdown.svelte';
  import { fileFind } from '../../fileFind.svelte';
  import type { ReplyTail } from '../../replyTime';
  import RichTime from './RichTime.svelte';

  let { block, sessionId = null, tail = null }: { block: RichBlock; sessionId?: string | null; tail?: ReplyTail | null } = $props();

  /** A file block shows its lines right away; past this many it starts folded. */
  const FOLD_AT = 12;
  let snippet = $state<Snippet | null>(null);
  let expanded = $state(false);

  const range = $derived(block.meta.file ? parseFileRange(block.meta.file) : null);
  const title = $derived(block.meta.title ?? (range?.path.split('/').pop() ?? 'Code'));
  const fromFile = $derived(!!range && !block.body.trim());

  $effect(() => {
    if (!fromFile || !range || !sessionId) return;
    const target = range;
    let live = true;
    void readSnippet(`/api/sessions/${encodeURIComponent(sessionId)}`, target.path, target.from, target.to, codeFileUrl(store.session(sessionId)?.scopeId, sessionId)).then((read) => { if (live) snippet = read; });
    return () => { live = false; };
  });

  const folded = $derived(snippet?.status === 'ok' && snippet.lines.length > FOLD_AT && !expanded);
</script>

<div class="rich" use:fileFind={{ key: block.meta.file ?? title, content: '.rich-snip, .hl-prose', onopen: () => (expanded = true) }}>
  <div class="rich-head">
    <span class="rich-head-ico"><Icon name="file-code" size={13} /></span>
    <span class="rich-title">{title}</span>
    {#if block.meta.lang}<span class="rich-lang">{block.meta.lang}</span>{/if}
    {#if range}<span class="rich-chip">{range.path}{range.from ? `:${range.from}${range.to ? `-${range.to}` : ''}` : ''}</span>{/if}
    {#if range}
      <Button size="sm" class="rich-load" title="Open the file in the Files tab at these lines" onclick={() => openInternal({ kind: 'file', path: range.path, from: range.from, to: range.to })}>
        <Icon name="file-code" size={12} />Open in Files
      </Button>
    {/if}
    <RichTime {tail} />
  </div>
  {#if block.meta.why}<div class="rich-why">{block.meta.why}</div>{/if}
  {#if fromFile}
    {#if !snippet}
      <Loading what="the lines" />
    {:else if snippet.status === 'error'}
      <div class="rich-error">{snippet.message}</div>
    {:else}
      <div class="rich-snip" class:folded><FileSnippet {snippet} limit={folded ? FOLD_AT : null} /></div>
      {#if snippet.lines.length > FOLD_AT}
        <button type="button" class="rich-fold" onclick={() => (expanded = !expanded)}>
          <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={12} />{expanded ? 'Show fewer lines' : `Show all ${snippet.lines.length} lines`}
        </button>
      {/if}
    {/if}
  {:else if block.body}
    <Markdown text={`\`\`\`${block.meta.lang ?? ''}\n${block.body}\n\`\`\``} />
  {/if}
</div>

<style>
  :global(.rich-load) { margin-left: auto; }
  .rich-head-ico { color: var(--faint); }
  .rich-snip { max-height: 480px; overflow: auto; }
  .rich-fold { display: flex; align-items: center; gap: 5px; width: 100%; padding: 3px 10px; border: 0; border-top: 1px solid var(--border); background: transparent; color: var(--muted); font: var(--type-hint) var(--sans); cursor: pointer; }
  .rich-fold:hover { color: var(--text); }
</style>
