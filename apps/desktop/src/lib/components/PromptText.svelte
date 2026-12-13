<script lang="ts">
/**
 * A sent prompt in the thread: the text as written, with each reference drawn as the same chip the composer showed.
 * Plain text stays plain (no tokens: one text node, as before).
 */
import { parsePrompt } from '@howlness/protocol';
import { refInfo, type RefScope } from '../refInfo.svelte';
import { store } from '../store.svelte';
import PromptChip from './PromptChip.svelte';

let { text, attachments = [] }: { text: string; attachments?: import('@howlness/protocol').AttachmentRef[] } = $props();

const segments = $derived(parsePrompt(text));
const hasRefs = $derived(segments.some((segment) => segment.type === 'ref'));

// Attachment numbers are the session's: the thread's own attachments (earlier prompts too) resolve a chip's `#2`.
const scope: RefScope = {
  get scopeId() { return store.scopeId; },
  get sessionId() { return store.sessionId; },
  get attachments() {
    const seen = new Map<string, import('@howlness/protocol').AttachmentRef>();
    for (const file of attachments) seen.set(file.id, file);
    if (hasRefs && text.includes('⟦att:')) {
      for (const item of store.timeline) {
        if (item.kind === 'user') for (const file of item.attachments ?? []) if (!seen.has(file.id)) seen.set(file.id, file);
      }
    }
    return [...seen.values()];
  },
};

$effect(() => {
  if (hasRefs) void refInfo.ensure(scope, text);
});
</script>

{#if !hasRefs}{text}{:else}{#each segments as segment}{#if segment.type === 'text'}{segment.text}{:else}<PromptChip ref={segment.ref} {scope} />{/if}{/each}{/if}
