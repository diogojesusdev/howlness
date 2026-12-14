<script lang="ts">
import type { PrCommentItem } from '@howlness/protocol';
import Chip from '../ui/Chip.svelte';
import Icon from '../components/Icon.svelte';
import Markdown from '../components/Markdown.svelte';
import IconButton from '../ui/IconButton.svelte';
import { openExternal } from '../shell';
import { HANDLED_LABELS, sortComments, userLabel } from '../sourceControl';

/** Every review comment of one pull request, grouped as open, handled and resolved. Read-only: replies stay in Source control. */
let { label, items, onClose }: { label: string; items: PrCommentItem[]; onClose: () => void } = $props();

const sorted = $derived(sortComments(items));
const groups = $derived([
  { key: 'open', title: 'Open', hint: 'not answered yet', list: sorted.filter((item) => !item.handledBy) },
  { key: 'handled', title: 'Handled', hint: 'answered, but still unresolved', list: sorted.filter((item) => item.handledBy && !item.resolved) },
  { key: 'resolved', title: 'Resolved', hint: 'closed on GitHub', list: sorted.filter((item) => item.resolved) },
]);
const where = (item: PrCommentItem) => (item.kind === 'thread' ? `${item.path ?? '?'}${item.line ? `:${item.line}` : ''}` : 'Conversation');
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onClose(); }} />

<div class="hl-modal-backdrop" role="presentation" onclick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
  <div class="hl-modal pcm" role="dialog" aria-modal="true" aria-label={`Review comments of ${label}`}>
    <header class="hl-modal-head">
      <span><Icon name="message-square" size={14} /> Review comments · {label}</span>
      <IconButton icon="x" label="Close" onclick={onClose} />
    </header>
    <div class="hl-modal-body pcm-body">
      {#if items.length === 0}
        <p class="ws-faint small">No comments.</p>
      {/if}
      {#each groups as group (group.key)}
        {#if group.list.length}
          <section>
            <h4 class="pcm-h">{group.title} <span class="ws-faint">({group.list.length}) · {group.hint}</span></h4>
            {#each group.list as item (item.id)}
              <article class="pcm-item" class:dim={group.key === 'resolved'}>
                <div class="pcm-meta">
                  <code>{where(item)}</code>
                  {#if item.outdated}<Chip>outdated</Chip>{/if}
                  {#if item.handledBy && !item.resolved}<Chip tone="ok">{HANDLED_LABELS[item.handledBy]}</Chip>{/if}
                  <span class="grow"></span>
                  {#if item.url}<button type="button" class="pcm-link" onclick={() => void openExternal(item.url!)}>GitHub</button>{/if}
                </div>
                <div class="pcm-msg">
                  <div class="pcm-who">{userLabel(item.author, item.authorName)} <span class="ws-faint">{when(item.createdAt)}</span></div>
                  <Markdown text={item.body} />
                </div>
                {#each item.messages as message, index (index)}
                  <div class="pcm-msg pcm-reply">
                    <div class="pcm-who">{userLabel(message.author, message.authorName)} <span class="ws-faint">{when(message.createdAt)}</span></div>
                    <Markdown text={message.body} />
                  </div>
                {/each}
              </article>
            {/each}
          </section>
        {/if}
      {/each}
    </div>
  </div>
</div>

<style>
  .pcm { width: min(760px, 94vw); max-height: 86vh; display: flex; flex-direction: column; }
  .pcm-body { overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
  .pcm-h { margin: 0 0 6px; font-size: 12.5px; }
  .pcm-item { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
  .pcm-item.dim { opacity: 0.75; }
  .pcm-meta { display: flex; align-items: center; gap: 6px; font-size: 11.5px; margin-bottom: 6px; }
  .pcm-meta code { overflow-wrap: anywhere; }
  .pcm-link { background: none; border: 0; color: var(--primary); cursor: pointer; font-size: 11.5px; }
  .pcm-who { font-size: 11.5px; font-weight: 600; margin-bottom: 2px; }
  .pcm-msg { font-size: 12.5px; }
  .pcm-reply { margin-top: 8px; padding-left: 10px; border-left: 2px solid var(--border); }
</style>
