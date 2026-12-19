<script lang="ts">
/**
 * "Provide feedback": title, type (Bug / Feature suggestion) and description, sent to the engine, which opens a
 * GitHub issue through `gh`. On success the dialog shows the issue's link; on failure the draft stays and the button
 * says Try again. Always mounted (from the TopBar) so closing the dialog keeps the draft in the module state, and the
 * draft is remembered in localStorage as it is typed.
 */
import { onMount } from 'svelte';
import { FEEDBACK_BODY_MAX, FEEDBACK_TITLE_MAX, type FeedbackType } from '@howlness/protocol';
import { Button, Field, IconButton, Input, Textarea } from '../ui';
import { modalFocus } from '../ui/modalFocus';
import Icon from './Icon.svelte';
import { feedback } from '../feedback.svelte';

let dialog = $state<HTMLElement | null>(null);
let titleEl = $state<HTMLInputElement | null>(null);

const TYPES: { id: FeedbackType; label: string }[] = [
  { id: 'bug', label: 'Bug' },
  { id: 'enhancement', label: 'Feature suggestion' },
];

onMount(() => modalFocus(() => dialog));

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
  <div
    class="hl-modal-backdrop"
    role="presentation"
    onclick={(event) => { if (event.target === event.currentTarget) close(); }}
  >
    <div
      class="hl-modal os-dialog fb"
      role="dialog"
      aria-modal="true"
      aria-label="Provide feedback"
      tabindex="-1"
      bind:this={dialog}
      onkeydown={(event) => { if (event.key === 'Escape') close(); }}
    >
      <header class="hl-modal-head">
        <Icon name="megaphone" size={14} />
        <h2>Provide feedback</h2>
        <IconButton icon="x" label="Close" disabled={feedback.sending} onclick={close} />
      </header>
      {#if feedback.created}
        <div class="hl-modal-body fb-body">
          <p class="fb-done" role="status"><Icon name="square-check" size={13} /> <span>Thank you — the issue is open.</span></p>
          <p class="fb-link"><a href={feedback.created.url} target="_blank" rel="noreferrer">{feedback.created.url}</a></p>
          <div class="fb-actions">
            <Button variant="primary" onclick={() => feedback.close()}>Close</Button>
          </div>
        </div>
      {:else}
        <form class="hl-modal-body fb-body" onsubmit={(event: SubmitEvent) => { event.preventDefault(); void feedback.submit(); }}>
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
            <div class="fb-types" role="group" aria-label="Type">
              {#each TYPES as item (item.id)}
                <Button
                  variant={feedback.type === item.id ? 'primary' : 'default'}
                  pressed={feedback.type === item.id}
                  disabled={feedback.sending}
                  onclick={() => { feedback.type = item.id; }}
                >{item.label}</Button>
              {/each}
            </div>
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
          <div class="fb-actions">
            <Button type="submit" variant="primary" busy={feedback.sending} disabled={!!problem || feedback.sending}>
              {feedback.error ? 'Try again' : 'Open issue'}
            </Button>
            <Button variant="ghost" disabled={feedback.sending} onclick={close}>Cancel</Button>
          </div>
        </form>
      {/if}
    </div>
  </div>
{/if}

<style>
  .fb { width: min(560px, 100%); }
  .fb-body { min-width: 0; }
  .fb-intro { margin: 0; color: var(--muted); font-size: 0.75rem; line-height: 1.45; }
  .fb-types { display: flex; flex-wrap: wrap; gap: 6px; }
  .fb-done { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ok); font-size: 0.75rem; }
  .fb-link { margin: 0; overflow-wrap: anywhere; font-size: 0.75rem; }
  .fb-link a { color: var(--info); }
  .fb-error { display: flex; align-items: flex-start; gap: 6px; margin: 0; color: var(--error-text); font-size: 0.6875rem; line-height: 1.45; overflow-wrap: anywhere; }
  .fb-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
</style>
