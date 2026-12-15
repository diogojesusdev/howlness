<script lang="ts">
/**
 * A sent prompt in the thread: the text as written, with each reference drawn as the same chip the composer showed.
 * Plain text stays plain (no tokens: one text node, as before). With `markdown` the text is rendered as Markdown the
 * moment it appears (a message in the thread, not a one-line answer), and the chips sit where their tokens were.
 */
import { mount, unmount } from 'svelte';
import { parsePrompt, type PromptRef } from '@howlness/protocol';
import { refInfo, type RefScope } from '../refInfo.svelte';
import { store } from '../store.svelte';
import Markdown from './Markdown.svelte';
import PromptChip from './PromptChip.svelte';

let { text, attachments = [], markdown = false }: { text: string; attachments?: import('@howlness/protocol').AttachmentRef[]; markdown?: boolean } = $props();

const segments = $derived(parsePrompt(text));
const hasRefs = $derived(segments.some((segment) => segment.type === 'ref'));

/** A reference inside Markdown is a marker the renderer leaves alone (private-use characters); the chip replaces it afterwards. */
const MARK = /\uE000(\d+)\uE001/;
const refs = $derived(segments.flatMap((segment) => (segment.type === 'ref' ? [segment.ref] : [])));
const markdownText = $derived(
  (() => {
    let index = 0;
    return segments.map((segment) => (segment.type === 'text' ? segment.text : `\uE000${index++}\uE001`)).join('');
  })(),
);

/** Swaps the markers in the rendered Markdown for chips, and again whenever the renderer redraws the text. */
function placeChips(node: HTMLElement, list: PromptRef[]) {
  let current = list;
  let drawn: Array<{ host: HTMLElement; chip: Record<string, unknown> }> = [];
  const apply = () => {
    drawn = drawn.filter((item) => {
      if (item.host.isConnected) return true;
      void unmount(item.chip);
      return false;
    });
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const found: Text[] = [];
    for (let at = walker.nextNode(); at; at = walker.nextNode()) if (MARK.test(at.nodeValue ?? '')) found.push(at as Text);
    for (const textNode of found) {
      const value = textNode.nodeValue ?? '';
      const fragment = document.createDocumentFragment();
      let last = 0;
      for (const match of value.matchAll(new RegExp(MARK.source, 'g'))) {
        const ref = current[Number(match[1])];
        fragment.append(value.slice(last, match.index));
        last = (match.index ?? 0) + match[0].length;
        if (!ref) continue;
        const host = document.createElement('span');
        host.className = 'hl-prompt-chip';
        fragment.append(host);
        drawn.push({ host, chip: mount(PromptChip, { target: host, props: { ref, scope } }) });
      }
      fragment.append(value.slice(last));
      textNode.replaceWith(fragment);
    }
  };
  const observer = new MutationObserver(apply);
  observer.observe(node, { childList: true, subtree: true });
  apply();
  return {
    update(next: PromptRef[]) { current = next; apply(); },
    destroy() {
      observer.disconnect();
      for (const item of drawn) void unmount(item.chip);
      drawn = [];
    },
  };
}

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

{#if markdown && !hasRefs}<Markdown {text} />{:else if markdown}<div class="hl-prompt-md" use:placeChips={refs}><Markdown text={markdownText} /></div>{:else if !hasRefs}{text}{:else}{#each segments as segment}{#if segment.type === 'text'}{segment.text}{:else}<PromptChip ref={segment.ref} {scope} />{/if}{/each}{/if}
