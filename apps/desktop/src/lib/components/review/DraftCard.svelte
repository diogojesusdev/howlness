<script lang="ts">
/** A comment of the user that waits for the review to be submitted: on a line, or as a reply in a conversation. */
import type { ReviewCommentDraft } from '@howlness/protocol';
import { desk } from '../../review/desk.svelte';
import Button from '../../ui/Button.svelte';
import Icon from '../Icon.svelte';
import Markdown from '../Markdown.svelte';
import CommentBox from './CommentBox.svelte';

let { draft, reply = false }: { draft: ReviewCommentDraft; reply?: boolean } = $props();

const key = $derived(`d:${draft.id}`);
let text = $state<string | null>(null);
const box = {
  get value() { return text ?? draft.body; },
  set value(next: string) { text = next; },
};
</script>

<article class="rv-card is-draft" class:rv-nested={reply} class:current={desk.current === key} data-card={key} aria-label={reply ? 'Your reply' : 'Your comment'}>
  <div class="rv-card-head">
    <span class="rv-card-title"><Icon name="pencil" size={13} /><span class="rv-card-name">{reply ? 'Your reply' : 'Your comment'}</span><span class="rv-quiet">In your review</span></span>
  </div>
  <div class="rv-card-body">
    {#if text !== null}
      <CommentBox label="Your comment" submit="Save" busy={!!desk.busy[key]} bind:value={box.value}
        onsubmit={async () => { if (await desk.updateDraft(draft, box.value)) text = null; }} oncancel={() => (text = null)} />
    {:else}
      <Markdown text={draft.body} github />
      <div class="rv-actions">
        <Button size="sm" quiet action="edit" onclick={() => (text = draft.body)}>Edit</Button>
        <Button size="sm" quiet action="remove" busy={!!desk.busy[key]} onclick={() => void desk.removeDraft(draft)}>Remove</Button>
      </div>
    {/if}
  </div>
</article>
