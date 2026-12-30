<script lang="ts">
import Button from '../../ui/Button.svelte';
  import { parseRefs, type RefItem } from '../../internalLinks';
  import { fileExists, type FileRefContext } from '../../fileExists.svelte';
  import { openInternal } from '../../openInternal';
  import { chatStore } from '../../store.svelte';
const store = chatStore();
  import Icon from '../Icon.svelte';
  import { railRepos } from '../../openspec/railRepos.svelte';
  import { sessionRefName } from '../../openspec/sessionRef';
  import type { RichBlock } from '../../rich';

  let { block }: { block: RichBlock } = $props();
  const items = $derived(parseRefs(block.body));
  const fileContext = $derived<FileRefContext>({ scopeId: store.scopeId, sessionId: store.sessionId, change: store.changeOfSession(store.sessionId) });
  // A file item is a button only when the file resolves to one that exists; a missing file stays plain text instead
  // of a button that can only fail. Unknown counts as missing, so it never shows as clickable before an answer.
  const drawn = $derived.by(() => {
    const seen = new Set<string>();
    const exists = fileExists.lookup(fileContext, seen);
    return { rows: items.map((item) => ({ item, clickable: item.target.kind !== 'file' || exists.has(item.target.path) })), seen };
  });

  $effect(() => {
    if (drawn.seen.size > 0) void fileExists.ensure(fileContext, drawn.seen);
  });

  function hint(item: RefItem): string {
    const target = item.target;
    if (target.kind === 'file') return `${target.path}${target.from ? `:${target.from}${target.to ? `-${target.to}` : ''}` : ''}`;
    if (target.kind === 'session') {
      const found = store.session(target.id);
      return found ? sessionRefName(found, { from: store.changeOfSession(store.sessionId), names: found.openspec?.change ? railRepos.names(store.sessionIndex.changeHome(found) ?? found.scopeId, found.openspec.change) : null }).text : 'session';
    }
    if (target.kind === 'pr') return `${target.repo}#${target.number}`;
    if (target.kind === 'jira') return target.key;
    if (target.kind === 'task') return `task ${target.id}`;
    if (target.kind === 'settings') return `${target.level === 'app' ? 'Settings' : 'Workspace settings'} → ${target.section}${target.name ? ` → ${target.name}` : ''}`;
    return `change ${target.id}`;
  }
</script>

<div class="rich">
  <div class="rich-head"><span class="rich-title">{block.meta.title || 'References'}</span></div>
  <div class="rich-refs">
    {#each drawn.rows as row, index (index)}
      {@const item = row.item}
      {#if row.clickable}
        <Button title={item.target.kind === 'file' ? undefined : hint(item)} data-hl={item.target.kind === 'file' ? `howlness:file/${encodeURIComponent(item.target.path)}${item.target.from ? `#L${item.target.from}${item.target.to ? `-${item.target.to}` : ''}` : ''}` : undefined} onclick={() => openInternal(item.target)}>
          <Icon name={item.target.kind === 'file' ? 'file-code' : item.target.kind === 'session' ? 'bot' : item.target.kind === 'pr' ? 'git-pull-request' : item.target.kind === 'task' ? 'list-checks' : item.target.kind === 'jira' ? 'ticket' : item.target.kind === 'settings' ? 'sliders' : 'workflow'} size={12} />
          {item.label}
        </Button>
      {:else}
        <span class="rich-ref-missing"><Icon name="file-code" size={12} />{item.label}</span>
      {/if}
    {/each}
  </div>
</div>

<style>
  .rich-refs { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; }
  /* A reference to a file that does not exist: plain text, no button box, so it reads as something that is not there
     to click. Same height and gap as the buttons beside it, so the row still lines up. */
  .rich-ref-missing { display: inline-flex; align-items: center; gap: 6px; height: var(--ctl-md); padding: 0 8px; color: var(--muted); }
</style>
