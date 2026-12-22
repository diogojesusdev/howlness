<script lang="ts">
/** Ends the review: what will be sent, a word on the whole, the verdict, and one button that publishes it. */
import { markdownPreview } from '../../markdownText';
import { desk, type ReviewEvent } from '../../review/desk.svelte';
import { store } from '../../store.svelte';
import { openExternal } from '../../shell';
import Button from '../../ui/Button.svelte';
import IconButton from '../../ui/IconButton.svelte';
import Popover from '../../ui/Popover.svelte';
import Textarea from '../../ui/Textarea.svelte';
import Icon from '../Icon.svelte';

let open = $state(false);
/** The user read that lines may have moved and wants to submit all the same. */
let anyway = $state(false);

const drafts = $derived(store.drafts);
const event = $derived<ReviewEvent>(desk.own ? 'COMMENT' : desk.local.event);
const moved = $derived(drafts.filter((draft) => (desk.freshness?.drafts[draft.id] ?? 'current') !== 'current').length);
/** GitHub takes an approval with nothing in it, but not an empty comment. */
const empty = $derived(!drafts.length && !desk.summary.trim() && event !== 'APPROVE');
const EVENTS: { id: ReviewEvent; label: string }[] = [
  { id: 'COMMENT', label: 'Comment' }, { id: 'APPROVE', label: 'Approve' }, { id: 'REQUEST_CHANGES', label: 'Request changes' },
];
const summary = {
  get value() { return desk.summary; },
  set value(text: string) { desk.summary = text; },
};

function goTo(id: string): void {
  const draft = drafts.find((item) => item.id === id);
  if (!draft) return;
  open = false;
  desk.goTo(draft.findingId ? `f:${draft.findingId}` : draft.inReplyTo ? `t:${draft.inReplyTo}` : `d:${id}`, draft.path);
}

$effect(() => { if (!open) delete desk.failed.submit; });

async function submit(): Promise<void> {
  if (await desk.submit(moved > 0)) {
    open = false;
    anyway = false;
  }
}
</script>

<Popover bind:open align="end" maxHeight={560} label="Finish your review" class="rv-pop rv-finish">
  {#snippet trigger({ open: shown, toggle })}
    <Button variant={drafts.length ? 'primary' : 'default'} class="rv-finish-open" aria-expanded={shown} onclick={toggle}>Finish review{#if drafts.length}{' '}<span class="rv-n" data-pending-count={drafts.length}>({drafts.length})</span>{/if}</Button>
  {/snippet}
  <form class="rv-form" onsubmit={(submitted) => { submitted.preventDefault(); void submit(); }}>
    {#if drafts.length}
      <div class="rv-sent" role="list" aria-label="Comments in your review">
        {#each drafts as draft (draft.id)}
          <div class="rv-sent-row" role="listitem">
            <button type="button" class="rv-sent-main" data-tip={`${draft.path}:${draft.line}`} onclick={() => goTo(draft.id)}>
              <span class="rv-cut">{markdownPreview(draft.body)}</span><span class="rv-quiet">{draft.inReplyTo ? 'Reply' : `${draft.path.split('/').pop()}:${draft.line}`}</span>
            </button>
            <IconButton bare size="sm" icon="x" label="Take this comment out of the review" busy={!!desk.busy[draft.findingId ? `f:${draft.findingId}` : `d:${draft.id}`]} onclick={() => void desk.removeDraft(draft)} />
          </div>
        {/each}
      </div>
    {:else}<p class="rv-note">No comments yet. Add findings to your review, or click a line number to write one.</p>{/if}
    <Textarea autosize minRows={2} maxRows={10} bind:value={summary.value} placeholder="Anything to say about the whole change?" aria-label="Review summary" />
    <div class="rv-verdicts" role="radiogroup" aria-label="Verdict">
      {#each EVENTS as item (item.id)}
        <label class:on={event === item.id} class:off={desk.own && item.id !== 'COMMENT'}><input type="radio" name="rv-event" value={item.id} checked={event === item.id} disabled={desk.own && item.id !== 'COMMENT'} onchange={() => (desk.local.event = item.id)} />{item.label}</label>
      {/each}
    </div>
    {#if desk.own}<p class="rv-note">This is your own pull request, so GitHub only takes comments.</p>{/if}
    {#if moved}
      <label class="rv-warn"><input type="checkbox" bind:checked={anyway} />New commits changed the files of {moved} comment{moved === 1 ? '' : 's'}: {moved === 1 ? 'its line' : 'their lines'} may have moved. Submit anyway.</label>
    {/if}
    {#if desk.failed.submit}<p class="rv-warn" role="alert">Not submitted, and nothing was lost. {desk.failed.submit}</p>{/if}
    <div class="rv-form-foot">
      <span class="rv-quiet">{#if desk.review?.pendingReview}<button type="button" class="rv-more" data-tip="Your private draft of this review on GitHub" onclick={() => openExternal(desk.review!.pendingReview!.url)}><Icon name="github" size={12} />Draft on GitHub</button>{/if}</span>
      <Button variant="primary" type="submit" busy={!!desk.busy.submit} disabled={empty || (moved > 0 && !anyway)} title="Publishes this on GitHub, as you">Submit review</Button>
    </div>
  </form>
</Popover>
