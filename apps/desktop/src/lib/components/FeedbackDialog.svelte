<script lang="ts">
/**
 * "Provide feedback": title, type (Bug / Feature suggestion) and description, sent to the engine, which opens a
 * GitHub issue through `gh`. On success the dialog shows the issue's link; on failure the draft stays and the button
 * says Try again. Always mounted (from the TopBar) so closing the dialog keeps the draft in the module state, and the
 * draft is remembered in localStorage as it is typed.
 */
import { FEEDBACK_BODY_MAX, FEEDBACK_TITLE_MAX, type FeedbackType } from '@howlness/protocol';
import { Button, Dialog, Field, Input, Segmented, Textarea } from '../ui';
import Icon from './Icon.svelte';
import { feedback } from '../feedback.svelte';

let titleEl = $state<HTMLInputElement | null>(null);

const TYPES: { value: FeedbackType; label: string }[] = [
  { value: 'bug', label: 'Bug' },
  { value: 'enhancement', label: 'Feature suggestion' },
];

// Typing saves the draft, so a reload keeps it; the form is focused on its title when it is shown.
$effect(() => {
  void feedback.title;
  void feedback.type;
  void feedback.body;
  if (feedback.open) feedback.remember();
});
$effect(() => {
  if (feedback.open && !feedback.created) titleEl?.focus();
});

const problem = $derived(
  !feedback.title.trim()
    ? 'Add a title for the issue.'
    : !feedback.body.trim()
      ? 'Describe what happened or what you would like to have.'
      : null,
);

function close(): void {
  if (!feedback.sending) feedback.close();
}
</script>

{#if feedback.open}
  <Dialog title="Provide feedback" icon="megaphone" width={560} locked={feedback.sending} onclose={close}
    onsubmit={() => { if (feedback.created) feedback.close(); else void feedback.submit(); }}>
    {#if feedback.created}
      <p class="fb-done" role="status"><Icon name="square-check" size={13} /> <span>Thank you — the issue is open.</span></p>
          <p class="fb-link"><a href={feedback.created.url} target="_blank" rel="noreferrer">{feedback.created.url}</a></p>
    {:else}
          <p class="fb-intro">
            Tell us what broke or what you would like in howlness. It opens an issue in the howlness GitHub repository,
            through the GitHub CLI (gh) you are signed in to.
          </p>
          <Field label="Title">
            <Input
              bind:value={feedback.title}
              bind:el={titleEl}
              maxlength={FEEDBACK_TITLE_MAX}
              placeholder="A sentence about what happened or what you want"
              disabled={feedback.sending}
              autocomplete="off"
            />
          </Field>
          <Field label="Type">
            <Segmented options={TYPES} value={feedback.type} label="Type" disabled={feedback.sending} onchange={(next) => { feedback.type = next; }} />
          </Field>
          <Field label="Description" hint="What you did, what you expected and what happened instead — or the feature and how you would use it.">
            <Textarea
              bind:value={feedback.body}
              autosize
              minRows={4}
              maxRows={12}
              maxlength={FEEDBACK_BODY_MAX}
              placeholder="Tell us a bit more…"
              disabled={feedback.sending}
            />
          </Field>
          {#if feedback.error}
            <p class="fb-error" role="alert"><Icon name="triangle-alert" size={13} /> <span>{feedback.error}</span></p>
          {/if}
    {/if}
    {#snippet footer()}
      {#if feedback.created}
        <Button variant="primary" type="submit">Close</Button>
      {:else}
        <Button disabled={feedback.sending} onclick={close}>Cancel</Button>
        <Button type="submit" variant="primary" icon="github" busy={feedback.sending} disabled={!!problem || feedback.sending}>
          {feedback.error ? 'Try again' : 'Open issue'}
        </Button>
      {/if}
    {/snippet}
  </Dialog>
{/if}

<style>
  .fb-intro { margin: 0; color: var(--muted); font-size: var(--type-hint); line-height: 1.45; }
  .fb-done { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ok); font-size: var(--type-hint); }
  .fb-link { margin: 0; overflow-wrap: anywhere; font-size: var(--type-hint); }
  .fb-link a { color: var(--info); }
  .fb-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--error-text); font-size: var(--type-hint); line-height: 1.45; overflow-wrap: anywhere; }
</style>
